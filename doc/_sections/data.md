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