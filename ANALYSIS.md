# Полный анализ архитектуры: карточка упражнения, подходы, история, план, калибровка

## Содержание

1. [Модель данных упражнений и вариаций](#1-модель-данных-упражнений-и-вариаций)
2. [Модуль подходов «вес × повторы» (SetScheme)](#2-модуль-подходов-вес-×-повторы)
3. [Карточка упражнения (WorkoutView)](#3-карточка-упражнения)
4. [Модуль истории тренировок](#4-модуль-истории-тренировок)
5. [Модуль построения плана](#5-модуль-построения-плана)
6. [Режим калибровки: пошаговый подбор рабочих весов](#6-режим-калибровки)
7. [Интеграция калибровки с карточкой и автопланом](#7-интеграция-калибровки)

---

## 1. Модель данных упражнений и вариаций

### 1.1 Базовый справочник (Exercise)

**Файл:** `backend/models.py:29-52`, `backend/seed.py` (built-in справочник 50+ упражнений)

```python
class Exercise(BaseModel):
    id: str                    # UUID (детерминированный uuid5 для built-in)
    slug: Optional[str]        # "bench-press", "back-squat" — для ссылок
    name: str                  # "Жим лёжа" — человекочитаемое имя
    muscle_groups: List[str]   # ["chest"] — первичные группы
    secondary_groups: List[str]# ["triceps", "shoulders"] — вторичные
    equipment: Optional[str]   # barbell | dumbbell | machine | bodyweight | ...
    category: Optional[str]    # compound | isolation
    weight_type: Optional[str] # "kg" | "percent_1rm" | "rpe" | "bodyweight"
    is_builtin: bool           # True — встроенный справочник
    owner_telegram_id: Optional[int]  # пользовательский кастом
```

**Ключевые поля каталога:** `slug`, `muscle_groups[0]` используется как `muscle_group` для определения тренировочной группы.

### 1.2 Вариации упражнений (ExercisePickerModal)

**Файл:** `frontend/src/components/ExercisePickerModal.js`

Вариации реализованы **исключительно на фронтенде** через хардкод-мапу `VARIATIONS`:

```javascript
const VARIATIONS = {
  "приседания": [
    { name: "Приседания со штангой", desc: "Классические приседания...", equipment: "Штанга" },
    { name: "Фронтальные приседания", desc: "Со штангой на груди", equipment: "Штанга" },
    // ... ещё 4 вариации
  ],
  "жим": [
    { name: "Жим штанги лёжа", ... },
    { name: "Жим гантелей лёжа", ... },
    // ... ещё 3 вариации
  ],
  "тяга": [...],
  "подтягивания": [...],
}
```

**Проблема:** Вариации не синхронизированы с серверным справочником. Если на сервере появится новое built-in упражнение, фронтенд может его не показывать в вариациях. Обратно: если вариация изменит название, точный матчинг `by_name` на сервере не сработает.

**Рекомендация:** Перенести вариации в серверный справочник с полем `variants: List[str]` (ссылки на slug вариаций).

### 1.3 Каталог упражнений на сервере

**Файл:** `backend/server.py:7313-7342`

```python
async def _diary_catalog(tgid):
    # Загружает is_builtin=True + owner_telegram_id=tgid
    # Строит индексы: by_name, by_slug, by_id

def _resolve_catalog_ex(name, slug, cat, exercise_id=None):
    # 1. По exercise_id → by_id[exercise_id]
    # 2. По slug → by_slug[slug]
    # 3. Точное совпадение имени → by_name[name.lower()]
    # 4. difflib.get_close_matches (cutoff=0.82) — только для названия,
    #    не подменяет slug
```

---

## 2. Модуль подходов «вес × повторы»

### 2.1 Модель данных

**Файл:** `backend/models.py:57-63`

```python
class SetScheme(BaseModel):
    weight: Optional[float] = None  # кг (или null для bodyweight)
    sets: int = 1                   # количество подходов с этим весом
    reps: int = 1                   # повторов в подходе
```

**Файл:** `backend/models.py:277-300` (WorkoutSession)

```python
class WorkoutSession(BaseModel):
    exercises: List[dict]  # embedded:
        # sets_scheme: List[SetScheme]  — плановая/фактическая схема
        # set_logs: List[dict]          — по-подходный чек-лист
        #   weight, reps, done, skipped, percent_1rm
        # plan_sets_scheme: List[SetScheme] — изначальный план (для сравнения)
```

### 2.2 Жизненный цикл подходов

**Создание:** Плановая схема → `_expand_set_logs()` раскладывает weight×sets×reps в плоский список.

```python
def _build_session_exercises(day_obj, orm):
    # sets_scheme → set_logs
    # [{"weight": 100, "sets": 3, "reps": 5, "percent_1rm": 0.8}]
    # → [{weight:100, reps:5, done:false}, {weight:100, reps:5, done:false}, ...]
```

**Логирование подхода** (`backend/server.py:3785-3819`):

```python
@api_router.patch("/sessions/{session_id}/set/{set_index}")
async def log_session_set(...):
    # payload: {weight, reps, done, skipped}
    # 1. Обновляем set_logs[index]
    # 2. Пересобираем sets_scheme из выполненных подходов
    # 3. Пересчитываем тоннаж
```

**Сборка факта** → `_scheme_from_logs()`:

```python
def _scheme_from_logs(set_logs, only_done=True):
    # Подряд идущие одинаковые (вес, повторы) сворачиваются в одну группу
    # [{weight:100, reps:5, done:true}, ...] → [{"weight":100, sets:3, reps:5}]
```

### 2.3 Расчётные метрики

| Функция | Назначение |
|---------|-----------|
| `_sets_count(scheme)` | Сумма sets в схеме |
| `_performed_sets(exercise)` | Выполненные подходы (set_logs.done) |
| `_top_set(scheme)` | Подход с макс. весом |
| `_best_reps_set(scheme)` | Подход с макс. повторами (bodyweight) |
| `scheme_tonnage(scheme)` | Σ weight×sets×reps |
| `_est_1rm(weight, percent_1rm, reps)` | Оценка 1ПМ по Эпли |
| `_lift_summary(exs)` | Топ-вес + 1ПМ по squat/bench/deadlift |

### 2.4 Проблемы текущей реализации подходов

1. **Нет хранения истории каждого подхода** — `set_logs` живёт только внутри сессии. Нельзя ответить «какой был 3-й подход жима лежа 2 месяца назад».
2. **percent_1rm вычисляется при старте и может устареть** при изменении 1ПМ в профиле.
3. **Свёртка scheme_from_logs теряет информацию** — если подходы с разным весом чередуются (100кг, 80кг, 100кг), после свёртки получится два блока по 100кг, но порядок потерян.
4. **Нет RPE на подход** — RPE только на всю сессию.

---

## 3. Карточка упражнения

### 3.1 Фронтенд (WorkoutView)

**Файл:** `frontend/src/components/WorkoutView.js` (1009 строк)

**Пропсы:** `view, isPreview, paused, mode, readOnly, onAction, onEditSave, onSetLog, forecastBySlug, currentWeek, planSetsByOrder`

**Структура рендера:**

```
WorkoutView
├── Status bar (статус, группа мышц, таймер)
├── Основные упражнения (mainExs)
│   ├── Суперсеты (группировка по superset_id)
│   │   └── Карточка упражнения (ExerciseCard)
│   └── Отдельные (standalone)
│       └── Карточка упражнения (ExerciseCard)
├── Подсобные упражнения (accExs)
│   └── Карточка подсобного упражнения
├── Футер (статистика, кнопки старт/финиш)
```

**Карточка упражнения (встроенная, строки 830-960):**

```
ExerciseCard
├── Header: номер, название, группа мышц, бейдж сложности, статус, иконка редактирования
├── Collapse-блок (открыт/закрыт)
│   ├── Таблица подходов (setlist)
│   │   ├── Заголовки: №, Вес, Повторы, √ (done)
│   │   └── Строки подходов
│   ├── Кнопки: «Выполнено», «Пропустить», «Сбросить»
│   ├── Поле «Комментарий»
│   └── Для подсобных: кнопка «В основное»
```

### 3.2 Режимы редактирования

**CoachDiaryBoard** (режим дневника) — свой рендер карточек:

```
CoachDiaryBoard
├── Ex-card (name input + slug auto-complete + muscle_group)
│   ├── Set-rows: вес | × | повторы | X (удалить строку)
│   ├── + Добавить подход (кнопка)
│   ├── Accessory toggle
│   ├── Поле «Заметка»
│   └── × (удалить упражнение)
├── + Добавить упражнение (кнопка → ExercisePickerModal)
├── Stats bar (упражнения, подходы, тоннаж, группа)
└── Save/Status bar
```

### 3.3 Проблемы карточки

1. **Два разных рендера** — WorkoutView (для plan-тренировок) и CoachDiaryBoard (для дневника). Логика подходов дублируется.
2. **Нет drag & drop** — перестановка упражнений невозможна.
3. **Вес и повторы — строки** в CoachDiaryBoard, числа в WorkoutView. При конвертации теряется точность.
4. **set_logs и sets_scheme не синхронизированы** в реальном времени при редактировании подходов.

---

## 4. Модуль истории тренировок

### 4.1 Серверные эндпоинты

| Эндпоинт | Функция |
|----------|---------|
| GET /sessions/history | Постраничная история всех завершённых сессий |
| GET /sessions/{id} | Детали одной сессии |
| GET /stats/detailed | Статистика: тоннаж, объём, частотность, мышцы |
| GET /stats/muscle-map | Мышечная карта |
| GET /stats/{tgid}/lifts | Прогрессия по базовым движениям |

### 4.2 _history_item (backend/server.py:3521-3545)

```json
{
  "id": "uuid",
  "date": "2024-01-15",
  "title": "Тренировка · Ноги/Грудь",
  "status": "finished",
  "stats": {
    "tonnage": 8500,
    "group": "Н/Г",
    "sets_done": 24,
    "sets_planned": 30,
    "duration_sec": 3900,
    "lifts": {"bench": {"top_weight": 80, "one_rm": 88.5}}
  }
}
```

### 4.3 Статистика (backend/server.py:4463+)

**Агрегация:**
- Тоннаж (факт/план)
- Количество подходов (факт/план)
- Duration
- Мышечные группы (буквенное распределение)
- Лучшие подходы по squat/bench/deadlift
- Прогрессия по неделям/дням

### 4.4 Проблемы истории

1. **Нет данных прогрессии по каждому упражнению** — нельзя посмотреть, как менялся вес жима лёжа за последние 3 месяца.
2. **set_logs не агрегируются в историю** — при просмотре старой сессии карточка показывает только sets_scheme, а не по-подходные данные.
3. **Нет тренда** — статистика показывает абсолютные значения, но не тренды (линейная регрессия, скользящее среднее).
4. **Не сохраняется RPE сессии в истории** — RPE есть, но не показывается в статистике.

---

## 5. Модуль построения плана

### 5.1 Поток создания плана

```
create_plan(payload)
│
├── 1. Загрузка шаблона (template_id)
│   └── weeks = tpl["weeks"]
│
├── 2. Масштабирование весов
│   └── _scale_and_map_weeks()
│       ├── factors = maxes / base_maxes
│       ├── Для каждой недели/дня/упражнения:
│       │   weight = _round_2.5(weight * factor)
│       └── scaled_one_rep_max = default_orm * factor
│
├── 3. Ремаппинг дней недели
│   └── _remap_week_days()
│
├── 4. Сохранение Plan
│   ├── Деактивация старого активного плана
│   └── Вставка нового
└── 5. RT уведомление
```

### 5.2 Прогрессия и периодизация (автоплан)

**Файл:** `backend/server.py:8535-8592`

```python
def _auto_progress_specs(weeks, mode, deload_every, goal, experience):
    # Для каждой недели: {sets, reps, pct(%1ПМ), mult(коэф.рабочего веса)}
    #
    # mode="linear":
    #   p = (wi-1)/(weeks-1), reps=8-3*p, pct=0.70+0.15*p, mult=0.97+0.05*p
    #
    # mode="undulating":
    #   4-недельные циклы: объём→сила→плотность→интенсивность
    #
    # mode="block":
    #   накопление→интенсификация→реализация
```

**Расчёт рабочего веса на неделю** (`_auto_week_weight`):

```python
def _auto_week_weight(ex, spec, base, goal):
    # Для каждого упражнения:
    #   history_weight = последний фактический вес из истории
    #   ИЛИ base = средний вес по группе
    #   return history_weight * spec["mult"] (или base * spec["mult"])
```

### 5.3 Проблемы построения плана

1. **Масштабирование только для 3 упражнений** — squat/bench/deadlift. Для изоляции и подсобки нет привязки к 1ПМ.
2. **Прогрессия от истории, не от 1ПМ** — `_auto_week_weight` берёт последний фактический вес. Если спортсмен не делал упражнение 6 месяцев, вес всё равно берётся старый.
3. **Нет учёта RPE** — периодизация основана на %1ПМ, но RPE не участвует.
4. **Разгрузка фиксированная** — каждые N недель, а не по состоянию.
5. **Автоплан не учитывает калибровочные данные** — нет интеграции с калибровкой рабочих весов.

---

## 6. Режим калибровки

### 6.1 Концепция

Режим калибровки — это **пошаговый подбор рабочего веса** для каждого упражнения на основе реального выполнения, сохраняемый как **калибровочная точка** (calibration point). В отличие от автоплана, который предсказывает вес «из воздуха», калибровка использует **целенаправленную процедуру**:

1. Тренер задаёт целевой диапазон повторов (например, 6-8)
2. Спортсмен выполняет подход с начальным весом
3. Система оценивает: легко/норма/тяжело (RPE + повторы в запасе)
4. Корректировка веса на ±5-10%
5. Повтор до нахождения рабочего веса (RPE 7-8 в целевом диапазоне)
6. Сохранение калибровочной точки

### 6.2 Модель данных калибровки

**Новая коллекция:** `calibration_points`

```python
class CalibrationPoint(BaseModel):
    model_config = ConfigDict(extra="ignore")
    
    id: str = Field(default_factory=_uuid)
    athlete_telegram_id: int
    exercise_slug: str
    exercise_name: str
    # Целевые параметры
    target_min_reps: int = 6
    target_max_reps: int = 8
    rpe_target: float = 7.5        # 1-10
    # Рабочая точка
    working_weight: float           # кг — найденный вес
    working_reps: int               # фактическое число повторов
    working_rpe: float              # RPE найденного подхода
    # История подхода
    attempts: List[dict]            # [{weight, reps, rpe, feeling, timestamp}]
    # Мета
    calibrated_at: datetime
    coach_telegram_id: Optional[int]
    plan_id: Optional[str]          # привязка к плану, если калибровка для него
    week_index: Optional[int]
    day_index: Optional[int]
    # Статус
    status: str = "active"          # active | superseded | archived
    session_id: Optional[str]       # сессия, в рамках которой калибровали
```

### 6.3 Интеграция в existing-модели

**Дополнительные поля** в Exercise:
```python
class Exercise(BaseModel):
    # ... существующие поля
    calibration_weight: Optional[float] = None   # последний рабочий вес
    calibration_reps: Optional[int] = None       # повторы рабочего веса
    calibration_rpe: Optional[float] = None      # RPE
    calibration_at: Optional[str] = None          # ISO дата калибровки
```

**Дополнительные поля** в PlanExercise:
```python
class ProgramExercise(BaseModel):
    # ... существующие поля
    calibration_ref: Optional[str] = None        # id калибровочной точки
    use_calibration: bool = False                # использовать калибровку
```

### 6.4 Серверные эндпоинты

| Эндпоинт | Описание |
|----------|----------|
| POST /coach/{id}/clients/{aid}/calibrate/preview | Предпросмотр процедуры калибровки |
| POST /calibration/start/{exercise_id} | Начать калибровку упражнения |
| PATCH /calibration/{id}/attempt | Записать попытку (вес, RPE, feeling) |
| POST /calibration/{id}/confirm | Подтвердить рабочий вес |
| GET /calibration/{id} | Получить историю попыток |
| GET /coach/{id}/clients/{aid}/calibration/points | Все калибровочные точки спортсмена |
| DELETE /calibration/{id} | Удалить/архивировать точку |

### 6.5 Алгоритм калибровки

```python
async def _calibrate_exercise(
    athlete_id: int,
    exercise_slug: str,
    target_min_reps: int = 6,
    target_max_reps: int = 8,
    rpe_target: float = 7.5,
) -> dict:
    """
    1. Взять последний известный вес (из истории/предыдущей калибровки)
    2. Если нет истории — начать с рекомендуемого (пол/возраст/вес)
    3. Спортсмен выполняет подход, вводит RPE и feeling
    4. Система оценивает:
       - RPE 5-6 И reps > target_max → увеличить вес на 10%
       - RPE 9-10 ИЛИ reps < target_min → уменьшить вес на 5-10%
       - RPE 7-8 И reps in [target_min, target_max] → рабочий вес найден
    5. Сохранить calibration_point
    """
```

### 6.6 Фронтенд — CalibrationModal

```
CalibrationModal
├── Выбор упражнения (поиск/каталог)
├── Настройка цели: повторы (6-8), RPE (7.5)
├── Пошаговый интерфейс:
│   ├── Шаг 1: «Выполните подход с весом X кг»
│   ├── Шаг 2: «Сколько повторов сделали?» [input]
│   ├── Шаг 3: «Какой RPE?» [slider 1-10]
│   ├── Шаг 4: «Ощущения: легко / норма / тяжело / не смог» [buttons]
│   └── Шаг 5: Результат:
│       ├── «Вес X кг — норма (RPE 7, 8 повторов)»
│       └── [Сохранить] [Повторить с весом X±Δ]
└── Сводка калибровки: упражнение, рабочий вес, RPE, дата
```

### 6.7 Пример протокола

```
Запрос: POST /calibration/start {"exercise_slug": "bench-press", "target_reps": "6-8"}
Ответ: {
    "id": "cal_001",
    "exercise": "bench-press",
    "suggested_weight": 60,
    "target_min_reps": 6,
    "target_max_reps": 8
}

Запрос: PATCH /calibration/cal_001/attempt {"weight": 60, "reps": 8, "rpe": 6}
Ответ: {
    "status": "too_light",
    "suggested_weight": 65,
    "suggestion_reason": "RPE 6 — остались силы, увеличьте вес на 5 кг"
}

Запрос: PATCH /calibration/cal_001/attempt {"weight": 65, "reps": 7, "rpe": 7.5}
Ответ: {
    "status": "found",
    "working_weight": 65,
    "working_reps": 7,
    "working_rpe": 7.5,
    "suggestion_reason": "Рабочий вес найден! RPE 7.5, 7 повторов в диапазоне 6-8"
}

Запрос: POST /calibration/cal_001/confirm
Ответ: {
    "calibration_point": {
        "exercise_slug": "bench-press",
        "working_weight": 65,
        "working_reps": 7,
        "working_rpe": 7.5,
        "calibrated_at": "2024-01-15T14:30:00Z"
    }
}
```

---

## 7. Интеграция калибровки с существующей архитектурой

### 7.1 В карточке упражнения (CoachDiaryBoard)

```mermaid
flowchart LR
    A[CoachDiaryBoard<br/>Редактор дневника] --> B[CalibrationModal]
    B --> C[calibration_points<br/>MongoDB]
    C --> D[Exercise.calibration_weight]
    D --> E[CoachDiaryBoard<br/>подставляет рабочий вес]
    E --> F[buildPayload<br/>sets_scheme.weight]
```

**UI-изменение:** В каждой карточке упражнения появляется иконка «⚖️ Калибровать». При нажатии открывается CalibrationModal. После успешной калибровки поле `Вес, кг` заполняется рабочим весом.

### 7.2 В карточке упражнения (WorkoutView — plan-тренировка)

```mermaid
flowchart LR
    A[WorkoutView<br/>Плановая тренировка] --> B{Есть calibration_ref?}
    B -->|Да| C[Показать рабочий вес<br/>в таблице подходов]
    B -->|Нет| D[Показать плановый вес]
    C --> E[Кнопка<br/>«Перекалибровать»]
    E --> F[CalibrationModal]
```

**UI-изменение:** В хедере карточки рядом с названием — бейдж «⚖️ X кг». При старте сессии set_logs заполняется из calibration_point, а не из plan_sets_scheme.

### 7.3 В автоплане (AutoPlanModal → _build_auto_plan)

```python
async def _build_auto_plan(athlete_id, req, coach_id):
    # ...
    # Изменение №1: при расчёте _auto_week_weight
    for day in template_days:
        for picked in day["exercises"]:
            ex = picked["exercise"]
            # Вместо history_weight → calibration_weight
            point = await db.calibration_points.find_one(
                {"athlete_telegram_id": athlete_id,
                 "exercise_slug": ex["slug"],
                 "status": "active"},
                sort=[("calibrated_at", -1)]
            )
            if point:
                base_weight = point["working_weight"]
            else:
                base_weight = _auto_mean_group_weight(...)
            weight = base_weight * spec["mult"]
```

**Изменение №2:** В результаты автоплана добавляется блок `calibration`:

```json
{
  "calibration_used": [
    {"name": "Жим лёжа", "working_weight": 65, "calibrated_at": "2024-01-15"}
  ],
  "calibration_needed": [
    {"name": "Тяга штанги", "reason": "Нет данных калибровки"}
  ]
}
```

### 7.4 В статистике и истории

На странице `Stats.js` добавляется блок **«Прогрессия калибровок»**:

```mermaid
flowchart LR
    A[StatsPage] --> B[Прогрессия калибровок]
    B --> C[График: вес × дата для каждого упражнения]
    B --> D[Сравнение: calibration_weight vs plan_weight]
    B --> E[Бейдж: «Калибровано N дней назад»]
    B --> F[Кнопка «Обновить калибровку»]
```

**API:** `GET /stats/{tgid}/calibration-progress` возвращает историю калибровок по каждому упражнению.

### 7.5 Интеграция с прогрессией весов

Текущая модель прогрессии: `_auto_week_weight(ex, spec, base, goal)`.

Новая модель:

```python
async def _calibration_week_weight(
    ex_slug: str,
    athlete_id: int,
    spec: dict,          # {week, mult, reps, sets}
    fallback_weight: float,
) -> float:
    """
    1. Найти калибровочную точку (active, последнюю)
    2. Если есть — working_weight * spec["mult"]
    3. Если нет — fallback_weight (история/группа)
    4. Если spec["is_deload"] — working_weight * 0.7 (разгрузка)
    5. Округлить до 2.5 кг
    """
```

### 7.6 Модель ответа калибровки для карточки

```json
{
  "calibration": {
    "status": "calibrated",  // calibrated | needs_update | none
    "working_weight": 65.0,
    "working_reps": 7,
    "working_rpe": 7.5,
    "calibrated_at": "2024-01-15T14:30:00Z",
    "days_since": 3,
    "suggest_ recalibrate": false,
    "attempt_count": 2,
    "history": [
      {"weight": 60, "reps": 8, "rpe": 6.0, "feeling": "light", "timestamp": "..."},
      {"weight": 65, "reps": 7, "rpe": 7.5, "feeling": "target", "timestamp": "..."}
    ],
    "next_plan_weight": 67.5,  // working_weight * 1.04 (прогрессия ~2.5 кг)
    "next_plan_week": 3
  }
}
```

---

## 8. Фронтенд-визуализация калибровки

### 8.1 Компонент CalibrationIndicator (в карточке упражнения)

```
[⚖️ 65 кг · 7 reps · RPE 7.5 · 3 дн. назад]
  └─ Нажатие → CalibrationModal (режим просмотра)
  └─ Иконка ⚠️ если needs_update
```

### 8.2 Компонент CalibrationModal

```
┌─────────────────────────────────────────┐
│  Калибровка: Жим лёжа                   │
│  ─────────────────────────────────────  │
│  Цель: 6-8 повторов · RPE 7.5           │
│                                         │
│  📊 Попытки:                            │
│  ┌──────┬──────┬─────┬──────────┬──────┐│
│  │ Вес  │Reps  │ RPE │ Feeling  │ Итог ││
│  ├──────┼──────┼─────┼──────────┼──────┤│
│  │ 60кг │  8   │ 6   │ Легко    │ ✗    ││
│  │ 65кг │  7   │ 7.5 │ В самый  │ ✓🏆  ││
│  │      │      │     │ раз      │      ││
│  └──────┴──────┴─────┴──────────┴──────┘│
│                                         │
│  🎯 Рабочий вес: 65 кг                  │
│  🔄 Прогрессия на след.неделю: 67.5 кг  │
│                                         │
│  [Сохранить] [Начать заново] [Закрыть]  │
└─────────────────────────────────────────┘
```

### 8.3 Интеграция с дневником тренера

В `CoachDiaryBoard.js`:

```javascript
// При открытии карточки упражнения
useEffect(() => {
    if (!ex.slug || !athleteId) return;
    loadCalibration(athleteId, ex.slug)
        .then((point) => {
            if (point) setCalibration(point);
        })
        .catch(() => {});
}, [ex.slug, athleteId]);
```

При наличии калибровки:
- Поле `Вес, кг` получает дефолтное значение `working_weight`
- Бейдж `⚖️` у названия упражнения
- Кнопка `⟲` для перекалибровки

### 8.4 Интеграция в ExercisePickerModal

При выборе упражнения из пикера, если для него есть калибровка:

```javascript
const handlePicked = (ex) => {
    setExercises((prev) => {
        const next = [...prev];
        // ...
        next[target].calibration = ex.calibration || null;
        if (ex.calibration) {
            next[target].sets = [{
                weight: String(ex.calibration.working_weight),
                sets: "3",
                reps: String(ex.calibration.working_reps),
            }];
        }
        return next;
    });
};
```

---

## 9. UML-диаграмма потока калибровки

```
┌─────────────┐     ┌───────────────────┐     ┌────────────────────┐
│   Тренер    │────▶│  CoachDiaryBoard  │────▶│  CalibrationModal  │
│ (Интерфейс) │     │  (Карточка упр.)  │     │  (Пошаговый подбор)│
└─────────────┘     └───────────────────┘     └────────┬───────────┘
                                                        │
                                                        ▼
                                              ┌────────────────────┐
                                              │  Server /calibrate │
                                              │  Эндпоинты         │
                                              └────────┬───────────┘
                                                        │
                    ┌───────────────────────────────────┼───────────────────────┐
                    │                                   │                       │
                    ▼                                   ▼                       ▼
          ┌─────────────────┐              ┌────────────────────┐   ┌──────────────────────┐
          │ calibration_points│             │  Exercise (каталог)│   │  Auto-plan (_build)  │
          │ MongoDB          │             │  calibration_weight │   │  calibration_weight  │
          │ active/superseded│             │                    │   │  → progress spec     │
          └─────────────────┘              └────────────────────┘   └──────────────────────┘
                    │                                   │                       │
                    ▼                                   ▼                       ▼
          ┌─────────────────┐              ┌────────────────────┐   ┌──────────────────────┐
          │ CoachDiaryBoard │              │  WorkoutView       │   │  Статистика (Stats)  │
          │ подстановка     │              │  set_logs →        │   │  Прогрессия          │
          │ working_weight  │              │  calibration_weight│   │  калибровок          │
          └─────────────────┘              └────────────────────┘   └──────────────────────┘
```

---

---

## 10. AI-калибратор: система промптов и логика

### 10.1 Архитектура AI-калибратора

Калибратор использует ту же инфраструктуру `_ai_chat()` (OpenAI-совместимый API) что и существующие AI-функции (parse, coach, weekly, chat, next).

```
CalibrationModal                  Server (/calibrate)           AI API
┌────────────────┐               ┌──────────────────────┐    ┌──────────┐
│ Пользователь:  │  POST /attempt │ _CALIBRATION_SYSTEM  │───▶│ DeepSeek │
│ вес=60, reps=8 │──────────────▶│ + история попыток    │    │ / Gemini │
│ RPE=6, feeling │               │ + профиль атлета     │◀───│          │
│ =light         │               │ → JSON рекомендация  │    └──────────┘
└────────────────┘               └──────────────────────┘
                                        │
                                        ▼
                                 _calibration_rules()
                                 ┌─────────────────────┐
                                 │ Чистые вычисления:  │
                                 │ Δ = ±5-10%          │
                                 │ округление до 2.5кг │
                                 │ RPE→%1ПМ конверсия  │
                                 └─────────────────────┘
```

**Двухэтапная обработка:**
1. **AI-этап:** ИИ оценивает попытку (RPE, feeling, повторы, история) и даёт качественную рекомендацию
2. **Вычислительный этап:** Числовой расчёт Δ веса + округление (чистая математика, без AI)

### 10.2 Системный промпт AI-калибратора

```python
_CALIBRATION_SYSTEM = (
    "Ты — ассистент опытного силового тренера КАЛИБРАТОР. "
    "Твоя задача — ПОШАГОВО подобрать рабочий вес для подопечного на конкретном упражнении. "
    "Отвечай ТОЛЬКО валидным JSON по схеме:\n"
    '{"assessment":"оценка текущей попытки 1-2 предложения (по-русски, на 'ты', дружелюбно)",'
    '"status":"too_light|too_heavy|found|unknown",'
    '"adjustment_kg":null или число (на сколько кг изменить вес, положительное или отрицательное),'
    '"suggestion":"совет тренера на русском — что делать дальше",'
    '"working_weight":null или число (если вес найден),'
    '"working_rpe":null или число (если вес найден RPE 7-8),'
    '"explanation":"почему такой вердикт: сравни с предыдущей попыткой, учти feeling и RPE"}\n\n'
    "ПРАВИЛА оценки попытки:\n"
    "1. **status='too_light'** — если RPE ≤ 5 ИЛИ feeling='light' ИЛИ повторы ≥ верхней границы + 2\n"
    "2. **status='too_heavy'** — если RPE ≥ 9 ИЛИ feeling='failed'/'heavy' ИЛИ повторы < нижней границы\n"
    "3. **status='found'** — если RPE 6.5-8.5 И feeling='target' ИЛИ RPE 7-8 при любом feeling, "
    "И повторы ВНУТРИ целевого диапазона\n"
    "4. **status='unknown'** — если данных недостаточно (нет RPE, нет feeling)\n\n"
    "ПРАВИЛА adjustment_kg:\n"
    "- Если status='too_light': adjustment_kg = +5-10% от текущего веса (округлить до 2.5 кг)\n"
    "- Если status='too_heavy': adjustment_kg = -(5-10%) от текущего веса (округлить до 2.5 кг)\n"
    "- Если status='found': adjustment_kg = null (вес найден)\n"
    "- Для bodyweight-упражнений без веса: adjustment_kg = null, "
    "в suggestion пиши про увеличение повторов или добавление отягощения\n\n"
    "КОНТЕКСТ:\n"
    "- Целевой диапазон повторов: {target_min_reps}-{target_max_reps}\n"
    "- Целевой RPE: {target_rpe}\n"
    "- Текущий вес: {current_weight} кг\n"
    "- История попыток:\n{attempts_history}\n"
    "- Профиль спортсмена: цель={goal}, опыт={experience}, оборудование={equipment}\n"
    "- 1ПМ по группе: {one_rm_summary}\n"
    "- Ограничения/травмы: {injuries}\n\n"
    "ВАЖНО:\n"
    "- Если это ПЕРВАЯ попытка (история пуста) — оцени по профилю 1ПМ: ~70-75% от 1ПМ "
    "для гипертрофии (8-12 повторов), ~80-85% для силы (3-6 повторов)\n"
    "- Если от предыдущей попытки вес уже менялся — учти направление изменения\n"
    "- Никогда не предлагай вес ниже 0 кг и не выше 95% от 1ПМ\n"
    "- Для новичков (experience='beginner') при too_heavy снижай вес на 10-15%, "
    "а не на 5% — техника важнее веса\n"
    "- Если feeling='failed' (не смог сделать ни одного повтора) — снижай на 15-20%\n"
    "- Компактный, конкретный JSON."
)

_CALIBRATION_RULES = (
    "Ты — система валидации калибровки. Проверь, корректны ли данные попытки. "
    "Отвечай ТОЛЬКО валидным JSON:\n"
    '{"valid":true|false,"issues":["список проблем, если есть"],"suggested_weight":null|число}\n'
    "Проблемы:\n"
    "- Вес вне разумного диапазона (0.5-500 кг для штанги, 0.5-200 для гантелей)\n"
    "- Повторы вне диапазона 1-100\n"
    "- RPE вне диапазона 1-10\n"
    "- feeling должно быть одним из: light, target, heavy, failed\n"
    "- Вес 0 кг при оборудовании barbell/dumbbell/machine — подозрительно\n"
    "- reps=1 при RPE<9 — вероятно, не до отказа\n"
    "- reps > 30 при weight > 0 — подозрительно много повторов с весом"
)
```

### 10.3 Логика сервера `_calibrate_attempt()`

```python
async def _calibrate_attempt(
    point_id: str,
    weight: float,
    reps: int,
    rpe: Optional[float],
    feeling: Optional[str],  # "light" | "target" | "heavy" | "failed"
) -> dict:
    """
    1. Загрузить calibration_point (активную)
    2. Валидировать вход (weight, reps, rpe, feeling)
    3. Собрать историю предыдущих попыток из point
    4. Собрать профиль спортсмена (goal, experience, equipment, injuries, 1RM)
    5. Отправить в AI:
       - system = _CALIBRATION_SYSTEM (с подстановкой target_reps, current_weight, history)
       - user = описание попытки
    6. Получить JSON-ответ от AI
    7. Вычислительный этап:
       - Если adjustment_kg есть и разумный (±50% от веса) → применить
       - Если adjustment_kg выходит за пределы → скорректировать до safe-границ
       - Округлить adjustment_kg до 2.5 кг
       - Проверить, что новый вес не превышает 95% от 1ПМ
    8. Сохранить попытку в point.attempts[]
    9. Если status='found' → пометить point как completed, записать working_weight
    10. Вернуть ответ UI
    """
```

### 10.4 Пример диалога калибровки

**Запрос 1 (первая попытка):**
```json
POST /calibration/cal_001/attempt
{
  "weight": 50,
  "reps": 12,
  "rpe": 5,
  "feeling": "light",
  "target_min_reps": 6,
  "target_max_reps": 8,
  "profile": {"goal": "hypertrophy", "experience": "intermediate"},
  "one_rm": {"bench": 80}
}
```

**Ответ 1 (AI):**
```json
{
  "assessment": "50 кг явно мало — ты сделал 12 повторов при целевом диапазоне 6-8, и RPE всего 5.",
  "status": "too_light",
  "adjustment_kg": 10,
  "suggestion": "Увеличь вес до 60 кг и попробуй снова. Должно получиться 6-8 повторов с RPE 7-8.",
  "working_weight": null,
  "working_rpe": null,
  "explanation": "12 повторов при RPE 5 — это ~60% от 1ПМ. Для целевого RPE 7.5 нужно ~75% 1ПМ = 60 кг."
}
```

**Запрос 2 (вторая попытка):**
```json
POST /calibration/cal_001/attempt
{
  "weight": 60,
  "reps": 7,
  "rpe": 7.5,
  "feeling": "target",
  "history": [{"weight": 50, "reps": 12, "rpe": 5, "feeling": "light"}]
}
```

**Ответ 2 (AI):**
```json
{
  "assessment": "Отлично! 60 кг × 7 повторений с RPE 7.5 — идеальный рабочий вес для гипертрофии.",
  "status": "found",
  "adjustment_kg": null,
  "suggestion": "Рабочий вес найден: 60 кг на 6-8 повторов. Через 2-3 тренировки попробуй добавить 2.5 кг.",
  "working_weight": 60,
  "working_rpe": 7.5,
  "explanation": "7 повторов в целевом диапазоне 6-8, RPE 7.5 — то, что нужно для гипертрофии."
}
```

### 10.5 Интеграция с существующими AI-промптами

**В `_DIARY_COACH_SYSTEM`** добавляется использование калибровки:

```diff
_DIARY_COACH_SYSTEM = (
    "Ты — персональный тренер по силовым..."
    + "Учитывай калибровочные веса спортсмена (calibration), если они есть. "
    + "Если калибровка свежая (< 2 недель) — используй её как базовый вес для прогрессии. "
    + "Если калибровка устарела (> 4 недель) — предложи перекалиброваться."
)
```

**В `_DIARY_WEEKLY_SYSTEM`** добавляется:

```diff
_DIARY_WEEKLY_SYSTEM = (
    "Ты — персональный тренер..."
    + "Посмотри, не устарели ли калибровки упражнений. "
    + "Если калибровочный вес не менялся 4+ недель, предложи его обновить."
)
```

### 10.6 Frontend: CalibrationModal с AI-подсказками

```javascript
const CalibrationModal = ({ open, onClose, exercise, athleteId, coachId }) => {
  const [step, setStep] = useState('setup'); // setup | attempt | result | done
  const [targetMinReps, setTargetMinReps] = useState(6);
  const [targetMaxReps, setTargetMaxReps] = useState(8);
  const [targetRpe, setTargetRpe] = useState(7.5);
  const [attempts, setAttempts] = useState([]);
  const [currentAttempt, setCurrentAttempt] = useState({ weight: null, reps: null, rpe: null, feeling: null });
  const [aiResponse, setAiResponse] = useState(null);
  const [busy, setBusy] = useState(false);

  const startCalibration = async () => {
    setBusy(true);
    // POST /calibration/start 
    const res = await api.startCalibration(athleteId, exercise.slug, {
      target_min_reps: targetMinReps,
      target_max_reps: targetMaxReps,
      target_rpe: targetRpe,
    });
    setCalibrationId(res.id);
    setSuggestedWeight(res.suggested_weight || calculateStartingWeight(exercise));
    setStep('attempt');
    setBusy(false);
  };

  const submitAttempt = async () => {
    setBusy(true);
    const res = await api.submitCalibrationAttempt(calibrationId, {
      weight: currentAttempt.weight,
      reps: currentAttempt.reps,
      rpe: currentAttempt.rpe,
      feeling: currentAttempt.feeling,
    });
    setAiResponse(res);
    setAttempts(prev => [...prev, { ...currentAttempt, ai_assessment: res }]);
    if (res.status === 'found') {
      setStep('done');
    } else {
      setSuggestedWeight(
        res.adjustment_kg 
          ? Math.round((currentAttempt.weight + res.adjustment_kg) / 2.5) * 2.5
          : currentAttempt.weight
      );
      setStep('result');
    }
    setBusy(false);
  };
```

## 11. Итог: что нужно реализовать

### Новые файлы

| Файл | Назначение |
|------|-----------|
| `backend/models.py` (дополнение) | `CalibrationPoint`, поля в `Exercise`, `ProgramExercise` |
| `backend/server.py` (дополнение) | 6 эндпоинтов `/calibration/*` |
| `frontend/src/components/CalibrationModal.js` | Пошаговый подбор веса |
| `frontend/src/components/CalibrationModal.css` | Стили |
| `frontend/src/components/CalibrationIndicator.js` | Бейдж в карточке |

### Изменения в существующих файлах

| Файл | Изменение |
|------|-----------|
| `backend/models.py` | +`CalibrationPoint`, +`calibration_weight/reps/rpe` в `Exercise` |
| `backend/server.py` | +эндпоинты; `_build_auto_plan` → `_calibration_week_weight`; `_diary_cards_or_400` → калибровка |
| `frontend/src/components/CoachDiaryBoard.js` | +иконка калибровки; подстановка working_weight; интеграция с CalibrationModal |
| `frontend/src/components/WorkoutView.js` | +бейдж ⚖️; +кнопка «Перекалибровать» |
| `frontend/src/components/ExercisePickerModal.js` | +показ calibration_weight в списке |
| `frontend/src/components/AutoPlanModal.js` | +блок «Калибровка» в результатах автоплана |
| `frontend/src/pages/Stats.js` | +блок «Прогрессия калибровок» |
| `frontend/src/api.js` | +функции API для calibration |
| `backend/seed.py` | +индекс на `calibration_points` |

### Приоритет реализации

1. 🥇 Модель данных (`CalibrationPoint`) + индексы
2. 🥇 Серверные эндпоинты (start, attempt, confirm, get)
3. 🥇 CalibrationModal (фронтенд, пошаговый подбор)
4. 🥇 Интеграция в CoachDiaryBoard (подстановка рабочего веса)
5. 🥈 Интеграция в WorkoutView (бейдж, перекалибровка)
6. 🥈 Интеграция в автоплан (`_calibration_week_weight`)
7. 🥉 Интеграция в статистику (прогрессия калибровок)
8. 🥉 ExercisePickerModal — показ калиброванного веса