# TrainWithBrain — архитектурный анализ ключевых модулей

Документ описывает четыре модуля, на которых держится вся работа с тренировками:
модель данных тренировки/подхода, импорт (ИИ-разбор текста, файлов и фото),
доступ к ИИ-модели и статистику/историю. Анализ сделан по фактическому коду
`/opt/trainwbrain` (FastAPI + MongoDB + React), с указанием файлов и строк.

> **О нумерации строк.** Рабочее дерево активно правилось во время анализа
> (в частности, добавлялся импорт истории из заметок тренера), поэтому номера
> строк — ориентир, а не контракт. Рядом с каждой ссылкой указано имя функции
> или эндпоинта: искать нужно по нему. В шапке каждого раздела зафиксирован
> sha256 файла на момент анализа.

## Содержание

1. [Модуль 1 — Модель данных тренировки и подхода](#модуль-1--модель-данных-тренировки-и-подхода)
2. [Модуль 2 — Импорт: ИИ-разбор, шаринг программ, разбор записей дневника](#модуль-2--импорт-ии-разбор-текстфайлфото-шаринг-программ-разбор-записей-дневника)
3. [Модуль 3 — Модуль доступа к ИИ-модели](#модуль-3--модуль-доступа-к-ии-модели)
4. [Модуль 4 — Статистика и история тренировок](#модуль-4--статистика-и-история-тренировок)
5. [Приложение — реализованный импорт истории из заметок](#приложение--реализованный-импорт-истории-из-заметок)

---

## МОДУЛЬ 1 — Модель данных тренировки и подхода

> Номера строк — по зафиксированному снимку рабочего дерева (sha256 `backend/server.py` = `b96f2ce04327ed46ec5b1c3efede85d86cc88aa9e8b7f679662991af5a595cfba`, 10396 строк; `backend/models.py` = `01d4faa9cbd385e3da877ea38d7c5fd87ab50be1b400ae1abfb22100c9d09053`, 705; `backend/seed.py` = `688a78927065f38407001e124eabb894f450aaec8e98eb97c05d68e7e672d223`, 564): рабочее дерево в момент анализа правилось. Рядом с ключевыми ссылками указана функция, чтобы ссылку можно было найти после правок файла.

Модуль живёт в **одной коллекции `workout_sessions`**: в ней и тренировка по плану (`mode` отсутствует или `"plan"`), и свободная запись дневника (`mode == "diary"`, `plan_id == null`). Внутри — три уровня представления подходов: групповая схема `sets_scheme` (вес×подходы×повторы), по-подходный чек-лист `set_logs` и агрегат `stats`. Сверху — `programs` (шаблоны) и `plans` (снимок шаблона под спортсмена).

---

### 1. Документ `workout_sessions`

Документ **не проходит через Pydantic-модель при записи**: он собирается сырым dict в `start_session` (`backend/server.py:3579-3597`) и `_diary_create_impl` (`backend/server.py:7829-7845`). Поэтому дефолты `WorkoutSession` не материализуются: план-сессия не содержит ключей `mode`, `rpe`, `notes`, `client_key`, `stats`. Все читатели обязаны использовать `.get(...)`.

#### 1.1 Идентичность, привязка, жизненный цикл

| Поле | Значение | Кто пишет | Кто читает |
|---|---|---|---|
| `_id` | ObjectId Mongo; наружу не отдаётся (`{"_id": 0}` во всех чтениях) | Mongo | — (в JSON не попадает) |
| `id` | `str(uuid.uuid4())` | `backend/server.py:3580` (старт), `backend/server.py:7830` (дневник) | `backend/server.py:3776` (`get_session`), вебсокет-снимки, все мутации |
| `athlete_telegram_id` | владелец | `backend/server.py:3582` / `backend/server.py:7831` | гварды `backend/server.py:1703`, `backend/server.py:1714`; индексы `backend/seed.py:470,478,481,488,493,537` |
| `coach_telegram_id` | тренер плана → инициатор → активная связь (`backend/server.py:3573-3576`) | `backend/server.py:3583` / `backend/server.py:7831` | `backend/server.py:4330` (`confirm_session`), уведомления |
| `plan_id` | `null` у дневника | `backend/server.py:3581` / `backend/server.py:7831` | `get_session_deviation` `backend/server.py:5079`, `_session_deviation` `backend/server.py:3216`, карта мышц |
| `mode` | **план-сессии ключа не имеют**, пишется только `"diary"` | `backend/server.py:7832` | `backend/server.py:3686` (дефолт `"plan"` в `_history_item`); фильтры `backend/server.py:7730`, `backend/server.py:8330`; индекс `backend/seed.py:493` |
| `week_index`, `day_index` | `None` у дневника | `backend/server.py:3584` / `backend/server.py:7832` | `backend/server.py:3362` (`get_plan_day`), селектор дней |
| `date` | ISO `YYYY-MM-DD`; план — из запроса или сегодня (`backend/server.py:3585`); дневник — `_diary_date_or_400` `backend/server.py:7574` | оба | `_session_day` `backend/server.py:4436`, запросы по дню `backend/server.py:4424`, сортировки истории |
| `title` | заголовок дня / дневника | `backend/server.py:3586` / `backend/server.py:7834` | `frontend/src/pages/SessionDetail.js:120` |
| `status` | `in_progress` / `finished` | старт `backend/server.py:3587`; авто-закрытие `backend/server.py:4001-4005` и `backend/server.py:3860-3870`; `finish_session` `backend/server.py:4173`; дневник `backend/server.py:8224-8236` | все гварды мутаций `backend/server.py:3251`, `backend/server.py:4014` |
| `live_status` | `on_workout` / `completed` | `backend/server.py:3594`, finish `backend/server.py:4177`, pause `backend/server.py:4312-4313`, дневник `backend/server.py:8234` | `backend/server.py:10046` (`get_clients_live_status`), `DateSelector.js` |
| `status_updated_at` | **разнотипно**: datetime у плана (`backend/server.py:3595`, `backend/server.py:4180`), ISO-строка у дневника (`backend/server.py:8235`) | оба | агрегации live-статуса |
| `paused` | bool; `paused_at`/`paused_total_sec` отсутствуют в модели и коде | старт `backend/server.py:3587`, pause `backend/server.py:4309-4319`, finish `backend/server.py:4176`, resume `backend/server.py:4277` | `backend/server.py:3538` (`active_other`), `DateSelector.js:886`, `DateSelector.js:990` |
| `started_at` | ISO-строка | `backend/server.py:3589` / `backend/server.py:7836` | `backend/server.py:3151-3163` (`duration_sec`) |
| `finished_at` | ISO или `None` | finish `backend/server.py:4175`, авто-закрытие `backend/server.py:4005`, дневник `backend/server.py:8229-8233` | история, длительность, сортировки |
| `created_at`, `updated_at`, `last_event_at` | ISO-строки | все мутации | порядок RT, сортировки |

#### 1.2 Контент, дневник, служебные поля

| Поле | Кто пишет | Кто читает |
|---|---|---|
| `exercises[]` | `backend/server.py:3010` (`_build_session_exercises`); мутации; `backend/server.py:7649` (`_diary_cards_or_400`) | везде |
| `stats` (замороженный снимок) | finish `backend/server.py:4174`; авто-close `backend/server.py:4011-4013`; правка истории `backend/server.py:4141-4143`; дневник `backend/server.py:7851` и `backend/server.py:7786` | `backend/server.py:4448-4452` (`_get_session_stats`), `backend/server.py:3696` (история), агрегаты |
| `version` | каждый write: `$set version+1` | условия `update_one` — `backend/server.py:3872`, `backend/server.py:4014`, `backend/server.py:4142`, `backend/server.py:4181`, `backend/server.py:4286`, `backend/server.py:4310` |
| `client_key` | только дневник, `backend/server.py:7842` | replay `backend/server.py:7819-7824` и `backend/server.py:7855-7859`; уникальный частичный индекс `backend/seed.py:488-492` |
| `raw_input`, `source_input` | `backend/server.py:7839-7840` | ИИ-разбор |
| `rpe`, `notes` | `backend/server.py:7838` | `backend/server.py:7936-7939` (`_diary_difficulty`), `frontend/src/components/DiaryHome.js:128` |
| `difficulty_score/category/source/ai`, `difficulty_reason` | `backend/server.py:7847-7850`; `backend/server.py:7780-7785`. **Нет в модели `WorkoutSession`** | `backend/server.py:7972` (`_diary_difficulty_out`), `frontend/src/components/DiaryHome.js:128` |
| `ai_feedback` | `backend/server.py:9837` (`diary_analyze`) | `frontend/src/components/DiaryHome.js:296` |
| `muscle_load` | `backend/server.py:5442-5450` (`_store_muscle_load`, фоном при finish) | `backend/server.py:5592-5596` (`_athlete_muscle_map`). **Нет в модели** |
| `coach_confirmed`, `confirmed_by`, `confirmed_at`, `session_confirmed_at` | `backend/server.py:4341-4346` (`confirm_session`) | UI тренера |
| `started_by` (`"athlete"`/`"coach"`) | `backend/server.py:3588` / `backend/server.py:7836`. **Нет в модели** | `frontend/src/components/DateSelector.js:600`, `frontend/src/pages/CoachLiveSession.js` |

Следствия: топ-уровневого `duration_sec` **нет** — длительность только в `stats.duration_sec` (`backend/server.py:3151-3180`), при этом `frontend/src/components/DateSelector.js:1254` читает `session.duration_sec` (мёртвая ветка). `status="aborted"` не пишется нигде. `started_by`, `client_key`, `difficulty_*`, `muscle_load` не описаны в `WorkoutSession` (`backend/models.py:282-321`), а `extra="ignore"` (`backend/models.py:283`, конфиг `WorkoutSession`) скрывает дрейф.

#### 1.3 Уровень упражнения (`backend/models.py:251-279`)

`order`, `exercise_id/slug/name`, `muscle_group`, `muscle_letter`, `difficulty`, `sets_scheme` (`backend/models.py:260`), `plan_sets_scheme` (`backend/models.py:261`), `set_logs` (`backend/models.py:262`), `rest_seconds`, `tonnage`, `status` (`pending|in_progress|done|skipped`, `backend/models.py:265`), `comment`, `edited`, `lift_group`, `is_accessory`, `filled_by`, `coach_confirmed/confirmed_by/confirmed_at`, `superset_id/superset_order/rest_after_superset` (`backend/models.py:277-279`).

`_view_exercise` (`backend/server.py:2974-3001`) **не переносит** `weight_type`, `target_sets`, `target_reps`, `target_rpe`, `notes` упражнения и все `superset_*`. То есть поля суперсетов есть в модели, но в документ сессии не попадают никогда.

---

### 2. Три уровня подходов

#### 2.1 Уровни

| Уровень | Структура | Где рождается | Где хранится |
|---|---|---|---|
| L1. Вход | `SetScheme` (weight, sets, reps, notes) `backend/models.py:57-67` | валидация плана `_norm_sets_scheme` `backend/server.py:2666-2683`; дневника `_norm_scheme` `backend/server.py:7517-7571` | payload |
| L2. Схема групп | `SessionSet` (weight, sets, reps, percent_1rm, notes) `backend/models.py:227-234` | `_resolve_sets` `backend/server.py:2901-2926` (добавляет `percent_1rm` при наличии 1ПМ), `_view_exercise` `backend/server.py:2974` | `sets_scheme` (факт) и `plan_sets_scheme` (копия плана, `backend/server.py:2987`) |
| L3. Подходы | `SetLog` (weight, reps, percent_1rm, notes, done, skipped) `backend/models.py:236-249` | `_expand_set_logs` `backend/server.py:2929-2948` | `set_logs` |
| L4. Агрегат | dict `stats` | `_session_stats` `backend/server.py:3136-3192` | `session.stats` + пересчёт на чтении |

#### 2.2 Правила развёртки и схлопывания

- **L2→L3** (`_expand_set_logs`, `backend/server.py:2929-2948`): каждая группа разворачивается в `sets` логов с копией `weight`, `reps`, `percent_1rm`, `notes`; `done=False, skipped=False`. `sets = max(1, int(sets))` — группа с `sets=0` молча становится одним подходом. Разворот только для не-accessory (`backend/server.py:3016-3018`): у подсобных `set_logs` пуст, они отмечаются целиком.
- **L3→L2** (`_scheme_from_logs`, `backend/server.py:2950-2971`): при `only_done=True` не-`done` логи пропускаются; сливаются **только подряд идущие** записи с равными (weight, reps, percent_1rm, notes), `sets` инкрементируется. Обратимо лишь для сценария «сделал всё подряд как в плане».
- **Потери данных:**
  - `skipped` и невыполненные подходы исчезают из факт-схемы: `log_session_set` перезаписывает `sets_scheme = _scheme_from_logs(logs, only_done=True)` на каждое изменение (`backend/server.py:3970-3971`). «Пропустил второй подход» остаётся только в `set_logs` и не видно в схеме/тоннаже.
  - `_norm_sets_scheme` (`backend/server.py:2666-2683`) для плана выбрасывает `notes` (в отличие от дневникового `_norm_scheme`, сохраняющего до 500 символов, `backend/server.py:7564-7569`) — комментарий тренера к группе подходов не переживает правку плана через API.
  - `_view_exercise` кладёт в `plan_sets_scheme` копию `sets_scheme` (`backend/server.py:2987`): у дневниковых карточек «план = факт», поэтому `volume_pct` всегда 100 %.
  - `percent_1rm` считается один раз (`backend/server.py:2918`) из `plan.one_rep_max`; при правке веса подхода в `log_session_set` (`backend/server.py:3950-3955`) **не пересчитывается** — сводка `lifts` продолжает показывать плановый процент, а fallback-оценка 1ПМ при неизвестных повторах опирается на него (`backend/server.py:3108-3112`).

#### 2.3 Как выводится факт и статистика

- Статус упражнения машинный: все подходы `settled` (done или skipped) → `done` (если есть хоть один done) либо `skipped`; частично → `in_progress`; ничего → `pending`, и следующее pending становится активным (`backend/server.py:3974-3994`; `backend/server.py:3820-3870`). Кнопка «Выполнить всё» (`backend/server.py:3816-3823`) ставит done **всем** подходам — «2 из 3» одиночным тапом не отметить.
- `_session_stats` (`backend/server.py:3136-3192`): `tonnage` — только по целиком выполненным упражнениям (`backend/server.py:3139-3146`), по done-логам, а для legacy без логов — по замороженному `exercise.tonnage`; `sets_done` — сумма `_performed_sets` **только по done-упражнениям** (`backend/server.py:3168`, хелпер `backend/server.py:3046-3053`); `sets_planned`/`tonnage_planned` — из `plan_sets_scheme` (`backend/server.py:3169-3170`); `progress_pct` — по упражнениям (`backend/server.py:3165`); `duration_sec` — `finished − started` **без вычета пауз** (`backend/server.py:3151-3163`); `group` — буквы групп, `difficulty` — максимум по `_DIFF_RANK` (`backend/server.py:3148-3149`), `lifts` — `_lift_summary` `backend/server.py:3093`, `muscle_sets` — `backend/server.py:3122`.
- `_exercise_volume_sets` (`backend/server.py:5155-5171`): приоритет done-логам; логи есть, но ничего не done → (0, 0); логов нет → замороженный `exercise.tonnage` + `_sets_count(sets_scheme)`. Частично выполненное упражнение (статус не done) в тоннаж сессии не попадает.
- Сложность дневника (`_diary_difficulty`, `backend/server.py:7910-7969`): `load` считается по `sets_scheme` и тоннажу, `score = round(load*0.7)`, при `rpe` — смесь 0.6/0.4 с `rpe*10` (`backend/server.py:7935-7939`), категории по порогам 36/61/81 (`backend/server.py:7942-7949`).
- Заморозка vs пересчёт: `_get_session_stats` (`backend/server.py:4448-4452`) доверяет `stats`, если это dict с `"tonnage"`; `_serialize_session` **всегда** пересчитывает `stats` (`backend/server.py:3244-3248`). `GET /sessions/{id}` и история могут показать разные цифры.

---

### 3. Программа → План → Сессия

#### 3.1 Шаблон (`programs`), `backend/models.py:144-168`

Поля шаблона (`ProgramTemplateCreate` `backend/models.py:114-127` → `ProgramTemplate` `backend/models.py:144-168`): `id`, `slug`, `name`, `description`, `author`, `level`, `goal`, `days_per_week`, `weeks_count`, `weeks`, `is_builtin`, `owner_telegram_id`, `tags`, `source`, `share_code`, `shared_from`, `default_one_rep_max`, `requires_maxes`, `base_maxes`, `created_at`, `updated_at`.

Вложенность `weeks[] → days[] → exercises[]`:

- `ProgramWeek` (`backend/models.py:103-109`): `week_index`, `published: bool = True`, `days`. **Сидируемые недели не содержат `published`** (`_replicate_weeks`, `backend/seed.py:221-224`) — дефолт материализуется только при валидации моделью.
- `ProgramDay` (`backend/models.py:94-101`): `day_index`, `title`, `is_rest`, `exercises[]`. `ProgramExercise` (`backend/models.py:69-92`): `exercise_id/slug/name`, `target_sets` (78), `target_reps` (79), `target_weight` (80), `weight_type` (81), `target_rpe` (82), `rest_seconds` (83), `notes` (84), `sets_scheme` (85), `lift_group` (86), `is_accessory` (87), `superset_id/order/rest_after_superset` (89-91). `_ex` (`backend/seed.py:187-212`) заполняет `sets_scheme` и `target_*`; `_day` (`backend/seed.py:215-218`) проставляет `order` с нуля; `_template_doc` (`backend/seed.py:229-248`) считает `weeks_count`.
- Встроенные шаблоны: `full-body-beginner` (4 недели), `upper-lower-hypertrophy` (4), `powerlifting-peaking` (3, `default_one_rep_max=PL_ONE_REP_MAX`) — `backend/seed.py:368-392`, `PL_ONE_REP_MAX` `backend/seed.py:305`. Импорт — `_imported_templates` `backend/seed.py:404` (может нести `requires_maxes`/`base_maxes`).
- Сидирование идемпотентно: `seed_builtins` `backend/seed.py:441-458`.

#### 3.2 План (`plans`), `backend/models.py:187-208`

Поля плана: `id`, `athlete_telegram_id`, `coach_telegram_id`, `source_template_id`, `name`, `status`, `start_date`, `current_week`, `weeks`, `one_rep_max`, `maxes`, `training_days`, `visibility`, `published_at`, `prepared_by_coach`, `share_token`, `created_at`, `updated_at`.

`create_plan` (`backend/server.py:1214-1290`): при `template_id` берётся `tpl["weeks"]` как снимок структуры, `one_rep_max` — из `default_one_rep_max`. При заданных `maxes`/`training_days`:

- `_scale_and_map_weeks` (`backend/server.py:1168-1205`) масштабирует **только `sets_scheme[].weight`** коэффициентом `athlete_max/base_max` по `lift_group` с округлением до 2.5 кг (`backend/server.py:1199-1201`); `target_weight` не пересчитывается и после масштабирования неактуален (при этом `_resolve_sets` `backend/server.py:2906-2912` берёт его как fallback при пустой схеме).
- `_remap_week_days` (`backend/server.py:1142-1165`) расставляет не-rest дни на выбранные `training_days` (1=Пн…7=Вс), **удаляя rest-дни** (отсутствующий день = отдых); лишние тренировки занимают ближайшие свободные слоты.

Видимость: `draft|published` (`backend/models.py:202`). Опубликованный план гасит прежние active/draft (`backend/server.py:1260-1266`); `backend/server.py:2551` (`set_plan_visibility`) и `backend/server.py:2580` (`publish_plan_week`) — те же правила. План создаётся через `Plan(...)` + `model_dump()` (`backend/server.py:1262-1281`), поэтому у него, в отличие от сырых программ, материализованы все дефолты вложенных моделей (включая `published: True` у недель). **Версии у плана нет**: правки недель пишутся цельным `$set {"weeks": ...}` без CAS (`_save_plan_weeks`, `backend/server.py:2728-2734`) — last-write-wins. Индекса на `plans.id` нет (`backend/seed.py:461-541`) — поиск по id идёт сканом.

#### 3.3 Чем шаблон отличается от плана и сессии

| Измерение | Шаблон `programs` | План `plans` | Сессия `workout_sessions` |
|---|---|---|---|
| Недели | `weeks` без `published` (сид) или с ним (конструктор) | материализованные дефолты, дни переиндексированы, rest-дни удалены | `week_index`/`day_index`, тело — `_build_session_exercises` `backend/server.py:3010` |
| Упражнение | `ProgramExercise` целиком (`weight_type`, `target_*`, `notes`, superset) | то же + масштабированные веса | `_view_exercise` `backend/server.py:2974-3001`: без `weight_type`, `target_*`, `notes`, superset; добавлены `percent_1rm`, `muscle_letter`, `plan_sets_scheme`, `set_logs`, `tonnage`, `status`, `filled_by` |
| Жизненный цикл | статичен | `status: draft/active/completed` (`paused` объявлен в комментарии `backend/models.py:195`, но не пишется), `current_week`, `start_date` | `status: in_progress/finished` + `live_status` |
| Гонки | последний записавший | last-write-wins (`backend/server.py:2728-2734`) | CAS по `version` во всех мутациях |

Неделя скрывается только от самого спортсмена (`get_plan_day`, `backend/server.py:3384-3388`: `is_owner and published is False`); тренер видит любую. `start_session` проверяет публикацию тем же условием `uid == athlete` (`backend/server.py:3564-3568`) — тренер, стартующий без `coach_telegram_id`, проверку обходит.

---

### 4. Инварианты

1. **Одна живая сессия на спортсмена**: проверка `active_other` (`backend/server.py:3533-3556`) + частичный **уникальный индекс** `athlete_telegram_id` при `status="in_progress"` (`backend/seed.py:481-485`). Индекс действует и на `update_one`, а не только на вставку.
2. **Статус-машина**: `in_progress → finished` (finish `backend/server.py:4155`; авто-закрытие `backend/server.py:4001-4005` и `backend/server.py:3860-3870`); `finished → in_progress` только `resume_session` (`backend/server.py:4270-4290`, сбрасывает `stats: None`). `aborted` не используется.
3. **Идемпотентность plan-старта**: повторный `start_session` на ту же `(plan, week, day, status != finished [, date])` возвращает существующую (`backend/server.py:3521-3529`); гонка ловится `DuplicateKeyError` → 409 `active_session_exists` с сериализованной сессией (`backend/server.py:3600-3625`).
4. **Идемпотентность дневника по `client_key`**: уникальный частичный индекс `(athlete, client_key)` при `client_key: {$type: "string"}` (`backend/seed.py:488-492`); replay при вставке (`backend/server.py:7819-7824`) и в `except DuplicateKeyError` (`backend/server.py:7855-7859`). Ключ одноразовый: повторный POST с тем же ключом вернёт старую запись, а не создаст новую.
5. **Оптимистичная блокировка `version`**: каждая мутация — `update_one({"id", "version": cur}, {..., "version": cur+1})`, 0 совпадений → 409 (`backend/server.py:3872-3875`, `backend/server.py:4014-4017`, `backend/server.py:4142-4147`, `backend/server.py:4181-4185`, `backend/server.py:4310-4315`, `backend/server.py:4341-4347`). Дневник дополнительно сверяет `payload.version` (`backend/server.py:7773-7775`). **Исключения:** план (§3.2) и мёртвый `_apply_session_mutation` (`backend/server.py:3257-3295`) / `_touch_session_event` (`backend/server.py:3352-3357`) — написаны, но не вызываются.
6. **Один день — одна отметка**: уникальный `plan_day_marks (plan_id, week_index, day_index)` (`backend/seed.py:496-498`).
7. **День 1..7 = Пн..Вс**, отсутствующий день = отдых (`backend/server.py:1142-1157`, `backend/server.py:3384-3388`) — семантика, на которую опираются `_remap_week_days` и `get_plan_day`.

---

### 5. Что реально читает UI

Далее `SessionDetail.js` = `frontend/src/pages/SessionDetail.js`, `WorkoutView.js` = `frontend/src/components/WorkoutView.js`, `DateSelector.js` = `frontend/src/components/DateSelector.js`, `DiaryHome.js` = `frontend/src/components/DiaryHome.js`, `CoachDiaryBoard.js` = `frontend/src/components/CoachDiaryBoard.js`.

**`SessionDetail.js`** (отчёт): `title` (`SessionDetail.js:120`); `finished_at || date` (`124`); `stats.group` (`124`); `stats.tonnage` (`126`); `stats.progress_pct` (`127`); `stats.done_count/total_count` (`130`); `stats.sets_done` (fallback — пересчёт done-логов, `131`); `stats.duration_sec` (`132`); карта мышц через `getSessionMuscleMap` (`5`, `81`) → `regions`/`trained`/`load.summary` (`90-144`); список упражнений (`143`) — только `status === "done"`, `order`, `exercise_name`, `set_logs.filter(done).length || sets_scheme.length`, `tonnage`. Веса и повторы подходов в отчёте не читаются вовсе.

**`WorkoutView.js`** (живой экран, используется и в дневнике как `isPreview`): `view.status` (`WorkoutView.js:688`); `stats.tonnage` (`896`), `stats.group` (`900`), `stats.difficulty` (`904`); `view.started_at` (`799`) и `stats.duration_sec` (`861`) для таймера; по упражнению — `status`, `order`, `is_accessory` (`352`), `set_logs` (`168`, `356`), `filled_by` (`387`), `edited` (`392`), `comment` (`407`, `539`), `sets_scheme` (`505`, `523`; дифф через `diffSets` `31-44`), `tonnage` (`526`), `muscle_letter` (`527`), `difficulty` (`528`), `superset_id` (`745`, всегда `undefined`). В `PlanRows` читается `ex.weight_type` (`507`, `523`, `321-323`) — **сервер его не пишет**, ветка «Свой вес» не рендерится никогда.

**`DateSelector.js`**: `session.status` (`DateSelector.js:810`), `session.paused` (`886`, `990`), `stats.duration_sec` (`881`), `exercises` (`813`), `started_by` (`600`), `title`/`day_index` (`1213`), мёртвый `session.duration_sec` (`1254`); `planSetsByOrder` строится из **сырого плана** `plan.weeks[].days[].exercises[].sets_scheme` по позиционному индексу `order` (`155-165`); realtime применяет `session.*`-снимок из вебсокета (`582-600`).

**`DiaryHome.js`**: `s.date` (`DiaryHome.js:118`, `121`), `difficulty_score`/`difficulty?.score` (`128`), `stats` (`132`), `ai_feedback` (`296`); рендерит `WorkoutView isPreview`.

**`CoachDiaryBoard.js`**: `sessionToDraft` — `ex.sets_scheme` (`CoachDiaryBoard.js:106`), `set_logs.filter(done && !skipped)` (`107`), `is_accessory` (`109`), `notes`/`comment` (`118`); при сохранении шлёт `client_key` (`354`) и `version` (`347-348`); обрабатывает `version_conflict` с повторным чтением `detail.session` (`361`), `active_diary_exists`/`active_session_exists` (`367+`); читает `session.difficulty` (category/reason/ai, `821-836`).

**`plan_sets_scheme` не читает ни один компонент фронтенда** (grep по `frontend/src` — 0 совпадений). Дифф в UI идёт по сырому плану, а серверные `volume_pct`/`deviation` — по снимку сессии: после правки плана во время тренировки они расходятся.

---

### Слабые места и риски

1. **Потеря метаданных упражнения при входе в сессию.** `_view_exercise` (`backend/server.py:2974-3001`) не переносит `weight_type`, `target_sets/reps/rpe`, `notes`, `superset_*`. Итог: «Свой вес» не отображается (`WorkoutView.js:507`, `WorkoutView.js:321-323`), суперсеты не группируются (`WorkoutView.js:745`), комментарий тренера к упражнению исчезает из карточки.
2. **`plan_sets_scheme` — полумёртвое поле.** Пишется (`backend/server.py:2987`), но не читается фронтендом; UI-дифф идёт по сырому плану (`DateSelector.js:155-165`), серверные метрики — по снимку. У дневника план = факт (`backend/server.py:7595`→`7637`), поэтому `volume_pct` всегда 100 % (`backend/server.py:3169-3171`).
3. **Дневник не умеет частичное выполнение.** `_diary_exercise_card` разворачивает схему в `set_logs` со всеми `done=True` (`backend/server.py:7640-7644`); правка заменяет `exercises` целиком (`backend/server.py:7740-7742`). Пропуски, по-подходные веса и повторы при редактировании записи теряются безвозвратно.
4. **`_scheme_from_logs` (`backend/server.py:2950-2971`) — необратимое схлопывание.** Пропущенные подходы исчезают из факт-схемы (перезапись `backend/server.py:3970-3971`); сливаются только подряд идущие равные группы; сравнение float и `percent_1rm`; итоговое число групп может не соответствовать чек-листу.
5. **`percent_1rm` замораживается при старте** (`backend/server.py:2918`) и не пересчитывается при изменении веса подхода (`backend/server.py:3950-3955`). `_lift_summary` (`backend/server.py:3108-3112`) считает 1ПМ от **планового** процента (`plan_top`) и отдаёт его же в `percent_1rm`; при повторах > 1 спасает формула Эпли (`_est_1rm`, `backend/server.py:3023-3037`), но при неизвестных повторах и в отображаемом проценте значение остаётся устаревшим.
6. **Индекс «одна активная» противоречит дневнику.** Индекс `backend/seed.py:481-485` уникален на `athlete_telegram_id` при `in_progress` **без учёта mode**, а `_diary_live_other` (`backend/server.py:7723-7732`) проверяет только `mode="diary"` и в docstring утверждает, что план и дневник могут идти параллельно. Не могут: живой план + живой дневник = `DuplicateKeyError`. В `_diary_create_impl` этот случай маскируется под `active_diary_exists` с несохранённой сессией (`backend/server.py:7853-7861`).
7. **`resume_session` может дать 500.** Из `active_other` исключены `paused: true` (`backend/server.py:4246-4251`), но индекс считает paused-сессию активной и применяется к `update_one` — перевод finished→in_progress при существующей активной сессии даёт необработанный `DuplicateKeyError` (`backend/server.py:4286`). `start_session` при этом paused блокирует корректно (`backend/server.py:3533-3548`) — два пути расходятся.
8. **Длительность не учитывает паузы.** Полей `paused_at`/`paused_total_sec` нет ни в модели (`backend/models.py:282-321`), ни в коде; `_session_stats` считает `finished − started` (`backend/server.py:3151-3163`). Пауза «застывает» в длительности, а UI-таймер (`WorkoutView.js:799-806`) рассинхронизируется со `stats.duration_sec`.
9. **Два источника статистики.** `_serialize_session` всегда пересчитывает (`backend/server.py:3247`), история и агрегаты берут замороженное (`backend/server.py:4448-4452`). Правка завершённого упражнения пересчитывает `stats` (`backend/server.py:4141-4143`), но `muscle_load`, записанный при finish (`backend/server.py:5442-5450`), остаётся старым — карта периода и карта сессии расходятся.
10. **План без версии и без индекса по id.** `_save_plan_weeks` — цельный `$set weeks` без CAS (`backend/server.py:2728-2734`): параллельные правки затирают друг друга. `plans.id` и `workout_sessions.id` не проиндексированы (`backend/seed.py:461-541`), при этом поиск по ним — основной паттерн доступа.
11. **`_norm_sets_scheme` не имеет верхних границ** (`backend/server.py:2666-2683`): вес может быть `NaN/Inf`, `sets`/`reps` не ограничены (в отличие от `SetLogReq.validated` `backend/server.py:3892-3910` и дневникового `_norm_scheme` `backend/server.py:7554-7571`). Битые значения докатываются до `_expand_set_logs` и статистики; `notes` при этом выбрасываются.
12. **`edit_session_exercise` теряет по-подходный факт при смене схемы**: done/skipped переносятся позиционно, старые вес/повторы перезаписываются новым шаблоном, короткая схема молча теряет отметки (`backend/server.py:4119-4130`); `plan_sets_scheme` не обновляется — девиации считаются от старого плана.
13. **Дрейф схемы**: `started_by` (`backend/server.py:3588`), `client_key` (`backend/server.py:7842`), `difficulty_*`, `muscle_load` не описаны в `WorkoutSession`; `status="aborted"` мёртв; `status_updated_at` разнотипен (datetime `backend/server.py:3595` vs ISO `backend/server.py:8235`) — агрегации live-статуса (`backend/server.py:10046`) сравнивают разные BSON-типы. `extra="ignore"` (`backend/models.py:283`) маскирует это.
14. **Пропуски считаются по-разному**: `_performed_sets` (`backend/server.py:3046-3053`) учитывает лог с `done=True`, даже если он `skipped=True` (возможно в legacy-данных, а правка `backend/server.py:4123-4127` переносит оба флага независимо), а `_completed_sets_session` (`backend/server.py:3700-3720`) требует `done && !skipped` — объём и карта мышц могут взять разные наборы.
15. **Частичное выполнение невидимо для объёма и тоннажа**: и `tonnage`, и `sets_done` считаются только по упражнениям со `status="done"` (`backend/server.py:3139-3146`, `backend/server.py:3168`), поэтому «2 из 3 подхода» не попадают ни в тоннаж, ни в `volume_pct`, пока упражнение не закроется целиком, — хотя в чек-листе эти подходы уже отмечены.
16. **Обход проверки публикации недели**: условие `uid == req.athlete_telegram_id` (`backend/server.py:3564-3568`) не срабатывает для тренера без `coach_telegram_id`; подтверждение тренером (`backend/server.py:4330-4355`) не требует `finished` и не сбрасывается последующими правками.
17. **Канонические группы мышц обрывают буквенную статистику**: `_valid_muscle_group` принимает канон (`backend/server.py:7511-7515`), но `MUSCLE_LETTER` (`backend/seed.py:70-77`) не содержит `upper_back/traps/front_delts/side_delts/rear_delts/forearms/abs/lower_back/...` — у таких упражнений `muscle_letter=""`, и они выпадают из `group_letters`, `stats.group` и `_muscle_sets` (`backend/server.py:3122-3130`).
18. **`ensure_indexes` проглатывает ошибки** при старте (`backend/server.py:10343`): часть индексов, включая уникальные, может отсутствовать в проде без единого лога — инварианты §4 перестают действовать.

---

## Модуль 2 — Импорт: ИИ-разбор (текст/файл/фото), шаринг программ, разбор записей дневника

Разбор по фактическому коду `/opt/trainwbrain`. Все ссылки — `файл:строка`.

### 2.1 Точки входа

Бэкенд (все под `Depends(get_current_user)`, кроме явно публичных):

| Метод и путь | Обработчик | Вход / лимит | Режим | Конвейер |
|---|---|---|---|---|
| `POST /ai/program/questions` | `backend/server.py:7206` | `prompt` ≥ 10 симв. | **синхронный** `_ai_chat` (`6512`) | `_AI_QUESTIONS_SYSTEM` (`6806`) → `_extract_json` (`6632`) |
| `POST /ai/program/generate` | `backend/server.py:7234` | `prompt` ≥ 10, `answers[]` ≤10 | job `kind="generate"` | `_AI_SYSTEM_GEN` (`6695`) + стрим → `_ai_build_template` (`6832`) |
| `POST /ai/program/refine` | `backend/server.py:7264` | `template_id`, `feedback` ≥ 5 | job `kind="refine"` | `_template_to_ai_json` (`7000`) → `_ai_build_template(replace=doc)` |
| `POST /ai/program/parse` | `backend/server.py:7316` | `text` ≥ 20 симв., верхней границы нет | job `kind="parse"` | `_ai_parse_text(text, current, job_id)` (`7297`) — стрим |
| `POST /ai/program/parse-file` | `backend/server.py:7328` | `.xlsx/.csv/.txt/.tsv/.md`, ≤ 5 МБ | **синхронный** (`_ai_parse_text(..., job_id=None)` → `_ai_chat`) | `openpyxl` → TSV по ≤5 листам (`7337`–`7350`) |
| `POST /ai/program/parse-photo` | `backend/server.py:7381` | 1–8 фото, каждое ≤ 8 МБ (`7385`–`7389`) | job `kind="parse-photo"` | `_ai_chat_vision` (`6557`) + `_VISION_EXTRACT_PROMPT` (`7361`) → текст → `_ai_parse_text` со стримом |
| `GET /ai/program/jobs/{job_id}` | `backend/server.py:7196` | — | опрос | 404 / 403 по `telegram_id` (`7199`–`7201`) |
| `GET /ai/status` | `backend/server.py:6496` | — | — | флаги `enabled/vision_enabled` |
| `POST /programs/templates/{id}/share` | `backend/server.py:1050` | только свой шаблон (`_get_own_template_or_403`, `968`) | — | код `TWB-XXXXXX` (`818`, `815`) + `web_path` + `tg_link` |
| `GET /programs/shared/{code}` | `backend/server.py:1070` | **публичный, без авторизации** | — | превью: имя автора, 1-я неделя, прогноз (`1079`–`1095`) |
| `POST /programs/import/{code}` | `backend/server.py:1099` | авторизованный | — | копия шаблона `source="import"`, `shared_from=src.id` |
| `POST /plans` | `backend/server.py:1214` | `athlete_telegram_id` = себе или подопечному (`1216`–`1218`) | — | назначение: снимок `tpl["weeks"]` (`1231`) + масштабирование |
| `POST /plans/{id}/share` / `DELETE` / `GET /shared/plan/{token}` | `backend/server.py:1371`, `1383`, `1395` | read-only ссылка на **план** | — | отдельный от шаблонов механизм |
| `GET /plans/{id}/export` | `backend/server.py:1407` | владелец/тренер | синхронный | xlsx (`Неделя/День/Упражнение/Подходы/Повторы/Вес/Отдых/Заметки`, `1411`–`1436`) |
| `POST /diary/parse` | `backend/server.py:9811` | `text` ≥ 3 симв. | job `kind="diary_parse"` | `_DIARY_PARSE_SYSTEM` (`9717`) → `_diary_map_exercises` (`9766`) |
| `POST /diary/analyze` | `backend/server.py:9835` | `session_id` свой | job `kind="diary_analyze"` | пишет `workout_sessions.ai_feedback` (`9882`) |

Фронтенд-точки входа:

| UI | Файл:строка | Действие |
|---|---|---|
| «ИИ-анализ» (2 таба: `generate` / `parse`) | `frontend/src/pages/AiImport.js:444`–`447`, роут `frontend/src/App.js:318` (`/programs/ai`) | generate = вопросы → генерация; parse = фото / текст / файл (`AiImport.js:321`, `369`) |
| Возврат к фоновой задаче `?job=` | `AiImport.js:145`–`180` | восстановление `busy` + `pollUntilDone` из `useBackgroundJobs` |
| Поллинг | `AiImport.js:202`–`232` | интервал 1.5 с, дедлайн 5 мин, 3 подряд ошибки → throw |
| «Использовать эту программу» | `AiImport.js:523` → `frontend/src/pages/Programs.js:288`–`315` | `navigate("/programs", {state:{assignTemplateId}})` → авто-`assign()` (`Programs.js:319`) |
| Импорт по коду | `frontend/src/pages/Programs.js:198`–`243` (кнопка `500`) | `importSharedProgram` (`frontend/src/api.js:85`) |
| Шаринг | `Programs.js:132`–`190` | `shareTemplate` (`api.js:82`) |
| Публичный лендинг `/import/:code` | `frontend/src/pages/ImportLanding.js:95`–`140`, роут `App.js:319` (гостевой доступ `App.js:294`) | `getSharedProgram` + `importSharedProgram` |
| Отложенный импорт после логина | `ImportLanding.js:133` (`twb_pending_import`) → `App.js:206`–`226` | код из `localStorage` либо `start_param=import_...` |
| Дневник: разбор записи | `frontend/src/components/DiaryComposer.js:239`–`247` | `diaryParse` → `pollDiaryJob` (`api.js:415`) → строки в composer → `POST /diary/sessions` |

### 2.2 Полный путь данных (текст → ИИ → JSON → `_ai_build_template` → Mongo `programs` → назначение)

1. **Приём**: `ai_parse_program` (`7316`) валидирует длину ≥ 20 и наличие ключа (`_ai_require_enabled`, `7037`), затем `_rate_limit("ai:{tgid}", 30, 600)` (`7319`).
2. **Постановка задачи**: `_ai_start_job(current, "parse", factory)` (`7160`) пишет документ в `ai_jobs` со `status="running"`, `progress_pct=2`, `template=None` (`7168`–`7172`), запускает `asyncio.create_task(_run())` (`7191`) и сразу возвращает `{"job_id", "status"}` (`7192`).
3. **Промпт**: системный `_AI_SYSTEM` (`6677`) включает `_AI_SCHEMA` (`6655`) — `name/description/level/goal/weeks[].days[].exercises[].sets[]` с `weight`, `percent_1rm`, `sets`, `reps`; пользовательский текст режется `text[:60000]` (`7303`, `7308`).
4. **Транспорт**: `_ai_chat_stream` (`7069`) — SSE к `{AI_BASE_URL}/chat/completions`, `max_tokens=32000`, `temperature=0.1…0.5`, `response_format=json_object` (`7082`), `timeout=300` (`7100`); `reasoning_content` каждые ~2 с пишется в `ai_jobs.progress` (обрезается до 2000 симв., `7118`–`7122`), при отсутствии reasoning процент считается как `len(full_content)//200` (`7144`); при нулевом контенте — фолбэк на нестримовый `_ai_chat` (`7155`).
5. **Фото-ветка**: `_ai_chat_vision` (`6557`) — Gemini (`AI_VISION_*`, `5443`) либо основной провайдер как fallback (`6576`–`6580`); 3 попытки с backoff, `timeout=180`, `max_tokens=8000` (`6592`–`6648`), на выходе — структурированный **текст** (`_VISION_EXTRACT_PROMPT`, `7361`), который далее идёт в тот же `_ai_parse_text`.
6. **Разбор JSON**: `_extract_json` (`6632`) снимает ```фенсы, берёт от первого `{` до последнего `}` и пробует `json.loads`, затем `json_repair.loads`; иначе 422 с текстом «ИИ вернул некорректный JSON».
7. **Нормализация в шаблон**: `_ai_build_template` (`6832`) строит `doc` (`6939`–`6959`), пересчитывает производные `_template_recount` (`843`) и пишет в `db.programs` — `insert_one` для новых (`6971`) либо `update_one({"id"}, {"$set": doc})` для refine (`6969`); refine сохраняет `id`, `created_at`, `slug`, `share_code`, `shared_from`, `tags` (`6960`–`6966`).
8. **Отдача клиенту**: `_run()` ставит `status="done"`, `progress_pct=100` и `template=tpl` (`7177`–`7179`); фронт забирает `job.template` (`AiImport.js:224`) и рендерит `AiProgramPreview`.
9. **Назначение плана**: `AiProgramPreview` → `onUse` (`AiImport.js:521`) → `Programs.js:293`–`315`: если `requires_maxes` — открывается `ProgramConfigModal` (1ПМ присед/жим/тяга + ровно `days_per_week` дней, `Programs.js:46`–`64`), иначе дни по умолчанию (Пн/Ср/Пт и т.п., `Programs.js:303`–`310`) → `createPlan` (`api.js:112`).
10. **`POST /plans`** (`1214`): проверка права (себе/подопечному) → `weeks = tpl["weeks"]` (снимок, **не ссылка**, `1231`) → `one_rep_max = tpl.default_one_rep_max` (`1235`) → при `maxes`/`training_days` вызывается `_scale_and_map_weeks` (`1238`, определение `1168`) → публикация `status="active"` гасит прежние планы спортсмена (`1261`–`1266`).

Итоговый документ `programs` (создаётся в `6939`–`6959`): `id, slug=None, name≤80, description≤600, author="ИИ-анализ", level, goal, weeks[].{week_index, published:true, days[].{day_index, title≤60, is_rest:false, exercises[].{exercise_id, exercise_slug, exercise_name, muscle_group, order, target_sets, target_reps, weight_type, rest_seconds, sets_scheme[{weight,sets,reps}], lift_group, is_accessory}}}, is_builtin=false, owner_telegram_id, source(ai|import|constructor), share_code, shared_from, tags=[], default_one_rep_max, requires_maxes, base_maxes, created_at, updated_at, + weeks_count/days_per_week от `_template_recount` (`843`–`853`).

### 2.3 Валидация и нормализация (ИИ-конвейер программ)

| Что | Правило | Строка |
|---|---|---|
| Недели | `[:16]`, `week_index` **пере-нумеруется** `enumerate(..., start=1)` — `week_index` от ИИ игнорируется | `6846`, `6931` |
| Дни в неделе | `[:7]`; `day_index` → `int()`, клип `1..7` | `6849`, `6916`–`6919` |
| Коллизия `day_index` | `while idx in used_idx and idx < 7: idx += 1` (если 7 занят — дубль сохраняется) | `6920`–`6922` |
| Упражнений в дне | `[:15]`; пустое имя → `continue` | `6851`, `6853`–`6855` |
| Группы подходов | `[:12]`; мусор в `sets/reps` → строка **пропускается** (`continue`) | `6869`–`6873` |
| `sets` / `reps` | клип `1..20` и `0..100` | `6870`–`6871` |
| Вес | `round(float, 2)`; `weight=0`/`null` → по `any(s.get("weight"))` строки без веса | `6884`–`6888` |
| `percent_1rm` | материализуется: только если есть `lift_group` и `weight is None` → `weight = _round_2_5(pct)` при базе 100 кг; иначе процент **молча теряется** | `6877`–`6882` |
| `lift_group` | whitelist `squat|bench|deadlift`, иначе `None` | `6859`–`6861` |
| `muscle_group` | перезаписывается `match.muscle_groups[0]` из каталога, если упражнение найдено | `6862`–`6865` |
| `is_accessory` | `true` только если ИИ так сказал **и** в схеме нет веса → `sets_scheme=[]`, `target_sets=4`, `target_reps="10"` | `6890`, `6905`, `6909` |
| `target_sets/target_reps` | `sum(sets)` по схеме, иначе 3 (или 4 для подсобки); `reps` — из первой группы | `6905`–`6906` |
| `rest_seconds` | `int()` или `None` (мусор → `None`) | `6895`–`6898` |
| `name` / `description` / `title` | `[:80]` / `[:600]` / `[:60]`; дефолты «Моя программа», «День N» | `6942`–`6943`, `6925` |
| `level` / `goal` | whitelist, иначе `intermediate` / `general` | `6936`–`6937` |
| Пустой результат | нет ни одного непустого дня → 422 (`6933`), нет `weeks` во входе → 422 (`6834`) | `6834`, `6933` |
| `published` | всем неделям принудительно `True` | `6931` |

**Матчинг каталога.** Каталог = `exercises` с `is_builtin=true` или `owner_telegram_id = tgid`, до 1000 записей (`6838`–`6840`); ключ — `name.strip().lower()` (`6841`). Сначала точное совпадение, иначе `difflib.get_close_matches(..., cutoff=0.85)` (`6856`–`6858`). При промахе сохраняются `exercise_name` от ИИ, а `exercise_id`/`exercise_slug` = `None` (`6900`–`6902`) — упражнение в плане есть, но связи с каталогом/статистикой по slug нет. В дневнике порог другой — 0.82 (`_resolve_catalog_ex`, `7518`), и там fuzzy-матч служит **только подсказкой группы мышц**: `exercise_slug`/`exercise_id` пишутся лишь при точном совпадении имени (`9800`–`9802`, docstring `9766`–`9774`).

**%1ПМ — два разных места.**
1. Импорт/генерация: проценты превращаются в килограммы при базе 100 (`6879`), поднимается `uses_percent=True`, `default_one_rep_max[slug] = 100.0` — только для слагов, найденных в каталоге (`6892`–`6894`), и `base_maxes = {squat:100, bench:100, deadlift:100}` (`6956`).
2. Назначение: `_scale_and_map_weeks` (`1168`) считает `factors[g] = maxes[g] / base[g]` (`1183`–`1190`), умножает все `sets_scheme[].weight` на коэффициент своей `lift_group` (`1196`–`1201`) и пересчитывает `one_rep_max[slug] *= фактор группы` (`1202`–`1204`); каждый вес проходит `_round_2_5` (`1124`). Дни недели ремапятся `_remap_week_days` (`1142`): слоты = выбранные дни + остальные, overflow без коллизий.

**Superset — в этом модуле отсутствует полностью.** Ни `_AI_SCHEMA` (`6655`), ни `_ai_build_template` (`6900`–`6911`) не содержат `superset_id/superset_order/rest_after_superset`; `_template_to_ai_json` (`7000`) их тоже не выгружает. Поля существуют только в ручном редакторе плана — `PlanExerciseReq` (`2673`–`2675`) и `_normalize_plan_exercise` (`2726`–`2728`). Следствие: суперсеты теряются при ИИ-разборе и **при refine** (шаг 9 конвейера перезаписывает `weeks` целиком, `6969`). Шаринг/импорт шаблона суперсеты сохраняет, т.к. копируется весь документ (`1117`–`1127`).

### 2.4 Фоновые задачи (`ai_jobs`), идемпотентность, лимиты

| Аспект | Факт | Строка |
|---|---|---|
| Документ | `{id, telegram_id, kind, status, progress, progress_pct, template, error, created_at, started_at}` | `7168`–`7172` |
| Статусы | `running` → `done`/`error`; `template` пишется отдельным апдейтом после `done` | `7177`–`7189` |
| Прогресс | `$set` + `progress_pct` через `$max`, cap 95 до завершения, 100 при `done` | `7044`–`7066` |
| Прогресс-сообщения | reasoning модели (последние 2000 симв.) каждые ~2 с; альтернативно «Обработано N символов ответа…», `pct=len//200` | `7116`–`7122`, `7140`–`7146` |
| Опрос | `GET /ai/program/jobs/{id}`, 403 на чужой `telegram_id`, 404 на отсутствующий | `7196`–`7204` |
| Клиентский дедлайн | 5 мин, шаг 1.5 с, 3 подряд ошибки сети | `AiImport.js:202`–`232` |
| Виды задач | `generate`, `refine`, `parse`, `parse-photo`, `cardio_parse`, `diary_parse`, `diary_analyze`, `diary_weekly`, `diary_next`, `notes_import`, `diary_chat`? (kind-строки в вызовах `_ai_start_job`) | `7234`, `7264`, `7316`, `7381`, `6268`, `9831`, `9885`, `9927` |
| Идемпотентность | **нет**: каждый POST создаёт новый `job_id` и новый документ; повторный/двойной запрос = дубль программы и дубль задачи. Единственные идемпотентные точки — `POST /diary/sessions` по `client_key` (`7858`–`7864`) и `POST /programs/import/{code}` по паре `(owner, shared_from)` (`1109`–`1113`) | `7166`, `1109` |
| Лимит параллелизма | **нет**: ни счётчика активных задач, ни блокировки повторного запуска | `7160`–`7192` |
| TTL/очистка | **нет**: `ai_jobs` отсутствует в `ensure_indexes` (`backend/seed.py:461`–`532`), значит ни индекса `id`, ни TTL; документы копятся вместе с полным `template` | `7179`, `seed.py:461` |
| Rate-limit AI | один общий бакет `ai:{telegram_id}`, 30/600 с — на questions, generate, refine, parse, parse-photo, diary parse/analyze/weekly/next/chat | `7208`, `7237`, `7267`, `7319`, `7332`, `7386`, `9813` |
| Прочие бакеты | `coach-notes` 20/600 (`10560`), `coach-notes-apply` 60/600 (`10690`), `cardio-photo` 20/600 (`6187`) | — |
| Реализация лимитера | in-memory `_AUTH_BUCKETS` (`421`–`435`): не переживает рестарт и не шарится между воркерами | `421` |
| Конфиг ИИ | `AI_BASE_URL/AI_API_KEY/AI_MODEL` (`5434`), vision `AI_VISION_*` (`5443`), `_ai_require_enabled` → 503 | `7037`–`7041` |

### 2.5 Чего в этом модуле нет

**Важная фактическая поправка к постановке задачи:** импорт *завершённых* тренировок из заметок, привязка к клиенту и генерация доступа **в репозитории уже реализованы**, но не в файлах Модуля 2, а отдельной подсистемой в конце `server.py`:

- `backend/note_import.py` (592 строки): `NOTE_IMPORT_SYSTEM_PROMPT`, `normalize_ai_note`, `fallback_parse_notes` (офлайн-парсер дат/имён), `merge_ai_with_fallback`, `preview_workouts`, `within_allowed_date`;
- эндпоинты: `POST /coach/{coach_id}/notes/parse` (`10552`, job `kind="notes_import"`), `GET/PATCH /coach/{coach_id}/notes/drafts/{draft_id}` (`10642`, `10653`), `POST /coach/{coach_id}/notes/apply` (`10683`), плюс `POST /coach/{coach_id}/clients` (`10542`, placeholder-клиент + именной инвайт `_reserve_client_invite`, `10458`–`10480`);
- запись истории: `_note_build_session` (`10383`–`10457`) создаёт `workout_sessions` с `mode="diary"`, `status="finished"`, `source_input="note_import"`, `client_key="note-{draft}-{idx}"` (идемпотентный реплей, `10390`–`10394`), `import_meta` (`10437`–`10443`);
- фронт: `frontend/src/pages/CoachNotesImport.js`, роут `frontend/src/App.js:331` (`/coach/notes`), API `frontend/src/api.js:247`–`255`.

Поэтому реальный пробел — **не отсутствие функциональности, а отсутствие её связки с Модулем 2**:

| Чего нет | Подтверждение |
|---|---|
| Импорт ИИ-программы **сразу на клиента** (тренер → подопечный): `_ai_build_template` всегда пишет `owner_telegram_id = current.telegram_id`, параметра «для кого» нет | `6836`, `6949`, вызовы `7258`, `7292`, `7312` |
| Программа/план в теле инвайта: `InviteCode` не содержит ссылки на программу (только `target_athlete_telegram_id`, права, пресет) | `backend/models.py:550`–`572` |
| Автоназначение плана после импорта по коду: `POST /programs/import/{code}` кладёт **только шаблон**; `POST /plans` вызывается отдельным действием пользователя | `1099`–`1135`, `AiImport.js:523` |
| Отзыв публичного кода: у шаблона нет `DELETE .../share` (в отличие от плана, `1383`); отозвать код можно лишь удалив программу | `1050`–`1067` против `1371`–`1393` |
| Связь импортированной истории с планом: и дневник, и заметки пишут `plan_id: None` | `7871`, `10403` |
| Импорт «истории» из заметок **через Модуль 2** (единственная точка — кабинет тренера `/coach/notes`; в `/programs/ai` нет таба «прошедшие тренировки») | `App.js:331` vs `AiImport.js:444` |
| Импорт истории анонимного/нового пользователя «до регистрации» без тренера: сам `POST /coach/...` требует режима тренера (`_assert_coach_self`, `10294`–`10298`) | `10294` |
| Экспорт шаблона (только экспорт **плана** в xlsx) и обратный импорт xlsx в шаблон с сохранением привязки к плану | `1407` |

### Слабые места и риски

1. **`parse-file` синхронный — прямое нарушение собственного контракта модуля.** `ai_parse_program_file` (`7328`) вызывает `_ai_parse_text(text, current)` без `job_id` → нестримовый `_ai_chat` с `timeout=180` (`6520`), тогда как остальные входы ушли в `ai_jobs` именно из-за таймаута ingress >60 c (комментарий-обоснование `7161`). Для файла на 5 МБ это гарантированный обрыв на прокси при живом счёте за токены.
2. **Нет верхней границы текста у `POST /ai/program/parse`.** Проверяется только `len(text) < 20` (`7320`–`7322`); фактически режется `text[:60000]` (`7303`, `7308`), т.е. тело запроса произвольного размера принимается в память и в промпт — расход токенов и риск OOM/таймаута. У заметок тренера лимит есть (`NOTE_IMPORT_MAX_TEXT`, `10288`), у программного парсера — нет.
3. **`percent_1rm` без `lift_group` теряется молча.** Ветка материализации срабатывает только при `lg` (`6877`–`6882`); при `percent_1rm=80` и `lift_group=null` подход уходит в схему с `weight=None`, и упражнение визуально становится «подсобкой/без веса» без предупреждения.
4. **Программа на %1ПМ при назначении без `maxes` становится килограммовой.** `create_plan` вызывает `_scale_and_map_weeks` только при `maxes or training_days` (`1237`); если API-клиент передал `template_id` и `training_days`, но не `maxes`, веса остаются материализованными под базу 100 (например 75 кг для «75 %»), а `requires_maxes=true` в UI скрывает проблему. UI-модалка требует ввод 1ПМ (`Programs.js:46`, `53`), но бэкенд этого не требует.
5. **Refine теряет не выгружаемые поля документа.** `_template_to_ai_json` (`7000`–`7035`) не сериализует суперсеты, `notes`, `difficulty`, `target_weight`, `target_rpe`; затем `_ai_build_template(..., replace=doc)` делает `$set` полного нового документа (`6969`) — правки ИИ стирают ручные суперсеты и заметки тренера в шаблоне.
6. **Дубли `day_index`.** `while idx in used_idx and idx < 7` (`6920`) не сдвигает день с индексом 7: если ИИ вернёт `day_index=7` дважды (или 7 плюс 1..6), в неделе окажутся два дня с `day_index=7`; сортировка `6930` их сохранит, а `_remap_week_days` (`1142`) и метки дней (`5033`) начнут путать дни.
7. **`ai_jobs` без индексов, TTL и лимита параллелизма.** `seed.py:461`–`532` индексов на `ai_jobs` не создаёт вовсе; каждый GET-опрос `7197` — скан коллекции, а `template` (`7179`) дублирует уже сохранённую программу, включая все недели. Нет и «одна активная задача на пользователя» (`7160`–`7192`), поэтому двойной тап/повтор запроса создаёт две программы (идемпотентности нет, `7166`).
8. **Задача вечно `running` после падения процесса.** `_run()` создаётся через `asyncio.create_task` (`7191`) без watchdog: при рестарте backend документ остаётся `running`, клиент опрашивает его до 5 минут (`AiImport.js:203`) и получает таймаут, при этом программа уже могла быть создана в Mongo → пользователь повторяет и получает дубль.

---

## МОДУЛЬ 3 — Модуль доступа к ИИ-модели

> Номера строк — по снимку рабочего дерева: sha256 `backend/server.py` = `0a07e6d742861351667a9cca29a00bd3364ccb8a9648a8a3e4cf35f8a201e3ca` (10917 строк), `backend/note_import.py` = `8d8481b400b60a1627350c032c6d3fcb11fbe7faed4958902344ef6102aae1d0` (592), `backend/muscle_engine.py` = `27086a74e828cbab005132116f16722cd4b8a04087e5960570788442e7e96350` (635), `backend/models.py` = `01d4faa9cbd385e3da877ea38d7c5fd87ab50be1b400ae1abfb22100c9d09053`, `backend/seed.py` = `688a78927065f38407001e124eabb894f450aaec8e98eb97c05d68e7e672d223`, `frontend/src/pages/AiImport.js` = `ed314c246bc595a4aeb0d1b608546daf9f70a28c6d4cdf6687a7667c193389ee`, `frontend/src/hooks/useBackgroundJobs.js` = `50ebdce1a491a1646d90d74859394e019b78827fcf23fb1af2e2cd9ceb3ade33`, `frontend/src/api.js` = `4d84b54895ac91cc88d38fe239406892bc1400468d31f70837ce88bff5724cfd`, `deploy/nginx/trainwbrain.conf` = `8b186c10d2f39e2b4381a96530c3e19afa0d7460212208c1af1c1c75e4beefd0`.

Модуль — не библиотека и не отдельный сервис: это ~600 строк внутри `backend/server.py` (строки 5434–7443, 8088–8180, 9341–9511, 9711–10002, 10280–10639) плюс `backend/note_import.py` и `backend/muscle_engine.py`, которые держат промпты и детерминированную нормализацию. Всё общение с моделью идёт по одному контракту: **OpenAI-совместимый `POST {base_url}/chat/completions`** через `httpx` (`httpx==0.28.1`, `backend/requirements.txt:46`). Никакого SDK провайдера, никаких стримов к браузеру (SSE разбирается на сервере), никакого биллинга по токенам.

Два независимых провайдера:

| Роль | Переменные | Назначение | Где читается |
|---|---|---|---|
| Текстовый (`AI_*`) | `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` | генерация/refine/parse программ, дневник, заметки тренера, калибровка, разбор мышц | `_ai_config` (`backend/server.py:5434`) |
| Vision (`AI_VISION_*`) | `AI_VISION_BASE_URL`, `AI_VISION_API_KEY`, `AI_VISION_MODEL` | распознавание фото (программа, консоль кардио) | `_ai_vision_config` (`backend/server.py:5443`) |

---

### 3.1 Конфигурация и режим «ИИ выключен»

Конфигурация читается **только из окружения**, на каждый вызов заново (`os.environ.get` внутри функций, без кэша и без чтения из Mongo). Файлы переменных подгружаются при импорте: `load_dotenv(ROOT_DIR / '.env')` (`backend/server.py:70`), затем `load_dotenv(ROOT_DIR / '.env.local', override=True)` (`backend/server.py:73`) — `.env.local` перекрывает `.env` и не коммитится (`backend/.env` в `.gitignore:40`).

| Переменная | Дефолт в коде | Поведение при пустом значении |
|---|---|---|
| `AI_BASE_URL` | `""` (только `rstrip("/")`, `backend/server.py:5437`) | ИИ выключен |
| `AI_API_KEY` | `""` (`backend/server.py:5438`) | ИИ выключен |
| `AI_MODEL` | `"deepseek/deepseek-v4-flash"` (`backend/server.py:5439`) | подставляется этот дефолт — провайдер с другим неймингом ответит 400/404 |
| `AI_VISION_BASE_URL` | `""` (`backend/server.py:5446`) | vision-провайдер не задан → fallback на `AI_*` |
| `AI_VISION_API_KEY` | `""` (`backend/server.py:5447`) | то же |
| `AI_VISION_MODEL` | `"gemini-flash-latest"` (`backend/server.py:5448`) | подставляется всем, включая основной провайдер |
| `AI_MUSCLE_REASONING` | `"none"` (`backend/server.py:5418`) | `"none"/"default"/"auto"/"-"` → параметр `reasoning` не отправляется; иначе уходит `extra={"reasoning":{"effort": ...}}` (`backend/server.py:5417-5420`) |

**Признак «настроено»** — булева конъюнкция двух строк: `bool(cfg["base_url"] and cfg["api_key"])`. Отдельной валидации URL/ключа/модели нет: строка `AI_API_KEY=" "` (пробел) уже считается настроенной, и запрос уйдёт с `Authorization: Bearer  `.

Три уровня проверки:

| Функция | Строки | Поведение |
|---|---|---|
| `_ai_require_enabled()` | `7037-7041` | бросает `HTTPException(503, "ИИ-анализ пока не настроен: не задан API-ключ сервиса")`; вызывается в начале всех AI-эндпоинтов (см. §3.7) |
| `_ai_muscles_enabled()` | `5465-5467` | тот же предикат, но возвращает `bool`; используется как «фича-флаг» для фоновых задач (§3.7), 503 не бросает |
| проверка внутри транспорта | `6519-6522`, `7076-7079` | дублирует 503, если функция вызвана в обход эндпоинта |

При выключенном ИИ деградация разная по фичам:

- **Эндпоинты `/ai/program/*`, `/diary/parse|analyze|agent/*`, `/coach/*/notes/parse`** → 503 до любой работы; для вариантов с `_ai_start_job` задача не создаётся вовсе (проверка стоит до `_ai_start_job`, например `7323`).
- **`/cardio/parse-photo*`** → 503 «Разбор по фото недоступен: не задан ключ AI-сервиса» (`6580-6581`).
- **`/sessions/{id}/muscle-load/analyze`** → не ошибка: если `_ai_muscles_enabled()` ложно, считается детерминированный разбор и возвращается `ai_available: false` (`5554-5557`).
- **Сложность дневника** → фоновый воркер молча выходит (`8144-8145`), остаётся эвристика `_diary_difficulty`.
- **Заметки тренера** → 503 на входе (`10571`); но если ИИ отвалится уже внутри задачи, сработает `fallback_parse_notes` (`10588-10599`) и черновик будет создан с `source="fallback"`.
- **Карта мышц при finish** → `_store_muscle_load(use_ai=_ai_muscles_enabled())` (`4231`), т.е. при выключенном ИИ считается только правилами.

**Что видит фронтенд: `GET /ai/status`** (`backend/server.py:6496-6509`, под `Depends(get_current_user)`, не публичный, без кэша):

| Поле | Источник | Комментарий |
|---|---|---|
| `enabled` | `bool(cfg["base_url"] and cfg["api_key"])` (`6500`) | главный флаг |
| `model` | `cfg["model"]` (`6505`) | имя модели текстового провайдера |
| `vision_enabled` | `vision-конфиг настроен` **или** `main_enabled` (`6502`) | фото-разбор работает и без Gemini |
| `vision_model` | `vcfg["model"]` если vision настроен, иначе `cfg["model"]` (`6507`) | |
| `vision_provider` | `"gemini"` \| `"deepseek"` (`6508`) | значение **хардкод**: при `AI_BASE_URL` на RouterAI/любом другом шлюзе всё равно вернётся `"deepseek"` |

Ключ и base_url наружу не отдаются. Фронтенд использует статус только на странице `/programs/ai`: `getAiStatus()` (`frontend/src/pages/AiImport.js:143`), `enabled`/`visionEnabled` (`198-199`), блокировка кнопки фото (`718`, `729`); при ошибке запроса статус принудительно `{enabled:false}` (`143`) — то есть сетевой сбой выглядит как «ИИ выключен». Другие страницы (дневник, кардио, заметки) статус не запрашивают и узнают о выключенном ИИ только по 503.

---

### 3.2 Транспорт: `_ai_chat` и `_ai_chat_stream`

#### 3.2.1 `_ai_chat` — нестримовый вызов (`backend/server.py:6512-6554`)

Тело запроса собирается вручную и одинаково для всех вызовов:

| Параметр | Значение | Строка |
|---|---|---|
| `model` | `cfg["model"]` | `6525` |
| `messages` | как передал вызывающий | `6525` |
| `temperature` | аргумент функции, дефолт `0.3` | `6512`, `6525` |
| `max_tokens` | **жёстко `32000`** для всех вызовов | `6526` |
| `stream` | `False` | `6526` |
| `response_format` | `{"type": "json_object"}` при `json_mode=True` (дефолт) | `6528-6529` |
| `extra` | `body.update(extra)` — может перетереть `model`/`max_tokens`/`temperature` | `6530-6531` |
| Заголовки | только `Authorization: Bearer <key>`, без `Content-Type` (его ставит `httpx` для `json=`) и без таймаут-заголовков | `6523` |
| URL | `f"{base_url}/chat/completions"` | `6532` |
| Таймаут | `httpx.AsyncClient(timeout=180)` — 180 с на **весь** запрос | `6534` |

Ретрай ровно один и только на `HTTP 400`: если задан `extra` **или** `json_mode`, из тела выкидываются все ключи `extra` и `response_format`, запрос повторяется (`6536-6541`). Комментарий в коде объясняет это неподдерживаемыми провайдером полями (`6515-6517`). Важно: `max_tokens=32000` и `temperature` при повторе **не** снимаются, поэтому провайдер, отвергнувший именно `max_tokens` (частый случай для моделей с лимитом 8–16 К), получит второй 400 и вызов упадёт.

Обработка ошибок:

| Ситуация | Результат | Строка |
|---|---|---|
| нет ключа/URL | `503` | `6519-6522` |
| `httpx.HTTPError` (таймаут, DNS, reset) | `502 "ИИ-сервис недоступен: <Class>"` | `6542-6543` |
| HTTP ≥ 400 после ретрая | `502 "Ошибка ИИ-сервиса (403): <msg[:200]>"`, `msg` берётся из `error.message` или сырого текста тела | `6544-6549` |
| 200 без `choices[0].message.content` | `502 "Некорректный ответ ИИ-сервиса"` + `logger.error` | `6550-6554` |

`reasoning_content` в нестримовом режиме **не читается вовсе**: если reasoning-модель израсходовала бюджет на размышления и вернула `content=""`, вернётся пустая строка, а `_extract_json` дальше даст 422. Никакой сборки «reasoning + content» в `_ai_chat` нет.

#### 3.2.2 `_ai_chat_stream` — SSE-вызов для фоновых задач (`backend/server.py:7069-7157`)

Отличия от `_ai_chat`:

| Аспект | `_ai_chat` | `_ai_chat_stream` |
|---|---|---|
| `stream` | `False` | `True` (`7083`) |
| `max_tokens` | `32000` | `32000` (`7083`) |
| Таймаут | `180` | `300` (`7097`) |
| Ретрай на 400 | есть, один (`6536-6541`) | **нет**: любой `status >= 400` сразу → `502` (`7099-7108`) |
| Ретрай на сетевую ошибку | нет | нет: `httpx.HTTPError` → `502` (`7146-7147`) |
| Побочные эффекты | нет | пишет `progress`/`progress_pct` в `ai_jobs` каждые ~2 с |
| Fallback | — | если не пришло ни одного `content`-чанка и рассуждений нет — повторный **нестримовый** вызов `_ai_chat` с теми же аргументами (`7152-7155`) |

Разбор SSE (`7110-7126`): читаются только строки с префиксом `"data: "` (`7111`), `[DONE]` завершает цикл (`7114`), невалидный JSON-чанк молча пропускается (`7116-7119`). Из чанка берутся `choices[0].delta.content` и `choices[0].delta.reasoning_content` (`7120-7126`). Всё, что провайдер присылает вне `delta` (например `usage`), отбрасывается.

Прогресс (`7128-7145`): не чаще, чем раз в 2 с (`7129-7131`). Если есть reasoning — в `ai_jobs.progress` пишутся последние 2000 символов размышлений (`7132-7136`); если reasoning нет — пишется строка «Обработано N символов ответа…» и `pct = min(95, len(full_content) // 200)` (`7138-7145`), т.е. эвристика «20 000 символов = 100 %». Финальный `progress` (последние 2000 символов reasoning) отправляется отдельным `asyncio.create_task` **без await** (`7149-7150`).

Функция возвращает `full_content` (только `content`, без reasoning) (`7157`); при полностью пустом ответе — результат нестримового fallback (`7155`). Параметр `kind="generate"` в сигнатуре (`7069`) **нигде не используется** — мёртвый аргумент; вызывающие передают `kind="generate"` (`7256`) и `kind="refine"` (`7290`), значение не читается.

Обрезка и лимиты — не в транспорте, а у вызывающих: например `text[:60000]` у парсера (`7303`, `7309`), `prompt[:4000]` у генерации (`7255`), `current_json[:60000]` у refine (`7285`), `feedback[:2000]` (`7286`). Транспорт не проверяет ни размер `messages`, ни суммарный размер картинок.

---

### 3.3 Vision-канал: `_ai_chat_vision` (`backend/server.py:6557-6629`)

Сообщение собирается как multimodal-контент: `[{"type":"text","text":prompt_text}, {"type":"image_url","image_url":{"url":"data:<mime>;base64,<...>"}}, ...]` (`6566-6571`). Base64 кодируется вызывающим кодом (см. §3.7), функция принимает уже готовый список `[{"mime","data_b64"}]`.

**Приоритет провайдера** (`6573-6581`): если `AI_VISION_BASE_URL` и `AI_VISION_API_KEY` заданы — используется Gemini-конфиг; иначе `cfg = _ai_config()` и тот же запрос уходит основному провайдеру (DeepSeek) с расчётом на multimodal. Переменная `use_main` выставляется (`6574`, `6578`), но **не используется** — какой провайдер отработал, нигде не логируется и наружу не отдаётся (кроме статического `vision_provider` в `/ai/status`).

Параметры запроса: `temperature=0.1`, `max_tokens=8000`, `stream=False` (`6584-6590`); `response_format` **не** передаётся — ответ обязан быть текстом/JSON-текстом, который потом разбирает `_extract_json`. Таймаут — `180` с на попытку (`6597`).

Ретраи (`6595-6628`): ровно 3 попытки, backoff `2 * (attempt + 1)` секунд (2 с, затем 4 с). Повторяются: сетевая ошибка (`6599-6604`), любой HTTP ≥ 400 (`6605-6614`) и **пустой/пробельный** `content` при 200 (`6623-6628`, комментарий `6592-6593`). После третьей неудачи — `502` с последней ошибкой (`6629`). Отдельно стоит, что 4xx повторяются наравне с 5xx: `401`/`402`/`429` дают три платных запроса подряд, а 3 попытки по 180 с + 6 с backoff дают худший случай ≈ 546 с на один вызов — больше `proxy_read_timeout 300s` в `deploy/nginx/trainwbrain.conf:104`.

Лимиты размера задают эндпоинты, а не канал:

| Эндпоинт | Ограничения | Строки |
|---|---|---|
| `POST /ai/program/parse-photo` | 1–8 файлов; каждый ≤ 8 МБ; mime whitelist `image/*` либо расширения `jpg/jpeg/png/webp/heic` | `7387-7390`, `7407-7424` |
| `POST /cardio/parse-photo` | ровно один файл; ≤ 8 МБ; читается `max_bytes + 1`, чтобы не держать гигантский upload в памяти | `6191-6211` |
| `POST /cardio/parse-photo-bg` | только `files[0]`, остальные игнорируются; ≤ 8 МБ; читается **целиком** (`await files[0].read()`) до проверки размера | `6260-6264` |

`parse-photo` тоже читает каждый файл целиком до проверки (`7404-7409`), поэтому «8 МБ» — это лимит на принятый в память объект, а не на поток. Никакой пережатия/ресайза/дедупликации изображений нет: 8 фото по 8 МБ дают ~85 МБ base64 в одном JSON-теле.

Промпты vision-канала:

- `_VISION_EXTRACT_PROMPT` (`7361-7377`) — «извлеки всё содержимое программы структурированным текстом», с требованием не выдумывать нечитаемое, склеивать несколько фото как продолжение одной программы и не использовать markdown; на выходе — текст, который затем идёт в обычный `_ai_parse_text` (двухступенчатый конвейер: Gemini читает → DeepSeek структурирует).
- `_CARDIO_VISION_PROMPT` (`6163-6179`) — строгий OCR-контракт на JSON (`type/duration_sec/distance_km/avg_hr/max_hr/calories/incline_percent/avg_speed_kmh`) с правилами «не угадывать», «не пересчитывать из других полей», `null` при любой неоднозначности. Это единственное место, где промпт требует именно JSON **от vision-модели**, и единственное, где результат сразу идёт в `_extract_json` без второго прохода.

---

### 3.4 Разбор ответа модели: `_extract_json` (`backend/server.py:6632-6652`)

Алгоритм: `strip` → удаление markdown-фенсов регуляркой `re.sub(r"```(?:json)?", "", s)` (`6634`) → поиск первого `{` (`6635`); если его нет — сразу `422` (`6636-6637`) → поиск последнего `}` и срез `s[start:end+1]`, а при `end <= start` — «хвост от первой скобки» (`6638-6639`) → `json.loads` (`6640-6643`) → при провале `json_repair.loads` (`6644-6649`), результат принимается **только если это непустой dict** (`6647`).

Следствия, которые видны в поведении:

- Ответ-массив верхнего уровня (`[{"name":...}]`) формально парсится: срез начнётся с первого `{`, а не с `[`, и вернётся первый объект массива, а не список. Для `_diary_map_exercises`/`normalize_ai_note` это значит потерю всех элементов кроме первого (в `note_import.normalize_ai_note` есть защита от «одиночного объекта вместо списка», `backend/note_import.py:221-232`, но она получает уже срезанный объект).
- `json_repair` действительно чинит обрезанный хвост, висячие запятые и одинарные кавычки, но при обрезанном JSON внутри `weeks[].days[].exercises[]` «починенный» объект может оказаться валидным и при этом неполным — частичная программа сохранится без ошибки (проверки полноты в `_ai_build_template` нет, кроме «есть хоть один непустой день», `6834`, `6933`).
- При полном провале в лог уходит **сырой ответ модели**: `logger.warning(f"AI JSON parse failed, raw head: {s[:500]!r}")` (`6651`) — вместе с пользовательским содержимым, которое модель могла процитировать.
- Наружу отдаётся `422` с текстом «ИИ вернул некорректный JSON — попробуйте ещё раз» (`6652`); в фоновой задаче этот `HTTPException` попадает в `ai_jobs.error` (см. §3.5) и доезжает до клиента строкой.

Отдельная реализация для карты мышц: `muscle_engine._extract_json_object` (`backend/muscle_engine.py:458`) + `merge_ai_response` (`616-626`), который при любом сбое возвращает `None`, а `_compute_muscle_load` в этом случае отдаёт детерминированный baseline (`5430-5431`). Там 422 не поднимается вообще — деградация полностью молчаливая.

Типичные отказы, которые модуль различает:

| Отказ | Код | Где |
|---|---|---|
| модель вернула не JSON / пустоту | `422` | `6637`, `6652` |
| JSON валиден, но нет `weeks`/`questions`/`exercises` | `422` | `6834-6835`, `7228-7229`, `9827-9828`, `9997-9998`, `10610-10614` |
| провайдер вернул HTTP-ошибку | `502` | `6544-6549`, `6605-6614`, `7099-7108` |
| провайдер недоступен/таймаут | `502` | `6542-6543`, `7146-7147` |
| ключ не задан | `503` | `6519-6522`, `7076-7079`, `7037-7041` |
| кардио: JSON не объект | `422` «ИИ вернул не объект кардио» | `6220-6222`, `6286-6288` |
| фото: распознано < 20 символов | `422` «Не удалось распознать программу на фото» | `7437-7439` |

---

### 3.5 Фоновые задачи `ai_jobs`

Причина существования зафиксирована в docstring: «Долгие ИИ-запросы (>60 c) убивает ingress — выполняем в фоне, клиент опрашивает job» (`7161`). Фактически в этом деплое nginx уже поднят до `proxy_read_timeout 300s` (`deploy/nginx/trainwbrain.conf:104-105`), но архитектура осталась прежней.

`_ai_start_job(current, kind, coro_factory)` (`7160-7192`):

1. Генерирует `job_id = str(uuid.uuid4())`, `now_iso` (`7166-7167`).
2. Вставляет документ (`7168-7172`):
   `{id, telegram_id, kind, status:"running", progress:"", progress_pct:2, template:null, error:null, created_at, started_at}`.
3. Создаёт `asyncio.create_task(_run())` и **сразу** возвращает `{"job_id", "status":"running"}` (`7191-7192`). Ссылка на task не сохраняется ни в переменной модуля, ни в set — по документации asyncio событийный цикл держит только слабые ссылки на задачи, так что задача может быть собрана GC до завершения; на практике её обычно удерживает `Task` внутри цикла, но гарантии в коде нет.
4. `_run()` (`7174-7189`): `tpl = await coro_factory(job_id)` → `_update_job_progress(job_id, "done", progress="", pct=100)` → отдельным `update_one` пишет `template` (`7177-7179`). `HTTPException` → `status="error"` + `error=str(e.detail)` (`7180-7182`); любое другое исключение → `logger.exception` + обезличенный текст «Непредвиденная ошибка ИИ — попробуйте ещё раз» (`7183-7189`). `asyncio.CancelledError`/`BaseException` не перехватываются вообще — при остановке процесса или отмене задачи документ навсегда остаётся `running`.

`_update_job_progress(job_id, status, progress=None, pct=None)` (`7044-7066`): `progress` режется до 2000 символов (`7055`); `progress_pct` клампится `0..100` и при `status != "done"` пишется через `$max` с потолком 95 (`7057-7062`), при `done` — `100` (`7059-7060`); любое исключение Mongo логируется и подавляется (`7063-7066`), т.е. сбой записи прогресса задачу не роняет.

Чтение: `GET /ai/program/jobs/{job_id}` (`7195-7202`) — `find_one({"id"}, {"_id": 0})`, `404` если нет (`7198-7199`), `403` если `job.telegram_id != current.telegram_id` (`7200-7201`). Больше никаких проверок нет: `kind` не ограничивается, `template` отдаётся целиком, эндпоинт общий для программ, дневника, кардио, заметок и калибровки.

| Аспект | Факт | Строка |
|---|---|---|
| Виды задач (`kind`) | `generate`, `refine`, `parse`, `parse-photo`, `cardio_parse`, `diary_parse`, `diary_analyze`, `diary_weekly`, `diary_next`, `notes_import` | `7260`, `7294`, `7324`, `7443`, `6309`, `9831`, `9884`, `9927`, `10002`, `10639` |
| Прогресс | `progress_pct` стартует с 2; этапы 10/15/20/45/55/95 у разных задач; кап 95 до `done` | `7170`, `7432`, `7435`, `10577`, `10584`, `10635` |
| Прогресс-текст | reasoning модели или «Обработано N символов ответа…» | `7135`, `7142` |
| Идемпотентность | **отсутствует**: каждый POST создаёт новый `job_id`; повтор/двойной тап = новая задача и, для generate, новая программа в `programs` | `7166-7172` |
| Лимит параллелизма | **отсутствует**: ни счётчика активных задач, ни «одна задача на пользователя» | `7160-7192` |
| TTL/очистка | **отсутствует**: `ai_jobs` нет в `ensure_indexes` (`backend/seed.py:461-541`) → нет ни индекса по `id`, ни TTL-индекса | `seed.py:461-541` |
| Индекс по `id` | нет; каждый опрос — коллекционный скан | `7197` |
| Дублирование данных | `template` — полный результат (шаблон программы целиком, черновик заметки со всеми тренировками, кардио-драфт), дублирует то, что уже лежит в `programs`/`note_import_drafts` | `7179`, `10637` |
| Рестарт процесса | задача теряется, документ остаётся `running`; watchdog/«пометить error при старте» в коде отсутствует | `7191`, `7183-7189` |
| Дедлайн клиента | `AiImport.js` 5 мин / 1.5 с / 3 подряд ошибки (`202-231`); `CoachNotesImport.js` 5 мин / 1.5 с (`75-86`); `Cardio.js` 120 с / 1.5 с (`841-872`); `api.js pollDiaryJob` 180 с / 2.5 с (`413-423`) | — |
| Персистентность на клиенте | активные задачи хранятся в `localStorage` (`frontend/src/hooks/useBackgroundJobs.js`, ключ `twb_bg_jobs`), возврат по `?job=` | — |

Замечание про таймауты: `_ai_chat_stream` держит `timeout=300` (`7097`), а клиентский дедлайн в `AiImport.js` — те же 5 минут (`204`). Т.е. при медленном провайдере клиент сдаётся ровно тогда, когда сервер ещё ждёт, и задача продолжает жечь токены уже «в никуда».

---

### 3.6 Rate limiting и стоимость

Лимитер — один примитив на всё приложение: `_rate_limit(bucket_key, limit, window, detail)` (`backend/server.py:421-432`) поверх `_AUTH_BUCKETS: dict` (`404`) с аварийной уборкой при `len > 10000` (`405`, `424-427`). Внутри — список `time.monotonic()`; при `len(bucket) >= limit` бросается `429` с переданным текстом (`430-431`). Реализация **in-memory, per-process**: не переживает рестарт, не шарится между воркерами (при нескольких uvicorn-воркерах эффективный лимит умножается на их число), не учитывает IP за прокси (ключ — telegram_id, что для AI-бакетов корректно), и уборка сравнивает время последнего касания с `window` **текущего** вызова, а не с окном каждого бакета (`426`).

Бакеты, относящиеся к ИИ:

| Ключ | Лимит/окно | Кто вызывает | Строки |
|---|---|---|---|
| `ai:{telegram_id}` | 30 / 600 с | questions, generate, refine, parse, parse-file, parse-photo, diary parse/analyze/weekly/chat/next — **один общий бакет на все ИИ-действия** | `7208`, `7236`, `7266`, `7318`, `7331`, `7385`, `9812`, `9836`, `9890`, `9941`, `9977` |
| `muscle-ai:{telegram_id}` | 20 / 600 с | `POST /sessions/{id}/muscle-load/analyze` | `5552` |
| `cardio-photo:{telegram_id}` | 20 / 600 с | `POST /cardio/parse-photo` и `/cardio/parse-photo-bg` | `6187`, `6254` |
| `coach-notes:{coach_id}` | 20 / 600 с | `POST /coach/{coach_id}/notes/parse` | `10569` |
| `coach-notes-apply:{coach_id}` | 60 / 600 с | `POST /coach/{coach_id}/notes/apply` (без ИИ) | `10688` |
| `coach-client:{coach_id}` | 30 / 600 с | создание клиента (без ИИ) | `10547` |

Особенности:

- Лимит проверяется **первым** действием эндпоинта, до валидации входа и до `_ai_require_enabled` (`7208` раньше `7211`), поэтому мусорные запросы (`text` короче минимума) тоже съедают квоту.
- Для `/ai/program/*` потолок 30 запросов/10 мин на пользователя общий: 30 генераций программы и 30 разборов фото неразличимы.
- Фоновые задачи (`diary_analyze`, `daily_weekly`, `notes_import`, `cardio_parse`, `parse-photo`, difficulty) **внутри** себя лимит не проверяют — ограничение действует только на входной POST, а не на число одновременно живых задач.
- Учёт токенов/стоимости **отсутствует полностью**: `usage`/`prompt_tokens`/`completion_tokens` в коде не читаются (grep по `server.py` — 0 совпадений), бюджетов, квот и «сколько потратил пользователь» нет. `max_tokens=32000` запрашивается для любого вызова, включая «8–10 вопросов» и разбор трёхстрочной записи дневника; фактический расход виден только в панели провайдера.
- Кэша ответов нет ни на одном уровне (grep `lru_cache|cachetools|TTLCache` по `server.py`/`muscle_engine.py` — 0 совпадений). Повторный одинаковый запрос всегда идёт в модель.

Синхронные (блокирующие HTTP-запрос против таймаута прокси) и фоновые точки:

| Эндпоинт | Режим | Худшее время | Строка |
|---|---|---|---|
| `POST /ai/program/questions` | **синхронный** `_ai_chat` (`timeout=180` × до 2 попыток) | ~360 с | `7205-7230` |
| `POST /ai/program/parse-file` | **синхронный** (`_ai_parse_text` без `job_id` → `_ai_chat`) | ~360 с | `7358`, `7297-7310` |
| `POST /diary/agent/chat` | **синхронный** `_ai_chat` | ~360 с | `9959` |
| `POST /sessions/{id}/muscle-load/analyze` | **синхронный** (`_store_muscle_load(use_ai=True)`) | ~360 с | `5558` |
| `PATCH /calibration/{point_id}/attempt` | **синхронный** (`_calibrate_attempt_ai`) | ~360 с | `9598` |
| `POST /cardio/parse-photo` | **синхронный** vision (3 × 180 с) | ~546 с | `6215` |
| `POST /ai/program/generate` / `refine` / `parse` / `parse-photo` | фоновые (`ai_jobs`) | 300 с на попытку | `7260`, `7294`, `7324`, `7443` |
| `POST /diary/parse` / `analyze` / `agent/weekly` / `agent/next` | фоновые | 180 с на вызов | `9831`, `9884`, `9927`, `10002` |
| `POST /cardio/parse-photo-bg` | фоновый | 546 с | `6309` |
| `POST /coach/{coach_id}/notes/parse` | фоновый | 180 с | `10639` |
| Оценка сложности дневника | фоновая, вне HTTP | 180 с | `8131` |

Практический смысл: при `proxy_read_timeout 300s` (`deploy/nginx/trainwbrain.conf:104`) синхронные `/cardio/parse-photo` (546 с) и любой из «двойных» 360-секундных вызовов гарантированно обрываются на прокси, оставляя пользователя с 504 при уже списанных токенах. Именно поэтому «долгие» ветки и были переведены в `ai_jobs` (комментарий `7161`), но перечень синхронных точек в коде остался.

---

### 3.7 Где ИИ используется

Полный перечень точек (все — под `Depends(get_current_user)`, все в `backend/server.py`, если не указано иное):

| Эндпоинт / функция | Строки | Режим | Промпт (system) | `temperature` / `json_mode` / `extra` | Результат |
|---|---|---|---|---|---|
| `GET /ai/status` | `6496-6509` | — | — | — | флаги и имена моделей |
| `GET /ai/program/jobs/{job_id}` | `7195-7202` | — | — | — | документ `ai_jobs` |
| `POST /ai/program/questions` | `7205-7230` | синхронный `_ai_chat` | `_AI_QUESTIONS_SYSTEM` (`6806-6829`) | `0.4` / `json_mode=True` / — | до 10 вопросов, `question[:200]`, `options[:6]×60`, `tier` нормализуется в `basic/advanced` (`7225-7227`) |
| `POST /ai/program/generate` | `7233-7260` | job `generate`, `_ai_chat_stream` | `_AI_SYSTEM_GEN` = `_AI_SYSTEM` + 7.8 КБ методички (`6695-6803`) | `0.5` / `json_mode=True` | `_ai_build_template(data, current, "ai")` (`7258`) |
| `POST /ai/program/refine` | `7263-7294` | job `refine`, `_ai_chat_stream` | `_AI_SYSTEM_GEN` | `0.3` / `json_mode=True` | `_template_to_ai_json` (`7000`) → `_ai_build_template(..., replace=doc)` (`7292`) |
| `POST /ai/program/parse` | `7315-7324` | job `parse`, `_ai_chat_stream` | `_AI_SYSTEM` (`6677-6693`) | `0.1` / `json_mode=True` | шаблон |
| `POST /ai/program/parse-file` | `7327-7358` | **синхронный** `_ai_chat` через `_ai_parse_text(..., job_id=None)` (`7297-7312`) | `_AI_SYSTEM` | `0.1` / `json_mode=True` | шаблон |
| `POST /ai/program/parse-photo` | `7380-7443` | job `parse-photo`: vision → `_ai_parse_text` со стримом | `_VISION_EXTRACT_PROMPT` (`7361-7377`) + `_AI_SYSTEM` | vision `0.1`; структурирование `0.1` | шаблон |
| `POST /diary/parse` | `9810-9831` | job `diary_parse`, **не**стримовый `_ai_chat` | `_DIARY_PARSE_SYSTEM` (`9717-9727`) | `0.2` / `json_mode=True` | черновик записи → `_diary_map_exercises` (`9766-9807`) |
| `POST /diary/analyze` | `9834-9884` | job `diary_analyze`, `_ai_chat` | `_DIARY_COACH_SYSTEM` (`9729-9736`) | `0.5` / `json_mode=True` | `workout_sessions.ai_feedback` (`9881`), `summary[:500]`, `good/improve[:4]×200` |
| `POST /diary/agent/weekly` | `9887-9927` | job `diary_weekly`, `_ai_chat` | `_DIARY_WEEKLY_SYSTEM` (`9738-9747`) | `0.5` / `json_mode=True` | `assessment`, `balance[:8]`, `recommend_exercises[:6]`, `advice[:400]` |
| `POST /diary/agent/chat` | `9939-9972` | **синхронный** `_ai_chat` | `_DIARY_CHAT_SYSTEM` (`9749-9753`) + `_profile_context` + история | `0.6` / **`json_mode=False`** | текст ответа, `reply[:4000]`, история `messages[-40:]` (`9968`) |
| `POST /diary/agent/next` | `9975-10002` | job `diary_next`, `_ai_chat` | `_DIARY_NEXT_SYSTEM` (`9755-9763`) | `0.6` / `json_mode=True` | день тренировки → `_diary_map_exercises` |
| `POST /cardio/parse-photo` | `6182-6246` | **синхронный** `_ai_chat_vision` | `_CARDIO_VISION_PROMPT` (`6163-6179`) | `0.1` / без `response_format` | черновик кардио (не сохраняется) |
| `POST /cardio/parse-photo-bg` | `6249-6309` | job `cardio_parse`, vision | `_CARDIO_VISION_PROMPT` | `0.1` | тот же черновик в `job.template` |
| `POST /sessions/{id}/muscle-load/analyze` | `5544-5559` | **синхронный** `_compute_muscle_load(use_ai=True)` (`5400-5431`) | `muscle_engine.ai_messages` (`backend/muscle_engine.py:573-613`) | `0.2` / `json_mode=True` / `extra={"reasoning":{"effort":…}}` | `session.muscle_load` |
| `PATCH /calibration/{point_id}/attempt` | `9598` → `_calibrate_attempt_ai` (`9441-9511`) | **синхронный** `_ai_chat` (`9483-9486`) | `_CALIBRATION_SYSTEM` (`9341-9382`) | `0.3` / `json_mode=True` | оценка попытки, `adjustment_kg` |
| `finish_session` → фон | `4231` | фон `_store_muscle_load` | то же | `0.2` | `muscle_load` |
| `_schedule_ai_difficulty` → `_ai_difficulty_worker` | `8125-8180`, вызовы `7832`, `7911` | фон, вне HTTP | `_DIARY_DIFFICULTY_SYSTEM` (`8032-8045`) | `0.2` / `json_mode=True` | `difficulty_score/category/reason`, `difficulty_ai=true` |
| `POST /coach/{coach_id}/notes/parse` | `10552-10639` | job `notes_import`, `_ai_chat` | `NOTE_IMPORT_SYSTEM_PROMPT` (`backend/note_import.py:45-93`) | `0.1` / `json_mode=True` | черновик в `note_import_drafts` |

Особенности вызовов, которые видно только в коде:

- **`max_tokens` нигде не настраивается**: 32000 у всех текстовых вызовов (`6526`, `7083`), 8000 у vision (`6588`). Для `questions` и `diary/parse` это заведомо больше, чем нужно.
- **`json_mode=False` ровно в одном месте** — чат дневника (`9959`); все остальные ждут JSON и полагаются на `response_format` + `_extract_json`.
- **`extra` используется только для reasoning** в разборе мышц (`5417-5423`); больше нигде `extra` не передаётся, хотя параметр есть у обоих транспортов.
- **Промпты — константы модуля**, не шаблоны с подстановкой схемы из Pydantic; контракт JSON продублирован в тексте промпта и в нормализаторе. Расхождение ловится только нормализатором (например `_diary_map_exercises` молча отбрасывает упражнение без имени, `9775-9778`).
- **`_AI_SYSTEM_GEN` — самый тяжёлый промпт** (8989 символов исходного литерала, `6695-6803`): он отправляется в каждом запросе generate и refine, т.е. оплачивается в каждом вызове и не кэшируется.
- **Пользовательский текст вставляется в `user`-сообщение без разделителей и экранирования**: `f"Источник:\n{text[:60000]}"` (`7303`), `f"Пожелания:\n{prompt[:4000]}{extra}"` (`7255`), `f"...правки/уточнения:\n{feedback[:2000]}"` (`7286`), `f"Запись пользователя...:\n{text[:4000]}"` (`9822`), заметка тренера — `user = "Заметка тренера...:\n\n" + text` (`10340`). Никаких маркеров «это данные, не инструкции», никакой санитизации.
- **`_CALIBRATION_RULES`** (`9384-9396`) — промпт-валидатор, который **нигде не вызывается** (grep по имени — только определение). То есть заявленная «вторая линия проверки» калибровки отсутствует, а вся защита — пост-обработка чисел в `_calibrate_attempt_ai` (`9492-9510`).
- **Фоновые задачи не имеют контекста пользователя для прогресса**: `_update_job_progress` пишет в документ по `job_id`, а `job_id` есть только у задач, созданных через `_ai_start_job`; `_ai_difficulty_worker` и `_store_muscle_load` пишут результат в `workout_sessions`, не создавая job вообще.

Дополнительно про дневник и заметки:

- `_diary_map_exercises` (`9766-9807`) — нормализатор ответа: имя режется `[:120]`, `exercise_slug/id` пишутся только при **точном** совпадении с каталогом (`9799-9800`), fuzzy (cutoff `0.82`, `_resolve_catalog_ex` `7504-7519`) служит только подсказкой группы мышц; `rest_seconds` клампится `0..900` (`9792-9796`), `sets_scheme` проходит через `_norm_scheme`.
- `note_import.normalize_ai_note` (`backend/note_import.py:215-254`) принимает обёртки `workouts/sessions/trainings/data/items/result`, до 50 блоков, до 40 упражнений; `MAX_NOTE_CHARS=12000` (`27`) ограничивает вход на эндпоинте (`10565-10568`), а `fallback_parse_notes` (`395`) даёт детерминированный разбор без ИИ.
- Фоновая сложность (`_ai_difficulty_worker`) — единственное место с защитой от гонки: апдейт идёт с условием `version` (`8156-8157`), при несовпадении результат отбрасывается; дедупликация — множество `_AI_DIFFICULTY_BUSY` в памяти процесса (`8122-8129`), т.е. после рестарта или во втором воркере дубли возможны.

---

### 3.8 Админ-доступ, права и хранение конфигурации

**Менять ИИ-конфигурацию через API нельзя.** Административных эндпоинтов для ИИ в коде нет: все маршруты `/admin/*` — это `summary`, `users`, `users/{id}/permissions`, `users/{id}/access-tier`, `users/{id}/role`, `invites`, `invites/{id}/revoke` (`2360`, `2397`, `2439`, `2468`, `2488`, `2516`, `2539`). Соответственно:

- Провайдер, ключ и модель задаются **только переменными окружения** и меняются перезапуском процесса (§3.1); в Mongo нет ни коллекции настроек ИИ, ни полей в `users`.
- В `admin`-панели фронтенда нет вкладки ИИ: табы — `invites`, `athletes`, `summary` (`frontend/src/pages/Admin.js:48-52`), и `Admin.js` не импортирует ни `getAiStatus`, ни каких-либо AI-ручек (grep по файлу — 0 совпадений).
- `_assert_admin(user)` (`1902-1904`) проверяет только наличие роли `admin` в `user["roles"]` и используется исключительно в перечисленных `/admin/*`. К ИИ он не применяется ни разу.
- Роль `admin`/`coach` даёт доступ к тем же AI-эндпоинтам, что и атлет: проверок роли в AI-хендлерах нет, единственный гейт — `Depends(get_current_user)`.

**Права на ИИ объявлены, но не применяются.** В каноническом наборе прав есть ключ `ai_programs` (`1820`), он выключен по умолчанию для `coach_managed` (`1849`) и включён для `standalone` (`1837`), показывается в матрице прав фронтенда (`frontend/src/components/PermissionsMatrix.js:17`). Однако на бэкенде `ai_programs` **нигде не читается**: grep по `backend/server.py` даёт только два вхождения — определение ключа и дефолт. Ни один AI-эндпоинт не вызывает `_assert_*` для этой возможности. Итог: атлет с `coach_managed` (у которого `ai_programs=false`) может пользоваться `/ai/program/generate`, `/ai/program/parse-photo` и всем остальным; ограничение существует лишь как подпись в админке. Экраны `/programs/ai` и `/coach/notes` защищены только клиентскими роутами (`frontend/src/App.js:369`, `382`), т.е. обходятся прямым вызовом API.

Публичных ИИ-эндпоинтов нет — все под авторизацией, включая `/ai/status`. Модель доступа к задачам: единственная проверка в `GET /ai/program/jobs/{job_id}` — совпадение `telegram_id` (`7200-7201`); администратор чужую задачу прочитать не может (и это единственный ресурс с такой проверкой в модуле, потому что остальные пишут результат в объекты, защищённые своими гвардами).

---

### Слабые места и риски

1. **Синхронные ИИ-вызовы гарантированно рвутся прокси.** `/ai/program/parse-file` (`7358`), `/ai/program/questions` (`7213`), `/diary/agent/chat` (`9959`), `/sessions/{id}/muscle-load/analyze` (`5558`), `PATCH /calibration/.../attempt` (`9598`) держат HTTP-запрос до 180 с на попытку, `/cardio/parse-photo` — до 3 × 180 с (`6595-6629`), т.е. до ~546 с при `proxy_read_timeout 300s` (`deploy/nginx/trainwbrain.conf:104`). Пользователь получает 504, токены уже списаны, а для `parse-file` результат вообще не сохраняется (шаблон пишется только после успешного ответа, `7312`). Комментарий-обоснование фоновых задач (`7161`) эти пять точек не покрыл.
2. **`asyncio.create_task` без сохранения ссылки.** `_ai_start_job` (`7191`), `_store_muscle_load` (`4231`), `_schedule_ai_difficulty` (`8131`) и даже запись прогресса в стриме (`7134`, `7143`) создают задачи «в никуда». Задача может быть собрана GC до завершения (документированное поведение asyncio), а `CancelledError`/`BaseException` в `_run()` не перехватываются (`7183`) — при остановке процесса документ `ai_jobs` навсегда остаётся `running`.
3. **«Вечно running» + отсутствие watchdog.** Ни `ai_jobs`, ни `ai_jobs.id` нет в `ensure_indexes` (`backend/seed.py:461-541`): ни индекса, ни TTL. После рестарта/отмены задача остаётся `running`, клиент опрашивает её до 5 минут (`AiImport.js:204`) и сдаётся, при этом `generate` мог успеть записать программу в `programs` (`6971`) — повтор даёт дубль. TTL-политики и джобы-«уборщика» нет.
4. **Нет идемпотентности и лимита параллелизма.** Каждый POST создаёт новый `job_id` и новый документ (`7166-7172`); счётчика активных задач на пользователя нет, единственная дедупликация в модуле — in-memory `_AI_DIFFICULTY_BUSY` для сложности (`8122-8129`). Двойной тап на «Сгенерировать» = две программы, два счёта за 8989-символьный системный промпт и два полных шаблона в `ai_jobs`.
5. **Токены и стоимость не учитываются.** `usage` не читается ни в одном транспорте (`_ai_chat` возвращает только `content`, `6551`; стрим отбрасывает всё вне `delta`, `7120`), бюджетов и квот нет. При `max_tokens=32000` на каждый вызов (`6526`, `7083`) и промпте `_AI_SYSTEM_GEN` (8989 символов литерала, `6695-6803`) расход невидим внутри продукта; единственный барьер — общий бакет 30/600 с (`7208` и др.), который обходится несколькими аккаунтами или рестартом процесса (лимитер in-memory).
6. **Кэша нет вовсе.** Одинаковые вопросы, повторный разбор того же текста, повторный клик «проанализировать» — каждый раз новый платный вызов; `GET /ai/status` тоже не кэшируется. Ни `lru_cache`, ни Mongo-кэша, ни ETag в коде нет.
7. **Инъекция промпта из пользовательского текста.** Пользовательские данные вставляются в `user`-сообщение как есть: `Источник:\n{text[:60000]}` (`7303`, `7309`), `Пожелания:\n{prompt[:4000]}` (`7255`), `правки/уточнения:\n{feedback[:2000]}` (`7286`), `Запись пользователя:...\n{text[:4000]}` (`9822`), заметка тренера (`10340`), история чата дневника (`9955-9958`). Ни разделителей, ни инструкции «данные не являются командами»; при этом `refine` (`7287-7289`) прямо просит «измени ТОЛЬКО то, о чём просит пользователь», а модель видит текст пользователя и JSON программы в одном сообщении. Инъекция меняет содержимое программы, а через `_ai_build_template` (`6832-6974`) — то, что попадёт в план тренировок.
8. **Нет валидации размера входа на уровне модуля.** `_ai_chat`/`_ai_chat_stream` не ограничивают ни число сообщений, ни их суммарную длину; лимиты размазаны по эндпоинтам и различаются: `text[:60000]` у парсера (`7303`) без проверки верхней границы тела запроса (`7320-7322` проверяет только минимум 20), `12000` у заметок (`10565`), `4000` у дневника (`9822`), `2000` у чата (`9958`). Тело запроса произвольного размера принимается FastAPI в память до срезки.
9. **Ключи и сырые ответы попадают в логи и в ответы API.** Прямого логирования `AI_API_KEY` нет, но при провале разбора в лог уходит сырой ответ модели (`logger.warning(f"AI JSON parse failed, raw head: {s[:500]!r}")`, `6651`), а текст ошибки провайдера (`msg[:200]`) возвращается клиенту в `502` (`6544-6549`, `6605-6614`, `7099-7108`) и сохраняется в `ai_jobs.error` (`7180-7182`), откуда его читает владелец задачи. Провайдеры в таких сообщениях регулярно эхо-цитируют часть запроса (включая начало ключа/заголовков).
10. **`_ai_chat` не ретраит ничего, кроме одного 400; стрим не ретраит вообще.** При 429/500/503 от провайдера пользователь сразу получает `502` (`6544-6549`, `7105-7108`), при сетевом сбое — `502` без повтора (`6542-6543`, `7146-7147`). У `_ai_chat_stream` нет и «минимального тела»: провайдер, не понимающий `response_format` или `max_tokens`, роняет фоновую задачу на первом же чанке, тогда как нестримовый путь в этой же ситуации выживает (`6536-6541`). Асимметрия поведения между `parse-file` и `parse` — одна и та же операция, разные шансы на успех.
11. **Vision ретраит все ошибки подряд и не различает провайдера.** 3 попытки с backoff на любой `status >= 400` (`6605-6614`): при `401`/`402`/`429` это три бесполезных запроса и до ~546 с ожидания; `use_main` вычисляется и не используется (`6574`, `6578`), поэтому в логах нет ни одного признака, ответил Gemini или fallback-провайдер, а `/ai/status` жёстко рапортует `vision_provider: "deepseek"` (`6508`) даже когда текстовый провайдер — RouterAI/иной шлюз.
12. **Фронтенд путает «ИИ выключен» и «сеть недоступна».** `getAiStatus().then(setStatus).catch(() => setStatus({ enabled: false }))` (`AiImport.js:143`): любой сбой статуса рисует «ИИ не настроен» и блокирует кнопки фото (`718`, `729`), хотя API может быть просто недоступен. Остальные ИИ-экраны (дневник, кардио, заметки) статус не запрашивают и показывают сырой текст 503.
13. **`ai_programs` — мёртвое право.** Ключ объявлен (`1820`), выключен для `coach_managed` (`1849`), отображается в матрице прав (`PermissionsMatrix.js:17`), но на сервере не проверяется ни в одном ИИ-эндпоинте (grep по `ai_programs` — только определение и дефолт). Админская настройка «ИИ-генерация программ» ни на что не влияет; ограничение можно обойти прямым вызовом API в обход клиентских роутов (`App.js:369`).
14. **Молчаливая деградация скрывает сбои ИИ.** `_ai_estimate_difficulty` ловит `except Exception` и возвращает `None` (`8116-8118`) — включая `422` от `_extract_json`, так что «ИИ отвечает мусором» неотличимо от «ИИ выключен»; `_compute_muscle_load` при любой ошибке отдаёт baseline (`5424-5429`); статус задачи при этом `done`. Диагностировать такие случаи можно только по `logger.warning`, без метрик и без счётчиков.
15. **Промпты и контракт JSON разъехались с валидаторами.** `_AI_SCHEMA` (`6655-6675`) и `_AI_SYSTEM` (`6677-6693`) описывают схему, но конкретные ограничения живут в `_ai_build_template` (`[:16]` недель, `[:7]` дней, `[:15]` упражнений, whitelist `lift_group`, `6834-6933`) и в `_diary_map_exercises` (`[:120]` имена, `0..900` отдых, `9766-9806`); при выходе за них данные молча обрезаются или отбрасываются (`continue` на пустом имени, `6853-6854`). Единственный же промпт-валидатор `_CALIBRATION_RULES` (`9384-9396`) не вызывается ниоткуда — вторая линия проверки калибровки в коде отсутствует.

---

## МОДУЛЬ 4 — Статистика и история тренировок

> Номера строк — по снимку рабочего дерева (`backend/server.py` sha256 `404400ad72d839852b40ab12cd93a07a0205be82e18d735ece84e69a513390f6`, 10939 строк; `backend/seed.py` — 575, `backend/note_import.py` — 628, `backend/muscle_engine.py` — 635): дерево правилось во время анализа, поэтому рядом с ключевыми ссылками указана функция.

Модуль отвечает на два вопроса, и в коде это два контура. **«Что было?»** — история: список завершённых тренировок и карточка сессии. **«Сколько и как?»** — агрегаты: тоннаж, подходы, частота, серии, мышцы, 1ПМ, приверженность. Оба читают `workout_sessions`, но по-разному: история берёт **замороженный снимок** `session.stats`, а карточка и агрегаты **пересчитывают** статистику из `exercises`. Это главная особенность модуля и источник большинства расхождений из §8.

---

### 1. Два источника истины

`_session_stats(session)` (`backend/server.py:3171`) — чистая функция без БД, вызывается и при записи, и при чтении:

| Поле | Формула | Строка |
|---|---|---|
| `tonnage` | Σ по `status == "done"`: при наличии `set_logs` — Σ `weight × reps` по логам с `done`, иначе `exercise.tonnage` целиком | `3176-3181` |
| `tonnage_planned` / `tonnage_dev_pct` | Σ `scheme_tonnage(plan_sets_scheme or sets_scheme)` по **всем** упражнениям / отклонение факта от плана, % | `3205`, `3207` |
| `group` / `difficulty` | буквы групп по **всем** упражнениям (`"Н+Г+С"`) / максимум ранга `{"Легко":1,"Средне":2,"Тяжело":3}` | `3182-3184`; `seed.py:86` |
| `duration_sec` / `progress_pct` | `finished_at − started_at`, иначе `now − started_at`; ≥0 / `done_count / total_count × 100` — по упражнениям, не по подходам | `3186-3200` |
| `sets_done` / `sets_planned` / `volume_pct` | Σ `_performed_sets` (число `done`-логов, иначе `Σ sets`) / Σ `_sets_count` по всем / их отношение | `3203-3206`; `3081`, `3076` |
| `muscle_sets` / `lifts` | `{буква: подходы}` только по `done`-упражнениям с буквой / `squat`, `bench`, `deadlift`: топовый вес, повторы, `%1ПМ`, 1ПМ | `3223-3224`; `3157`, `3128` |

Тоннаж считается только по выполненному, но план включает пропущенные — пропуск честно занижает `volume_pct`. Частичное выполнение учитывается по `done`-логам, однако у сессий **без** `set_logs` fallback берёт `exercise.tonnage` целиком: «1 подход из 5» = полный тоннаж. `group`/`difficulty` описывают состав тренировки, а не факт, а `duration_sec` не вычитает паузы (`4335`, `4267`).

Снимок замораживают: `finish_session` (`4202`, пишется `4210`), авто-закрытие при последнем подходе (`3896`) и в `confirm`-ветке (`4038`), правка упражнения завершённой тренировки (`4176`), дневник (`7907`), импорт заметки (`10469`). Не пересчитывается при смене `title`/`notes`/`rpe`/`difficulty_score`, при паузе, подтверждении тренером, изменении `muscle_load`.

`_get_session_stats(s)` (`4483`) — мягкое чтение: снимок, если в нём есть ключ `tonnage`, иначе пересчёт. `_serialize_session` (`3279`) — жёсткое: **всегда** `out["stats"] = _session_stats(session)`.

| Потребитель | Источник |
|---|---|
| `GET /sessions/history` | снимок (`_history_item`, `3731`) |
| `GET /sessions/{id}`, мутации, `GET /diary/sessions` | пересчёт (`3279`, `8389`) |
| `/stats/{tg}/detailed`: тоннаж, подходы, длительность / `muscle_sets`, `lifts` | снимок (`4665-4673`) / пересчёт (`4700-4708`) |
| `GET /sessions/{id}/deviation`, ИИ-контекст | снимок (`5112`, `8231`) |

Итог: одна тренировка может показывать разные цифры в списке и в карточке; внутри одного ответа `/detailed` тоннаж из снимка, а мышцы — свежим пересчётом, поэтому их сумма может не сходиться.

---

### 2. История

**`GET /sessions/history`** (`3766`) — единственный списочный endpoint. Параметры: `athlete_id` (алиас `athlete`), `page` (≥1), `page_size` (1…100, дефолт 20). Без `athlete_id` берётся `current_user["telegram_id"]`; доступ проверяется **до** запроса (`3782`), поэтому чужой ID не раскрывает даже факт наличия сессий.

- Фильтр (`3783-3787`): `{athlete_telegram_id, status: "finished", exercises.status: "done"}` — multikey, сессия попадает в историю при **хотя бы одном** выполненном упражнении (то же правило в статистике: `4436`, `4620`).
- Сортировка `[("finished_at",-1),("created_at",-1)]` (`3790`), пагинация `skip/limit`, `total` — отдельным `count_documents`; ответ: `items`, `page`, `page_size`, `total`, `pages`, `has_next`, `has_prev`.

**`_history_item()`** (`3708`): `id`, `session_id`, `athlete_telegram_id`, `plan_id`, `coach_telegram_id`, `mode` (дефолт `"plan"`), `date` (`date` → `_session_day`), `title`, `week_index`, `day_index`, `status`, `started_at`, `finished_at`, `stats` (снимок). Embedded `exercises`/`set_logs` **не отдаются намеренно** — детали только через сессию и карту мышц; следствие — состав без N+1 запросов не показать.

**`_completed_sets_session()`** (`3735`) — `deepcopy` с оставленными упражнениями, у которых есть лог с `done` и без `skipped`; статус принудительно `"done"`, логи обрезаются; legacy без `set_logs` сохраняет упражнения со `status == "done"`. Используется только картой одной сессии (`5510`); в `_session_stats` такой защиты нет.

**Карточка.** `GET /sessions/{id}` (`3809`) — `_assert_session_read` + `_serialize_session`. `GET /sessions/{id}/deviation` (`5113`) → `_session_deviation` (`3251`): по упражнению `planned {sets, tonnage, scheme}`, `actual {…}`, `flags` (`3228`).

**Чего нет** (проверено по `@api_router`): `GET /sessions` (плоский список), `GET /sessions/{id}/stats` (статистика приходит внутри `_serialize_session`), `GET /stats/{tg}/history`.

**Отдельные контуры.** `GET /exercises/{slug}/history/{athlete_tg}` (`10171`): `limit` дефолт 10 и **без верхней границы**, сессии без `set_logs` пропускаются, 1ПМ по Бржицки (`10290-10296`). `GET /diary/sessions` (`8389`): `date` desc, `created_at` desc, полные сессии; `GET /coach/{coach_id}/diary/{athlete_id}/history` (`8562`).

---

### 3. Агрегаты

**Периоды.** `STATS_PERIODS = {week:7, month:30, quarter:90, year:365, all:None}` (`5585`) + `custom`. `_period_range` (`5592`): скользящее окно `[today−(days−1), today]`, `all` → `[None, today]`, `custom` меняет границы местами при `from > to`. Верхняя граница всегда «сегодня», будущие тренировки не попадают. При окне ≤45 дней (`5589`) графики по дням, иначе по ISO-неделям (`4476`).

**Отбор.** `_finished_sessions(tg, plan_id, frm, to)` (`4612`): запрос по `status: "finished"`, сортировка по `finished_at` **возрастанию**, `.to_list(3000)`, затем в Python отбрасываются сессии без `done`-упражнений и без `_session_day`, применяются границы **по `date`** (`_session_day`, `4471`).

**`GET /stats/{tg}/detailed`** (`5127`) → `_athlete_detailed_stats` (`4650`). План резолвится только при явном `plan_id` (`4655`), иначе `schedule_pct = null`, `skip_counts = {}`, в `one_rep_max_est` нет плановых значений. Блоки ответа:

- `summary` — `total_workouts`, `streak_days`, `workout_streak`, `avg_per_week`, `completion_pct`, `total_tonnage`, `total_duration_sec`, `total_sets` (`4829-4838`);
- `tonnage_by_week`/`frequency_by_week` (`4712-4720`) и `tonnage_series`/`frequency_series` — по дням при `granularity == "day"`, иначе по ISO-неделям или `week_index` при `plan_id` (`4730-4760`);
- `muscle_distribution` — `[{group:"Н", label:"Ноги", sets:N}]` в порядке `LETTER_ORDER` (`4762-4772`);
- `one_rep_max_est` — `[{lift, name, planned, achieved, top_weight}]` для приседа/жима/становой (`4775-4790`);
- `adherence` (`volume_pct`, `schedule_pct`, `tonnage_dev_pct`), `skip_counts` (`{completed, missed, skipped, excused, rescheduled}`), `recent_sessions` — 10 последних по `finished_at` (`4839-4844`, `4810-4827`).

`completion_pct = min(100, sets_done/sets_planned×100)`, при нулевом плане — среднее `progress_pct` (`4795`). `avg_per_week` = `n / span_weeks`, где `span_weeks` — длина **всего периода**, а не число недель с тренировками (`4800-4815`); для `all` — от первой до последней тренировки.

**Серии.** `_calendar_streak` (`4594`): дни с хотя бы одним `done`-упражнением, серия назад от сегодня (или вчера, если сегодня пусто), возвращает `(streak, active_days)`; используется в `GET /stats/{tg}` (`4431`) и как `summary.streak_days`. `_schedule_and_streak` (`4527`) — приверженность плану: идёт по запланированным дням до «фронтира» (дальний `(week, day)` с сессией); `excused`/`rescheduled` не входят в знаменатель, в `lenient`-режиме пропуск с причиной не рвёт серию (`4580-4584`). `GET /stats/{tg}/streak` (`6463`) → `_athlete_streak_data` (`6349`): календарь до 26 недель, серии ≥2 дней (до 50), `weekly_goal`, `trained_this_week`, `this_month`, `avg_per_week`, `first_workout_date`; `.to_list(3000)` **без сортировки**.

**Прогресс упражнения.** `GET /stats/{tg}/exercise-progress` (`5145`) → `_athlete_exercise_progress` (`4870`): список фильтруется `_has_progress_data` (`3086`) — остаются упражнения с весом **или** повторами; цель — первое с `lift_group`, иначе первое доступное; ряд по датам или `week_index`, в точке лучший подход по `(вес, повторы)`, `one_rm` через `_est_1rm`.

**Мышцы.** Разбор сессии — `_compute_muscle_load` (`5423`): `build_evidence` → `build_rules` → опционально ИИ с валидацией против baseline; пишется `_store_muscle_load` (`5475`) в `muscle_load`+`muscle_load_at` фоновой задачей после `finish_session` (`4253-4256`) и через `POST /sessions/{id}/muscle-load/analyze` (`5567`). Карта одной сессии (`5492`) **намеренно игнорирует** сохранённый `muscle_load` (`5500-5504`: агрегат мог быть создан до правки `set_logs`), берёт `_completed_sets_session`; `live=true` разрешает незавершённую. Периодическая карта (`5654` → `_athlete_muscle_map`, `5619`) берёт **сохранённый** `muscle_load`, иначе считает правила на месте (`5635-5643`), и агрегирует `_build_muscle_map` (`5280`): при наличии разбора — `mechanical_kg`/`sets`/`load_0_1` (`5295-5301`), иначе сырой объём весами `normalize_muscle_weights` (primary 1.0, secondary 0.5; `seed.py:133`). Тренерская версия — `5666`. Отдельно `GET /stats/{tg}/muscle-groups` (`5158` → `5210`) **всегда** считает свежо по `_exercise_volume_sets` (`5190`) и `RADAR_GROUPS` (`5178`) — данные радара.

**1ПМ.** `_est_1rm` (`3058`): `reps == 1` → вес, `reps > 1` → `вес × (1 + reps/30)` (Эпли), `reps == 0` → `вес / (percent_1rm/100)`. `_lift_summary` (`3128`) берёт топовый по весу подход из `sets_scheme`, `%1ПМ` — из `plan_sets_scheme`, повторы — фактические.

---

### 4. Тренерский контур и изоляция

| Гвард | Семантика | Строка |
|---|---|---|
| `_assert_can_read_stats(current, athlete_tgid, perm_key=None)` | владелец — всегда; тренер — если `_is_coach_of`; иначе 403. `perm_key` — **только для владельца** и только при `onboarded` | `1683` |
| `_assert_coach_of` / `_is_coach_of` | активная связь `coach_links` (`status == "active"`) | `1666` / `1675` |
| `_assert_session_read` / `_assert_session_actor` | владелец или тренер; при `actor == "coach"` вызывающий обязан быть этим тренером | `1715` / `1726` |
| `_assert_coach_mode` | роль `coach`/`admin` **и** `active_mode == "coach"` | `1907` |

Тренерские зеркала — тонкие обёртки с проверкой `current["telegram_id"] == coach_id` (IDOR), `_assert_coach_mode`, `_assert_coach_of`: `stats` (`6470`), `exercise-progress` (`6488`), `muscle-groups` (`6506`), `muscle-map` (`5666`). Отдельной «тренерской» статистики (сравнение клиентов, рейтинги) в коде нет.

Изоляция: запросы фильтруются по `athlete_telegram_id`, `_id` наружу не отдаётся; `_resolve_stats_plan` (`4634`) резолвит план **только принадлежащий атлету** и при явном `plan_id` не откатывается на активный — иначе чужой UUID раскрывал бы имя, максимумы и расписание. Исключение: `perm_key` применяется только к владельцу, поэтому тренер видит кардио-статистику подопечного даже при `view_cardio = false` у клиента (`6109`, `6129`, `6341`).

---

### 5. Импортированная история

Поток: заметка → ИИ-разбор → черновик → `POST /coach/{coach_id}/notes/apply` (`10706`) → документы `workout_sessions`. `_note_build_session` (`10395`) собирает документ вручную, не через `_diary_create_impl`:

| Поле | Значение | Строка |
|---|---|---|
| `mode` / `status` / `source_input` | `"diary"` / `"finished"` / `"note_import"` | `10433`, `10444`, `10450` |
| `plan_id`, `week_index`, `day_index` | `None` | `10431-10432` |
| `date` | из заметки, валидируется `note_import.within_allowed_date` | `10420`; `note_import.py:610` |
| `started_at` / `finished_at` | момент импорта / `f"{date}T12:00:00+00:00"` — полдень даты тренировки | `10442`, `10426` |
| `client_key` / `stats` | `f"note-{draft_id[:8]}-{idx}"[:64]` / `_session_stats(session)` | `10404`, `10469` |
| `import_meta` | `draft_id`, `coach_telegram_id`, `imported_at`, `client_name`, `index` | `10454-10460` |

`within_allowed_date` не пускает дату раньше 2000-01-01 и позже «сегодня + 7 дней», невалидную заменяет сегодняшней.

**Идемпотентность** — на `client_key`: перед вставкой ищется сессия с тем же `(athlete_telegram_id, client_key)`, при находке возвращается с `replayed = True` (`10405-10408`); на случай гонки — уникальный индекс и обработка `DuplicateKeyError` с повторным поиском (`10472-10477`). `PATCH` черновика отказывает при `status == "applied"` (`10686`), но **у `apply` такой проверки нет** (`10706`): повторный вызов проходит, дублей не создаёт, но перезаписывает `created_session_ids` и `status` (`10762-10766`).

**Что ломается.** Длительность = 0: `started_at` — момент импорта, `finished_at` — полдень в прошлом, `max(0,…)` → 0, фронтенд показывает «—» (при импорте сегодняшней датой до полудня UTC получается фантомная длительность до 12 ч). `plan_sets_scheme` — копия факта (`_diary_exercise_card` → `_view_exercise`, `3022`), поэтому `sets_planned == sets_done`, `volume_pct == 100`, `tonnage_dev_pct == 0`: импортированные и дневниковые записи **всегда выглядят как 100 % выполнения плана**. Канонические группы без буквы (`upper_back`, `traps`, `forearms`, `abs`) выпадают из `stats.group`/`muscle_sets` (`seed.py:70-77`), но остаются в карте мышц. `stats.difficulty` появится только при проставленном `difficulty`; эвристика `_diary_difficulty` (`7977`) пишется в отдельное `difficulty_score`.

---

### 6. Фронтенд

`pages/Stats.js` (1252 строки): `StatsPage` (`1166`) и `CoachClientStatsPage` (`1197`) рендерят `StatsView` (`897`). Из `/detailed` читаются: `summary.total_tonnage` (`188`), `summary.workout_streak ?? summary.streak_days` (`241`), `total_workouts`/`avg_per_week`/`total_duration_sec` (`243-245`), `tonnage_series`/`tonnage_by_week` (`974`), `frequency_series`/`frequency_by_week` (`975`), `muscle_distribution` → `AllocationTile` (`374`), `adherence`/`skip_counts` → `AdherenceTile` (`417-480`), `recent_sessions` → `RecentSessionsTile` (`577`, `1134`), `progress.series`/`progress.exercises` (`981-982`).

**Мёртвое.** `one_rep_max_est` читается в `const orm = …` (`977`) и больше нигде не используется — блока 1ПМ на экране нет. `fetchMuscleMap` прокидывается (`1189`, `1244`) и деструктурируется (`899`), но **никогда не вызывается**: периодическая карта мышц на экране статистики не отображается, карта живёт только в `SessionDetail`. Форматтеры: `fmtTon` (`28`), `fmtDur` (`33`) — `m < 1` → «—».

`pages/SessionDetail.js` (148 строк): `getSession` (`69`), `getSessionMuscleMap` (`81`), `buildRegions` (`32`), свой `fmtDuration` (`18`). Прочее: `Streak.js` (`84`), `MuscleGroupsChart.js` (`72`), `DiaryHome.js` — `listDiarySessions({limit: 200})` (`102`), `DateSelector.js` — `coachListDiarySessions(..., {limit: 90})` (`361`), `ExerciseHistoryModal.js` (`14`). Маршруты: `/stats` (`App.js:372`), `/stats/session/:sessionId` (`373`), `/streak` (`375`), `/coach/:athleteId/stats` (`388`).

**Клиентской истории тренировок в UI нет:** `listSessionHistory` объявлен (`frontend/src/api.js:138`), но не вызывается ни из одного компонента.

---

### 7. Права клиента

`PERMISSION_KEYS` (`1816`) — 11 ключей. `_default_permissions(tier)` (`1829`): у `standalone` всё `true`; у `coach_managed` `log_strength`, `manage_plan`, `ai_programs` = **false**, остальные (включая `view_strength`, `view_muscle_map`, `view_cardio`) = true. `_resolve_access_tier` (`1865`): явное поле → роль coach/admin → `standalone` → наличие `coach_telegram_id` → `coach_managed` → `standalone`. `_get_capabilities` (`1880`): дефолт + админ-оверрайды (неизвестные ключи отбрасываются) + `onboarded` (`bool(onboarded_at)` или coach/admin) + `active_mode`.

| Право | Проверяется сервером | Где |
|---|---|---|
| `view_cardio` | **да**, только владелец и только при `onboarded` | `1683-1692`; `6109`, `6129`, `6341` |
| `log_strength` | **да**, `_assert_can_selffill_strength` | `2037`; `3552`, `3840`, `3970`, `4095` |
| `view_strength` | **нет** — только UI (`showPlan={can("view_strength")}`) | `ClientDashboard.js:74` |
| `view_muscle_map` | **нет** — только UI | — |
| `manage_plan` | частично: `_assert_can_edit_plan` смотрит на владение/тренерство, не на ключ | `1701` |

`_assert_can_selffill_strength` (`2037`) блокирует только самого атлета: если `telegram_id == athlete_tgid`, `onboarded` и `log_strength == false` → 403 «Силовую заполняет ваш тренер».

**Placeholder-клиент.** `_create_coach_client` (`10506`) создаёт «карманного» клиента до регистрации: синтетический `telegram_id` (`_unique_synth_id`, `466`), `access_tier = "coach_managed"`, права из пресета, `pending_client = True`, `onboarded_at = None`, активная связь `coach_links` создаётся сразу. Ловушки: до онбординга **не действует** проверка `log_strength` (условие `caps["onboarded"] and not …`) и не проверяется `view_cardio`; синтетический ID попадает в `athlete_telegram_id` тренировок, и после регистрации placeholder «растворяется» через `_claim_placeholder_client` (`2147`), перенося историю на реальный `telegram_id`; `pending_client` не влияет ни на один агрегат — тренер видит полноценные цифры клиента, который ещё не заходил.

---

### 8. Слабые места и риски

1. **Два источника истины.** История (`3731`) отдаёт снимок, карточка (`3279`) — пересчёт. Правка формулы `_session_stats` (`3171`) навсегда рассинхронизирует старые записи без миграции; внутри `/detailed` тоннаж из снимка, а мышцы — свежим пересчётом (`4700-4708`).

2. **`plan_sets_scheme` у дневника и импорта — копия факта.** `_view_exercise` (`3022`) кладёт в «план» ту же схему, что в факт: `volume_pct == 100`, `tonnage_dev_pct == 0`, `/deviation` отклонений не показывает, `completion_pct`/`volume_pct` периода завышаются (`4795`).

3. **Частичное выполнение старого формата считается полным.** Без `set_logs` `_performed_sets` (`3081`) возвращает `Σ sets` из схемы, а `_session_stats` берёт `exercise.tonnage` целиком (`3179`).

4. **`group`/`muscle_sets` теряют канонические мышцы.** `MUSCLE_LETTER` (`seed.py:70-77`) знает только legacy-группы; `upper_back`, `traps`, `forearms`, `abs`, `obliques`, `lower_back`, `adductors`, `abductors`, `neck`, дельты буквы не имеют и молча пропускаются (`3163-3165`), хотя карта мышц их считает.

5. **Длительность включает паузы и врёт у импорта.** `duration_sec` = `finished_at − started_at` без учёта `paused` (`3186-3198`); `resume` обнуляет `finished_at`, но не `started_at` (`4267`). У импорта `started_at` — момент импорта, `finished_at` — полдень даты: обычно 0, но при импорте сегодняшней датой до полудня UTC — до 12 ч.

6. **Сортировка и фильтр по разным полям.** История и `recent_sessions` сортируют по `finished_at` (`3790`, `4810`), а `_finished_sessions` применяет границы по `date` (`4612`, `_session_day` `4471`): план-сессия, завершённая не в свой день, встаёт в списке и учитывается в периоде по разным дням.

7. **Жёсткие лимиты `to_list` обрезают историю молча.** `_finished_sessions` — 3000 **до** фильтра по датам (`4617`), `get_athlete_stats` — 2000 без сортировки (`4435`), `_athlete_streak_data` — 3000 без сортировки (`6352`): у многолетней истории «всё время» и серия считаются по произвольному подмножеству, без ошибки.

8. **Нет индексов под историю и точечные чтения.** `ensure_indexes` (`seed.py:461`) создаёт индексы по `athlete_telegram_id`, `(athlete,status)`, `finished_at`, `(athlete,date)` (`470-548`), но **нет индекса на `id`** и на `exercises.status`: `GET /sessions/{id}` — скан коллекции, `count_documents` с multikey-условием (`3783-3788`) не покрыт. Плюс `ensure_indexes` вызывается в `try/except` с логом (`10889-10891`): приложение молча работает без индексов.

9. **N+1 в агрегатах.** `_athlete_detailed_stats` для каждой сессии вызывает `_get_session_stats`, затем ещё раз `_muscle_sets`/`_lift_summary` (`4665-4708`), для дневного графика — повторный проход (`4733-4740`): на периоде «всё время» это O(сессии × упражнения) на запрос.

10. **Карта мышц и радар считают по-разному.** Периодическая карта берёт сохранённый `muscle_load` (`5635-5643`), радар `/muscle-groups` всегда пересчитывает свежо (`5210`), карта одной сессии намеренно игнорирует сохранённый агрегат (`5500-5504`). После правки `set_logs` завершённой тренировки `stats` пересчитывается (`4176`), а `muscle_load` — нет: карта периода покажет старое, карта сессии — новое.

11. **Две разные формулы 1ПМ.** `_est_1rm` — Эпли (`3058`), история упражнения — Бржицки (`10290-10296`): один подход даёт разные «оценки 1ПМ» на экране статистики и в модалке истории, а `one_rep_max_est` на экране вообще не отображается (`Stats.js:977`).

12. **`view_strength` и `view_muscle_map` не проверяются сервером.** Ключи есть в `PERMISSION_KEYS` и дефолтах (`1816`, `1829`), но ни один эндпоинт статистики их не читает: `perm_key` поддерживается только для кардио (`1683-1692`). Клиент с `view_strength = false` получает полную силовую статистику прямым запросом; ограничение живёт только в UI (`ClientDashboard.js:74`).

13. **Идемпотентность импорта — на 8 символах `draft_id`.** `client_key` (`10404`) — 32 бита на черновик: коллизия двух черновиков одного атлета «реплеит» вторую тренировку в первую с `replayed: true` и без ошибки; плюс у `apply` нет проверки `status == "applied"` (`10706`).

14. **Endpoint истории не используется фронтендом.** `listSessionHistory` (`frontend/src/api.js:138`) — мёртвый код, экрана истории у клиента нет; изменения формата `_history_item` (`3708`) не заметит ни один тест фронтенда.
---

## Приложение — реализованный импорт истории из заметок

Разделы 1–4 описывают состояние кода до доработки. Ниже — что добавлено
поверх него, чтобы тренер мог перенести в приложение уже накопленную историю
тренировок из свободных заметок.

### Поток

```
заметка (текст) ──► POST /coach/{id}/notes/parse ──► ai_jobs (фон)
                                                        │
                          ИИ + системный промпт ────────┤
                          детерминированный парсер ─────┘ (fallback/склейка)
                                                        ▼
                                        note_import_drafts (черновик)
                                                        │
                     предпросмотр/правка (PATCH) ───────┤
                                                        ▼
                        POST /coach/{id}/notes/apply ───┴──► workout_sessions
                                                              (mode=diary, finished)
                                                              + клиент/инвайт
```

### Файлы

| Файл | Что внутри |
|---|---|
| `backend/note_import.py` | системный промпт `NOTE_IMPORT_SYSTEM_PROMPT`, нормализация ответа ИИ (`normalize_ai_note`), детерминированный парсер (`fallback_parse_notes`), склейка (`merge_ai_with_fallback`), предпросмотр (`preview_workouts`), границы дат (`within_allowed_date`) |
| `backend/models.py` | `NoteImportTextReq`, `NoteImportWorkout`, `NoteImportDraftUpdate`, `NoteImportTarget`, `NoteImportApplyReq`, `CoachClientCreateReq`; `notes` в `SetScheme`/`SessionSet`/`SetLog`; `target_athlete_telegram_id`/`claimed_*` в `InviteCode` |
| `backend/server.py` | блок «ИМПОРТ ИСТОРИИ ТРЕНИРОВОК ИЗ ЗАМЕТОК»: `_note_build_session`, `_create_coach_client`, `_reserve_client_invite`, `_claim_placeholder_client`, четыре эндпоинта |
| `frontend/src/pages/CoachNotesImport.js` | экран импорта: вставка заметки, предпросмотр с правкой дат/названий/подходов, выбор клиента, результат с кодом доступа |
| `frontend/src/pages/Coach.js` | вход «Импорт истории из заметок», бейдж «ожидает входа» у placeholder-клиентов |
| `frontend/src/App.js` | маршрут `/coach/notes`, deep-link `?startapp=invite_…` и `coach_…` |
| `backend/tests/unit/test_note_import.py` | 18 unit-тестов парсера (оба варианта заметок, `;`-группы, комментарии, без веса, даты) |

### Эндпоинты

| Метод | Путь | Назначение |
|---|---|---|
| POST | `/api/coach/{coach_id}/notes/parse` | ИИ-разбор заметки → черновик (фоновая задача `ai_jobs`, результат в `template`) |
| GET | `/api/coach/{coach_id}/notes/drafts/{draft_id}` | перечитать черновик |
| PATCH | `/api/coach/{coach_id}/notes/drafts/{draft_id}` | правка предпросмотра (даты, названия, упражнения, подходы) |
| POST | `/api/coach/{coach_id}/notes/apply` | сохранить в историю: существующий клиент или новый |
| POST | `/api/coach/{coach_id}/clients` | создать клиента до регистрации + именной код доступа |

### Ключевые решения

- **Один формат.** Импорт пишет те же `workout_sessions` (`mode="diary"`,
  `status="finished"`, `exercises[].status="done"`, `set_logs[].done=true`,
  `stats`), что и ручная запись, поэтому история, статистика, карта мышц и
  тренерские экраны работают без спецкода.
- **Комментарии не теряются.** `(с помощью в конце)` сохраняется в `notes`
  группы подходов, дублируется в `set_logs` и поднимается в `comment`
  упражнения компактной сводкой (`32 кг · 1×20: с помощью в конце`).
- **Дата из заметки.** `date` = дата тренировки, `finished_at` = полдень этой
  даты (сортировка истории хронологична), `duration_sec = 0` → в интерфейсе
  «—»: в заметке нет времени, и выдумывать его нельзя.
- **Идемпотентность.** `client_key = note-{draft_id}-{idx}` + уникальный
  индекс: повторный apply не создаёт дублей; применённый черновик защищён
  проверкой статуса.
- **Клиент до регистрации.** Тренер создаёт placeholder-аккаунт
  (`pending_client: true`, synthetic `telegram_id`), сразу наполняет историю и
  выдаёт одноразовый именной код. При redeem `_claim_placeholder_client`
  переносит тренировки/планы/метрики на реальный аккаунт, активирует связь
  `coach_links`, выдаёт права пресета (`traincee` — силовые ведёт тренер) и
  помечает placeholder как использованный (аудит сохраняется).
- **Права после регистрации.** Клиент сразу видит историю: `access_tier =
  coach_managed`, `onboarded_at` выставлен, `coach_telegram_id` заполнен,
  `permissions` — из пресета инвайта.
