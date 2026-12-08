# Домен H — Данные и живая система (независимая проверка данных и API)

**Аудитор:** plans-auditor (делегированный субагент)
**Дата:** 2026-12-07 ~14:15 MSK
**Объект:** `/opt/trainwbrain` — FastAPI + MongoDB `trainwbrain_db`, живой бэкенд `127.0.0.1:8000`, прод `https://trainwbrain.ru`
**Метод:** read-only чтение MongoDB через `pymongo` (`ReadPreference.SECONDARY_PREFERRED`), `GET`-запросы к живому API, статический анализ `backend/*.py`.
**Ограничения соблюдены:** ни одного POST/PATCH/PUT/DELETE, ни одной правки backend/frontend, ни одного перезапуска, секреты из `backend/.env` не печатались (только `MONGO_URL`/`DB_NAME` в `os.environ`).

**Легенда:** `подтверждено` — цифра/факт получены из реальных данных или кода и воспроизводимы; `предположение` — вывод по косвенным признакам; `требует проверки` — статически/read-only не проверяется.

---

## 1. Инвентаризация коллекций

23 коллекции, 386 документов.

| Коллекция | Документов | Читается кодом? | Пишется кодом? | Вердикт |
|---|---:|---|---|---|
| `workout_sessions` | **87** | да (77 мест) | да (22) | Ядро домена, живая |
| `plans` | **27** | да (28) | да (15) | Ядро домена, живая |
| `users` | **12** | да (45) | да (24) | Живая |
| `exercises` | 29 | да (14) | да (6) | Каталог, живая |
| `programs` | 24 | да (9) | да (9) | Шаблоны, живая |
| `cardio_sessions` | 31 | да (5) | да (3) | Живая |
| `oracle_threads` | 13 | да (3) | да (4) | Живая |
| `oracle_answers` | 112 | да (2) | да (2) | Живая |
| `ai_jobs` | 30 | да (1) | да (5) | Живая |
| `diary_profile` (ед. ч.) | 14 | да (2) | да (3) | Живая, **но с багом имени** (см. A-6) |
| `note_import_drafts` | 4 | да (через `db[NOTE_IMPORT_DRAFT_COLLECTION]`, `server.py:11937`) | да (8) | Живая, статический grep по `db.note_import_drafts` даёт 0 — ложный «сирота» |
| `calibration_points` | 1 | да (6) | да (4) | Живая, почти пустая |
| `coach_links` | **3** | да (15) | да (15) | Живая |
| `invite_codes` | **2** | да (12) | да (8) | Живая |
| `user_sessions` | 5 (не 4 — см. §4) | да (2) | да (2) | Живая |
| `plan_day_marks` | **0** | да (3) | да (5) | **Мёртвая ветка:** механика skip/reschedule/mark/missed полностью не задействована |
| `body_metrics` | **0** | да (`server.py:6242`) | **нет** | **Мёртвая ветка + коллекция-сирота:** читается, никем не пишется |
| `goals` | **0** | да (`server.py:6265`) | **нет** | **Мёртвая ветка** (код сам это признаёт: «Фаза 4 наполнит коллекцию», `server.py:6262`) |
| `notification_settings` | **0** | да (`notifications.py:31`) | да (`server.py:11690`) | Читается всегда → дефолты; писать некому |
| `notification_log` | **0** | да (4) | да (5) | Пусто → ни одно уведомление никогда не отправлено |
| `diary_chats` | **0** | да (2) | да (1) | Мёртвая ветка |
| `nutrition_entries` | **0** | **нет** | **нет** | **Полный сирота:** только индексы (`seed.py:587`) и перенос при claim (`server.py:2490`) |
| `nutrition_profiles` | **0** | **нет** | **нет** | **Полный сирота:** только индекс + перенос |
| `diary_profiles` (мн. ч.) | 0 (коллекции физически **нет**) | да (`server.py:2485` claim-список, `server.py:5733` `_athlete_bodyweight`) | **нет** | **Коллекция-фантом:** её читают, но создают только `diary_profile` → чтение всегда пустое |

**Итого:** 6 коллекций с 0 документов (5 из них код читает), 2 полных сироты (`nutrition_*`), 1 фантом (`diary_profiles`).

---

## 2. Качество данных сессий (`workout_sessions`, 87)

### 2.1 Базовое распределение

| Метрика | Значение |
|---|---:|
| Всего | 87 |
| `status` | `finished` — **87 (100%)**, `in_progress` — 0 |
| `mode` | `None` (тренировка по плану) — 51, `diary` — 36 |
| С `plan_id` | 51 |
| Без `plan_id` | 36 (дневник) — согласовано с `mode=diary` |
| `live_status=completed` | 46 |
| `live_status=on_workout` | 34 |
| `live_status=None` | 6 |
| `live_status=idle` | 1 |
| `auto_closed=true` | **2** |
| Непустой `stats` | 80 |
| Без `stats` | **7** |
| Пустой список `exercises` | **3** |
| `rpe` не пустой | **0** |
| `coach_confirmed=true` | **0** |
| `source_input` | `note_import` — 26, `quick` — 6, `coach_diary` — 1, `None` — 54 |
| `started_by` | `athlete` — 49, `coach` — 32, `None` — 6 |

### 2.2 Ключевая аномалия: 34 сессии «finished, но on_workout»

`status` и `live_status` рассинхронизированы у 34 из 87 сессий:

```
('finished', 'completed')  : 46
('finished', 'on_workout') : 34   <- аномалия
('finished', None)         :  6
('finished', 'idle')       :  1
```

Все 34 — плановые тренировки с `started_by=athlete`, `source_input=None`. Примеры (`id` первые 8 символов):

| `id` | `date` | `started_at` | `status_updated_at` | `finished_at` |
|---|---|---|---|---|
| `e2bec8d6` | 2026-10-22 | 2026-10-24T22:52:39Z | 2026-10-24T22:52:39Z | 2026-10-24T22:53:16Z |
| `6f0de9b2` | 2026-10-27 | 2026-10-25T21:50:18Z | — | — |
| `88708016` | 2026-10-29 | 2026-10-26T00:11:48Z | — | — |
| `fed21a17` | 2026-11-16 | 2026-11-18T22:22:19Z | — | — |

**Механизм (`подтверждено`, код):** `PATCH /sessions/{id}/exercise/{order}` и `PATCH .../edit` при закрытии последнего упражнения выставляют `status="finished"` + `finished_at` + `stats`, но **не трогают `live_status`** (`server.py:4209-4219` и `server.py:4351-4361`; в `set_fields` на 4218/4361 нет ключа `live_status`). То есть это не legacy-мусор: диапазон `started_at` у аномальных сессий — **2026-10-24 … 2026-12-05**, т.е. баг **активен по сей день**. Реальный сценарий: спортсмен отмечает последний подход последнего упражнения → сессия «завершена» в БД, но в живом статусе тренера (`GET /coach/{tg}/clients`) она остаётся «тренируется сейчас», потому что `is_training_now` считается как `bool(active_session)` по `status == "in_progress"` (`server.py:1846-1848`, `1887`). В данном случае 0 сессий `in_progress`, поэтому UI сейчас не залипает, но запись `live_status` уже неверна и будет использована любым потребителем, читающим `live_status` напрямую.

### 2.3 Часовой пояс: `date` ≠ календарный день старта

- Расхождение `date` с MSK-днём `started_at`: **62 из 87**.
- `date` == UTC-день `started_at`: 24 из 87 (т.е. часть записей действительно пишется по UTC).
- «Чистая» подпись UTC-фолбэка (`date == UTC-день ≠ MSK-день`, старт 21:00–23:59 UTC): **3 сессии** — `c07bfec6` (date 2026-10-27, старт 2026-10-27T22:56Z → MSK 2026-10-28), `39863a42` (2026-10-28, старт 21:58Z), `ebc0f113` (2026-11-18, старт 22:23Z).
- Остальные 59 расхождений — не сдвиг TZ, а **сознательно разные даты**: импорт заметок ставит исторический `date` (2026-10-02 …), а `started_at` = момент импорта (`2026-11-15T09:21Z`). Это `подтверждено` по 26 сессиям `source_input=note_import`.

**Код:** `POST /sessions/start` — `"date": req.date or datetime.now(timezone.utc).date().isoformat()` (`server.py:3939`, UTC), а дневник/кардио используют `_app_today()` с `Europe/Moscow` (`server.py:10288-10292`, `6376`). Смешанные источники «сегодня» в одном продукте.

### 2.4 `finished_at < started_at` — 26 сессий

Все 26 — `source_input=note_import`, `mode=diary`. Не баг завершения, а следствие импорта: `finished_at` приходит из текста заметки (например `2026-10-02T12:00:00+00:00`), а `started_at` — момент записи (`2026-11-15T09:21:44Z`).
Следствие: **длительность сессии отрицательна** (минимум **−1244.77 ч**), p50 = 0.00 ч, максимум 145.48 ч; 4 сессии «длиннее 24 ч», 10 — «длиннее 8 ч». Любая аналитика по `finished_at - started_at` (время тренировки, средняя длительность) на этих данных врёт.

### 2.5 Пустые и безстатистические сессии

3 сессии с пустым `exercises` **и** без `stats`:

| `id` | `date` | `title` | План | `week/day` |
|---|---|---|---|---|
| `d5fc9f1f` | 2026-10-26 | `Тренировка 1` | `be76b6f8` | 1 / 1 |
| `f3f295db` | 2026-10-27 | `Тренировка 2` | `be76b6f8` | 1 / 3 |
| `585941d1` | 2026-10-28 | `Тренировка 3` | `be76b6f8` | 1 / 5 |

Это **единственные 3 сессии в БД, чей `(week_index, day_index)` не находится в плане**: план `be76b6f8` имеет неделю 1 только с днями `[2, 4, 6]`, а сессии ссылаются на дни `1, 3, 5`. `подтверждено`.

Остальные 4 сессии без `stats`: `8b9810f5` (auto-closed), `orchtest` × 3 (не-UUID тестовые id).

### 2.6 Целостность `id`

- Не-UUID id: **3** — `orchtest-0`, `orchtest-1`, `orchtest-2` (`orchtest` виден как неуникальный префикс). Дубликатов `id` нет.
- 3 сессии принадлежат **несуществующему пользователю** `918060005951` (в `users` его нет) — артефакт `orchtest`, `mode=diary`, без `started_at`.

### 2.7 Упражнения внутри сессий (432 записи)

| Метрика | Значение |
|---|---:|
| Всего `SessionExercise` | 432 |
| `filled_by=athlete` | 243 |
| `filled_by=coach` | 124 |
| `filled_by=None` | 65 |
| `coach_confirmed=true` | **0** |
| `edited=true` | 34 |
| Непустой `comment` | **30** (в 16 сессиях — совпадает с цифрой лида) |
| `status=done` | 357 |
| `status=skipped` | 16 |
| `status=pending` | 46 |
| `set_logs` всего | 1388 (`done` 1213, `skipped` 41, с весом 988) |
| Непустой `muscle_load` у сессии | 22 |

`coach_confirmed=true` = 0 при 124 упражнениях `filled_by=coach` — тренер заполняет «от себя», но никогда не подтверждает факт; вся ветка подтверждения не используется.

### 2.8 Висячие ссылки на упражнения (критично для аналитики)

- **план-упражнения:** 4788 записей, из них `exercise_slug` отсутствует у 2493, а **504 ссылаются на слаги, которых нет в каталоге `exercises`**.
- Затронуто **7 планов** (6 из 27 + один активный), ровно по 84 записи на каждый из 6 слагов: `squat-highbar`, `bench-medium-grip`, `seated-db-press`, `bench-competition`, `deadlift-classic`, `vertical-pulldown`.
- Источник `подтверждено`: шаблон `d6a06df7` «3 мес Подготовка на осень» и файл `backend/seed_data/pl_autumn_3m.json` (слаги в нём: `squat-highbar` на строках 19, 94, 574, 1034). В каталоге `BUILTIN_EXERCISES` (`backend/seed.py`) таких слагов нет — есть `back-squat`, `bench-press`, `lat-pulldown` и т.д.
- Код **частично** компенсирует это словарём `SLUG_ALIASES` (`backend/muscle_engine.py:169-186`) — карта мышц считает правильно. Но `GET /exercises/{slug}/history/{athlete_tg}` сначала делает `db.exercises.find_one({"slug": slug})` и **возвращает 404**, если слага нет (`server.py:11824-11826`) → в UI `ExerciseHistoryModal` показывает «Не удалось загрузить историю» (`frontend/src/components/ExerciseHistoryModal.js:27-28`).
- В сессиях: 24 записи с висячим слагом (7 сессий), 253 записи вообще без `exercise_slug` (свободный текст тренера: «Молотки/ПШНБ», «Лицевая тага», «Журавлик»).
- В **активном** плане `be76b6f8` (атлет `950454640997`) висят все 6 слагов → у этого клиента история по базовым движениям не откроется.

---

## 3. Планы и «прокрутка» недель (`plans`, 27)

### 3.1 Распределение

| Метрика | Значение |
|---|---:|
| `status=completed` | 19 |
| `status=active` | **8** |
| `status=draft` / `paused` | 0 / 0 |
| `visibility=published` | 25 |
| `visibility=draft` | **2** |
| `current_week` | **1 — у всех 27 планов** |
| `start_date = null` | **26** |
| `start_date` задан | **1** (`cef51c25` = `2026-11-07`) |
| `weeks` отсутствует/пусто | 0 |
| Недели с `published=false` | **0** (ни одна неделя ни разу не закрывалась) |
| `published_at` задан | 26 |
| `source_template_id` задан | 25 (у 1 — `template_id`) |

### 3.2 Прокрутка недель: главная претензия подтверждена

**Единственный план с `start_date`** — `cef51c25`, старт `2026-11-07`, атлет `960755865909`, 6 недель:

```
today = 2026-12-07 → прошло 30 дней → ожидаемая неделя = 5
фактический plan.current_week = 1
```

`подтверждено`: план «не прокручивается» — при старте 30 дней назад он всё ещё на неделе 1.

**Причина (`подтверждено`, код):** `current_week` **нигде не вычисляется из даты**. Он читается (`oracle.py:1687,1923,2113,3359`, `oracle_chat.py:566`, `server.py:1595,1883,3216`) и пишется только вручную через `PATCH /plans/{plan_id}` (`server.py:3093-3094`, `max(1, int(...))`, без валидации дат). Планировщик `backend/scheduler.py` **не содержит ни одной задачи, трогающей `plans`** (grep по `plans`/`current_week` в `scheduler.py` — 0 совпадений). `start_date` вообще не участвует в расчётах: в бэкенде он только сохраняется (`server.py:1505`, `3095-3096`, `9706`), в фронтенде `start_date` не встречается ни разу (grep по `frontend/src` → 0 хитов).

**Фактическое следствие в данных:** из 51 плановой сессии **46 имеют `week_index=1`**, и только 5 — `week_index=2`. При этом у всех 27 планов `current_week=1`. То есть за всю историю продукта «вторая неделя» встречается 5 раз и только у 2 планов (`de029e0c`, `18633f0e`), причём там она проставлена вручную при старте сессии, а не при прокрутке.

**Яркий пример `подтверждено`:** план `36436b2d` — 11 недель, 8 сессий, все в `week_index=1`. Один и тот же день (неделя 1, день 1) выполнен **3 раза**: `2026-11-09`, `2026-11-16`, `2026-11-23` — спортсмен три недели подряд делал «первую неделю», потому что план не двигался.

### 3.3 Рассогласование `training_days` и реальных `day_index`

Найдено **1 из 27**: план `be76b6f8` (атлет `950454640997`, статус **active**):

```
training_days = [1, 3, 5]
фактические day_index в weeks[].days[] = [2, 4, 6]
```

Это тот же план, у которого 3 «пустые» сессии по дням `1, 3, 5`. `подтверждено`: пользователь выбрал Пн/Ср/Пт, а план лежит на Вт/Чт/Сб. Клиент открывает «сегодня» — там день отдыха.

**Механизм (`подтверждено`, код):** `_remap_week_days` вызывается только когда `training_days` непустой (`server.py:2959`, `_scale_and_map_weeks` → `if training_days:` `server.py:1439-1440`). План `be76b6f8` имеет `source_template_id=None` (создан из inline `weeks`), поэтому `_scale_and_map_weeks` не вызывался вовсе, а `training_days` был записан как есть. Для 10 планов с `training_days=[]` ремаппинг — no-op, и `weeks` хранят дни шаблона; это не баг сам по себе, но означает, что `training_days` и календарь живут раздельно.

### 3.4 Противоречивые состояния (невозможные по коду)

`подтверждено` по данным, `требует проверки` по способу возникновения:

| План | `status` | `visibility` | `published_at` | Проблема |
|---|---|---|---|---|
| `408a3f08` | `completed` | **`draft`** | **задан** (2026-10-31) | Публиковался, но сейчас draft; при этом имеет **3 сессии** |
| `3d1c22fc` | `completed` | **`draft`** | **задан** (2026-11-15) | То же, сессий 0 |

Код `create_plan` ставит `published_at=None` для черновика (`server.py:1513`) и `visibility="draft"` только для coach-prepared (`server.py:1485`). `set_plan_visibility` ставит `published_at` только при публикации и не умеет его сбрасывать (`server.py:2909`). Значит, эти планы были опубликованы, а затем `visibility` вернули в `draft` — либо прямым PATCH, либо гонкой. Сессии у `408a3f08` **проведены тренером** (`started_by=coach`) при `visibility=draft` → клиент не должен был видеть содержимое (`get_active_plan` обнуляет `weeks`, `server.py:1543-1545`), но тренировки есть.

### 3.5 Согласованность ссылок план ↔ сессия

- Сессий с `plan_id` — 51; все ссылаются на **существующие** планы (`0` висячих).
- Сессий, у которых `(week, day)` нет в плане — **3** (см. §2.5, все на `be76b6f8`).
- Сессий на планах `status=completed` — **37** (это норма: план завершается публикацией нового, история остаётся).
- Сессий на планах `visibility=draft` — **3** (аномалия выше).
- У **10 из 27** планов нет ни одной сессии (мёртвый груз: `d4e6be28`, `19013012`, `2aa78b81`, `2063e2b3`, `cef51c25`, `e20905e5`, `3d1c22fc`, `6d999ded`, `1b9819a4`, `3a468a6a`).
- Дубликаты `(plan, week, day)` — **6 групп**, например `36436b2d` week1/day1 — 3 сессии; `cee7cf6b` week1/day1 — 2 (в т.ч. с датой `2026-01-01`, очевидный артефакт).

### 3.6 Один активный план на атлета — соблюдено

`active` по атлетам: 8 атлетов × ровно 1 активный план. Нарушений «два активных плана у одного клиента» в данных **нет** (`подтверждено`). При этом `_create_coach_client` и `redeem` обеспечивают единственного тренера, а не единственный план — защита планов идёт только через `update_many` при публикации (`server.py:1493`, `2910`).

---

## 4. Пользователи, связи, сессии

### 4.1 `users` (12)

| Метрика | Значение |
|---|---|
| `roles` | `['admin','athlete','coach']` — 1; `['athlete']` — 7; пусто — **4** |
| `access_tier` | `standalone` — 8, `coach_managed` — **2**, отсутствует — **2** |
| `active_mode` | `athlete` — 2, `client` — 1, отсутствует — **9** |
| `pending_client=true` | 1 (`950888187505`) |
| `onboarded_at` задан | 8 из 12 |
| `coach_telegram_id` задан | 3 |

**Критично (`подтверждено`, код):** `_get_capabilities` вычисляет `onboarded = bool(u.get("onboarded_at")) or any(r in ("coach","admin") ...)` (`server.py:2184`), а все проверки прав написаны как `if caps["onboarded"] and not caps["permissions"][perm]: raise 403` (`server.py:2352`, `6238`, `6229-6236`). То есть **для пользователя без `onboarded_at` проверка права не срабатывает вообще** — permission-gate пропускает всех «неначатых» пользователей. В данных это **4 из 12**: `923939330012`, `910993313141`, `950888187505`, `914219719708`. Для `950888187505` (`coach_managed`, `log_strength=false`) это означает, что API не заблокирует ему самостоятельное заполнение силовой, хотя UI спрячет кнопку.

### 4.2 `coach_links` (3) — все `active`, все на тренера `953488276686`

| Тренер | Атлет | `status` | Создана |
|---|---|---|---|
| 953488276686 | 960755865909 | active | 2026-10-31 |
| 953488276686 | 950888187505 | active | 2026-11-15 |
| 953488276686 | 985576204641 | active | 2026-11-15 |

**«Два тренера у одного клиента» — технически невозможно, в данных отсутствует:**
- `POST /coach/link` ревокирует все прочие активные связи (`server.py:1752-1756`);
- `POST /invites/redeem` — то же (`server.py:2672-2676`);
- `_claim_placeholder_client` — то же (`server.py:2544-2547`);
- уникальный индекс `(coach_telegram_id, athlete_telegram_id)` (`seed.py:498`).
Но уникальности **на athlete нет** — защита только прикладная, в 3 местах. Гонка/прямая запись в БД даст двух тренеров; в текущих данных этого нет.

**Несогласованность `access_tier` у привязанных клиентов (`подтверждено`):**

| Атлет | Есть активный тренер? | `access_tier` | `log_strength` |
|---|---|---|---|
| `960755865909` | да | **`standalone`** | не задан (→ true) |
| `985576204641` | да | **`standalone`** | не задан (→ true) |
| `950888187505` | да | `coach_managed` | `false` |

Два из трёх «клиентов тренера» имеют полный standalone-доступ. Это прямое следствие `POST /coach/link`: он ставит `access_tier = athlete.get("access_tier") or "coach_managed"` (`server.py:1761`) — то есть **уже существующий standalone не перезаписывается**. При отвязке (`coach_unlink`, `server.py:1771-1792`) `access_tier`/`permissions` не откатываются вовсе: клиент, ставший `coach_managed` через `traincee`-пресет, останется с `log_strength=false` навсегда.

**Осиротевший `coach_managed`:** `923939330012` — `access_tier=coach_managed`, `manage_plan=false`, `log_strength=false`, **но `coach_telegram_id=None`, `coach_links` пуст**, при этом есть активный план `cee7cf6b` и 2 сессии. Это тестовый probe-аккаунт (`email=probe_1792492275@twb.dev`), но состояние показательно: пользователь с урезанными правами без тренера не может ни тренироваться, ни управлять планом.

### 4.3 `invite_codes` (2)

| Код | `kind` | `preset` | `status` | `uses`/`max_uses` | `target` | `expires` |
|---|---|---|---|---|---|---|
| `TWB-B8BGLJ` | `standalone` | standalone | active | **5 / 1000** | — | — |
| `TWB-HTWH3X` | `coach_client` | traincee | active | **0 / 1** | `950888187505` | 2026-12-15 |

Код `TWB-HTWH3X` выпущен 2026-11-15, не погашен до сих пор, хотя клиент уже создан и получает тренировки от тренера (`26` сессий `started_by=coach`). Признак того, что сценарий «клиент заходит по именному коду и забирает placeholder» в проде **не отработан**.

### 4.4 `user_sessions`

Фактически **5 документов** (не 4, как в цифрах лида — см. §6):

| `telegram_id` | Создана | Истекает | Жива | TTL |
|---|---|---|---|---|
| 953488276686 | 2026-11-19 | 2026-11-20 | нет | 1 день |
| 950454640997 | 2026-11-29 | 2026-12-29 | да | 30 дней |
| 914219719708 | 2026-12-05 | 2026-12-12 | да | 6 дней |
| 900410904394 | 2026-12-05 | 2026-12-12 | да | 7 дней |
| 953488276686 | 2026-12-07 10:53 | 2026-12-14 | да | 7 дней |

- Живых — 4; истёкших — 1.
- Дубль по пользователю: `953488276686` (2 сессии, разные TTL 1 и 7 дней) — норма для multi-device, но TTL непоследователен.
- TTL-индекс `expires_at_1` с `expireAfterSeconds=0` присутствует, уникальный `session_token_1` есть. Истёкшая сессия от 2026-11-19 всё ещё в базе — Mongo-таймер чистит раз в ~60 с, но запись старше 18 дней; `подтверждено`: TTL-монитор либо не успевает, либо индекс создан позже записи. `требует проверки`.

### 4.5 Ссылочная целостность

- Планы без владельца в `users`: нет.
- Сессии без владельца в `users`: **3** (`918060005951`, все `orchtest`).
- Сессии на несуществующих планах: **0**.

---

## 5. Живой API (только GET)

### 5.1 Коды ответов

| URL | Код | Что отдаёт |
|---|---:|---|
| `https://trainwbrain.ru/` | 200 | SPA (`frontend/build`) |
| `https://trainwbrain.ru/api/` | 200 | `{"message":"Hello World"}` |
| `https://trainwbrain.ru/api/shared/plan/invalidtoken12345` | **404** | `{"detail":"Ссылка не найдена или отключена"}` — эндпоинт публичный, отрабатывает корректно |
| `https://trainwbrain.ru/api/plans/active/953488276686` | **401** | `{"detail":"Не авторизован"}` |
| `https://trainwbrain.ru/api/sessions/active` | **401** | `{"detail":"Не авторизован"}` |
| `https://trainwbrain.ru/api/users/me` | **401** | `{"detail":"Не авторизован"}` |
| `https://trainwbrain.ru/api/coach/953488276686/clients` | **401** | `{"detail":"Не авторизован"}` |
| `https://trainwbrain.ru/api/auth/google/config` | **200** | `{"client_id":""}` — публичный, но пустой (Google-логин не настроен) |
| `https://trainwbrain.ru/api/gpt/health` | 401 | `{"detail":"Требуется пароль доступа"}` |
| `https://trainwbrain.ru/api/ai/status` | 401 | `{"detail":"Не авторизован"}` |
| `https://trainwbrain.ru/openapi.json` | **200, но `text/html`** | отдаётся **SPA-заглушка** (3700 байт `index.html`), не схема OpenAPI |
| `https://trainwbrain.ru/docs` | 200, `text/html` | та же SPA-заглушка |
| `https://trainwbrain.ru/health` | 200, `text/html` | та же SPA-заглушка — **health-эндпоинта нет** |

`подтверждено` по nginx (`/etc/nginx/sites-enabled/trainwbrain.conf:79-90`): наружу проксируется только `/api/`, а `/`, `/docs`, `/health`, `/openapi.json` попадают в `location /` → `try_files ... /index.html`. Публичного OpenAPI и health-check у прода нет — мониторинг доступности API снаружи невозможен.

### 5.2 Что публично

Без токена доступен **только** `/api/shared/plan/{token}` (и он корректно 404-ит на неверный токен). Все остальные проверенные доменные эндпоинты требуют `Bearer`.

**Проверка риска утечки:** `share_token` **не задан ни у одного из 27 планов** (`plans.share_token` отсутствует/`null` везде) — публичных ссылок на планы в проде сейчас нет, утечки нет. Но `_plan_public_snapshot` (`server.py:1591-1599`) **не фильтрует непубликованные недели**: если тренер включит share, клиентская ссылка отдаст `weeks` целиком, включая `published=false` (в отличие от `get_active_plan`, который обнуляет `days`, `server.py:1549-1550`). `подтверждено` по коду, `требует проверки` в рантайме (нельзя включить share без мутации).

### 5.3 Локальный бэкенд

`http://127.0.0.1:8000/openapi.json` → 200, `application/json`, **144 пут��** (локально), `/docs` → Swagger UI. Это внутренний контур за nginx, наружу не торчит.

### 5.4 Живость системы

Последние записи (доказывают, что система работает и данные читались в моменте):
- `oracle_threads.updated_at` = **2026-12-07T10:55:17Z** (за ~3.5 ч до аудита);
- `workout_sessions.updated_at` = 2026-12-05T15:49:49Z;
- `users.updated_at` = 2026-12-05T09:18:07Z;
- `user_sessions` — сессия админа создана 2026-12-07 10:53Z.

При этом за время аудита счётчики `oracle_threads` изменились **12 → 13**, `oracle_answers` **106 → 112** — система пишет в БД прямо сейчас.

---

## 6. Сверка с цифрами лида

| Метрика | Лид | Факт | Вердикт |
|---|---:|---:|---|
| `users` | 12 | 12 | **подтверждено** |
| `plans` | 27 | 27 | **подтверждено** |
| `workout_sessions` | 87 | 87 | **подтверждено** |
| `coach_links` | 3 | 3 | **подтверждено** |
| `invite_codes` | 2 | 2 | **подтверждено** |
| `plan_day_marks` | 0 | 0 | **подтверждено** |
| `body_metrics` | 0 | 0 | **подтверждено** |
| `goals` | 0 | 0 | **подтверждено** |
| `notification_settings` | 0 | 0 | **подтверждено** |
| `notification_log` | 0 | 0 | **подтверждено** |
| сессий с `comment` | 16 / 87 | **16** сессий с ≥1 комментарием упражнения (30 комментариев всего; session-level `comment` — 0, `notes` — 0) | **подтверждено** (уточнение ниже) |
| `rpe` заполнен | 0 | 0 | **подтверждено** |
| `auto_closed` | 2 | 2 | **подтверждено** |
| `user_sessions` | 4 | **5** | **опровергнуто** — 4 *живых*, но документов 5 |

Уточнение по `comment`: цифра «16/87» верна как «сессий, где есть хотя бы один комментарий к упражнению». Если понимать «комментарий на уровне сессии», то таких **0**. Рекомендую в отчётах писать формулировку «16 сессий содержат комментарии к упражнениям (30 комментариев)».

---

## 7. Аномалии и риски (с приоритетами)

| # | Аномалия | Доказательство | Приоритет |
|---|---|---|---|
| **H-1** | **Планы не прокручиваются.** `current_week` не вычисляется из даты: у всех 27 планов = 1, единственный план со `start_date=2026-11-07` (30 дней) должен быть на неделе 5. `start_date` мёртв: во фронтенде 0 упоминаний, в планировщике нет задач по планам. 46 из 51 сессии — `week_index=1`; клиент `36436b2d` трижды сделал «неделю 1». | `server.py:3093-3094` (только ручной PATCH), `scheduler.py` (0 упоминаний планов), данные: `current_week`=1 у 27/27, `cef51c25` start 2026-11-07 | **P0** |
| **H-2** | **`live_status` не синхронизируется при завершении.** Завершение последнего упражнения ставит `status="finished"`, но не `live_status`. 34 из 87 сессий «finished + on_workout», баг активен (последний случай 2026-12-05). | `server.py:4209-4219` и `4351-4361` — в `set_fields` нет `live_status`; `server.py:1887` `is_training_now` | **P0** |
| **H-3** | **504 висячих `exercise_slug` в 7 планах.** Слаги `squat-highbar`, `bench-medium-grip`, `seated-db-press`, `bench-competition`, `deadlift-classic`, `vertical-pulldown` отсутствуют в каталоге, но есть в шаблоне `d6a06df7` и `seed_data/pl_autumn_3m.json`. Следствие: `GET /exercises/{slug}/history/{tg}` → 404, в UI «Не удалось загрузить историю». Затронут 1 активный план (`be76b6f8`). | `server.py:11824-11826` (404 по каталогу), `muscle_engine.py:169-186` (алайасы есть только для карты мышц), `seed_data/pl_autumn_3m.json:19,94,574,1034` | **P0** |
| **H-4** | **Permission-gate обходится у неонбордженных.** Все проверки — `if caps["onboarded"] and not perm`. Для 4 из 12 пользователей без `onboarded_at` (в т.ч. `coach_managed` `950888187505` с `log_strength=false`) API не заблокирует запрещённое действие. | `server.py:2184` + `2352`, `6229-6236`; данные: 4 пользователя без `onboarded_at` | **P0** |
| **H-5** | **`coach_managed` неполный:** у 2 из 3 привязанных клиентов `access_tier=standalone` и полный доступ; при unlink (`server.py:1771-1792`) `access_tier`/`permissions` не откатываются — клиент навсегда остаётся с `log_strength=false`, без тренера. | `server.py:1761` (`athlete.get("access_tier") or ...`), `1771-1792`; данные: `960755865909`, `985576204641` | **P1** |
| **H-6** | **`diary_profiles` — коллекция-фантом.** `_athlete_bodyweight` читает `db.diary_profiles`, а пишется `db.diary_profile`; в БД `diary_profiles` физически отсутствует, `weight_kg` нет ни у одного из 14 профилей. Вес атлета всегда `None` → в `muscle_engine` подставляется `BODYWEIGHT_DEFAULT_KG`, тоннаж по «своему весу» считается неверно. | `server.py:5733` (`diary_profiles`) vs `server.py:8612,8623` (`diary_profile`); данные: коллекции `diary_profiles` нет, `weight_kg` — 0 из 14 | **P1** |
| **H-7** | **`training_days` ≠ фактическим дням плана.** У активного плана `be76b6f8` заявлены Пн/Ср/Пт, а дни лежат Вт/Чт/Сб → клиент видит «отдых» в выбранные дни. Плюс 3 пустые сессии на несуществующих днях `1,3,5`. | `server.py:1467-1468` (ремап только при `template_id`), `2961` (только при непустом `norm`); данные `be76b6f8` | **P1** |
| **H-8** | **3 из 5 задач планировщика — no-op.** `notify_upcoming_workouts` и `check_and_notify_skipped_workouts` читают `plan.schedule`, которого **нет ни у одного из 27 планов** → 0 тренировок; `notification_settings`/`notification_log` пусты → ни одного уведомления за всё время. `close_stale_sessions` работает (2 факта `auto_closed`). | `notifications.py:124`, `368` (чтение `plan.schedule`), `scheduler.py:130-186`; данные: `plans.schedule` — 0/27, `notification_log` — 0 | **P1** |
| **H-9** | **Нет health-check и публичного OpenAPI на проде.** `/health`, `/docs`, `/openapi.json` отдают SPA `index.html` (200). Снаружи нельзя проверить живость API; мониторинг возможен только по `/api/`. | `nginx/sites-enabled/trainwbrain.conf:79-90,128`; `curl` → `text/html` 3700 байт | **P1** |
| **H-10** | **Share-ссылка отдаст неопубликованные недели.** `_plan_public_snapshot` не фильтрует `published=false`, в отличие от `get_active_plan`. Сейчас `share_token` не задан ни у одного плана, поэтому риск латентный. | `server.py:1591-1599` vs `1549-1550` | **P1** |
| **H-11** | **`onboarded_at` не пишется при создании placeholder-клиента** (`_create_coach_client` ставит `None`, `server.py:12195`), из-за чего H-4 распространяется на всех «карманных» клиентов до их первого входа. | `server.py:12195`; данные: `950888187505` `onboarded_at=None` | **P1** |
| **H-12** | **Отрицательные длительности у 26 импортированных сессий** (до −1244 ч). Любая статистика по времени тренировки врёт. | данные: `source_input=note_import`, `finished_at < started_at` | **P2** |
| **H-13** | **Смешанные источники «сегодня»:** `/sessions/start` берёт UTC-дату (`server.py:3939`), дневник/кардио — `_app_today()` Europe/Moscow (`10288`). На границе суток тренировка попадает «не в тот день». 3 подтверждённых случая. | `server.py:3939` vs `10288-10292`; данные: `c07bfec6`, `39863a42`, `ebc0f113` | **P2** |
| **H-14** | **Планы с противоречивым состоянием** `visibility=draft` + `published_at` задан + есть проведённые сессии (`408a3f08` — 3 сессии от тренера при скрытом плане). | данные; `server.py:1513`, `2909` | **P2** |
| **H-15** | **`coach_confirmed` не используется вообще** (0 из 124 упражнений, заполненных тренером) — механика подтверждения мертва. `plan_day_marks` пуст → skip/reschedule/mark/missed не задействованы. | данные: 432 упражнения, `coach_confirmed=0`; `plan_day_marks=0` | **P2** |
| **H-16** | **Мусор в проде:** 3 сессии-`orchtest` с не-UUID id и владельцем `918060005951`, которого нет в `users`; 3 тестовых пользователя (`910993313141` `test@test.com`, `914219719708` `homefeed_qa_1@twb.dev`, `923939330012` `probe_...`). | данные §2.6, §4.5 | **P2** |

### Что нельзя проверить статически — нужен тестовый стенд

1. **Реальная гонка «два тренера»** — прикладная защита в 3 местах, но нет уникального индекса на `athlete_telegram_id`. Нужен конкурентный redeem/link.
2. **Поведение сокет-комнаты `plan:{id}` после отвязки тренера** — `_can_access_plan` (`server.py:3649-3668`) пускает по `plan.coach_telegram_id` без проверки активной связи; read-only не подтвердить, что WS реально остаётся открытым.
3. **TTL-очистка `user_sessions`** — истёкший документ от 2026-11-19 лежит в базе; нужен доступ к логам TTL-монитора.
4. **Сценарий «placeholder → реальный аккаунт»** — 26 сессий и активный план у `pending_client=true` указывают, что он не отработан, но проверить перенос данных можно только действием.
5. **Фактическая выдача `share`-ссылки с неопубликованными неделями** — требует включения `share_token` (мутация).
6. **Отправка уведомлений** — `TELEGRAM_BOT_TOKEN` в коде читается (`telegram_bot.py:40-42`), но 0 записей в `notification_log`; не понять, отключён токен или не доходят вызовы, без правки/запуска.

---

## 8. Доказательства

### 8.1 Команды (все read-only)

```bash
# Инвентаризация коллекций (pymongo, ReadPreference.SECONDARY_PREFERRED)
cd /opt/trainwbrain/backend && ./.venv/bin/python -c "
import os
from pymongo import MongoClient, ReadPreference
from dotenv import load_dotenv
load_dotenv('/opt/trainwbrain/backend/.env')
c=MongoClient(os.environ['MONGO_URL'], read_preference=ReadPreference.SECONDARY_PREFERRED)
db=c[os.environ.get('DB_NAME','trainwbrain_db')]
for n in sorted(db.list_collection_names()): print(n, db[n].count_documents({}))
"
# -> 23 коллекции, 386 документов (см. таблицу §1)

# Мёртвые ветки и сироты
cd /opt/trainwbrain && grep -rn "nutrition_entries\|nutrition_profiles" backend/ --include=*.py
# -> только create_index в seed.py:587-589 и кортежи переноса в server.py:2490-2491; писателей нет
grep -rn "diary_profiles" backend/ --include=*.py
# -> server.py:2485 (claim), server.py:5733 (чтение веса); писателей нет

# Прокрутка недель
grep -n "current_week" backend/*.py          # только чтение + ручной PATCH server.py:3093
grep -n "plans\|current_week" backend/scheduler.py   # -> пусто
grep -rn "start_date" frontend/src            # -> 0 совпадений

# live_status не пишется при завершении
sed -n '4209,4219p' backend/server.py         # set_fields без live_status
sed -n '4351,4361p' backend/server.py         # то же во втором пути

# Висячие слаги
grep -rn "highbar" backend/ --include=*.py --include=*.json
# -> muscle_engine.py:170 (алайас), seed_data/pl_autumn_3m.json:19,94,574,1034
sed -n '11824,11826p' backend/server.py       # 404 в history-эндпоинте
```

### 8.2 Живой API

```bash
for u in "https://trainwbrain.ru/" "https://trainwbrain.ru/api/" \
         "https://trainwbrain.ru/openapi.json" "https://trainwbrain.ru/docs" \
         "https://trainwbrain.ru/health"; do
  curl -s -o /dev/null -w "%{http_code} %{content_type} $u\n" -m 10 "$u"; done
# 200 text/html                                 https://trainwbrain.ru/
# 200 application/json                          https://trainwbrain.ru/api/
# 200 text/html                                 https://trainwbrain.ru/openapi.json   <- SPA, не схема
# 200 text/html                                 https://trainwbrain.ru/docs          <- SPA
# 200 text/html                                 https://trainwbrain.ru/health          <- SPA

curl -s -m 10 "https://trainwbrain.ru/api/shared/plan/invalidtoken12345" -w " HTTP=%{http_code}"
# {"detail":"Ссылка не найдена или отключена"} HTTP=404
curl -s -m 10 "https://trainwbrain.ru/api/plans/active/953488276686" -w " HTTP=%{http_code}"
# {"detail":"Не авторизован"} HTTP=401
curl -s -m 10 "https://trainwbrain.ru/api/sessions/active" -w " HTTP=%{http_code}"
# {"detail":"Не авторизован"} HTTP=401
```

### 8.3 Ключевые ссылки `file:line`

| Утверждение | Ссылка |
|---|---|
| `current_week` пишется только вручную, без валидации | `backend/server.py:3093-3094` |
| `start_date` только сохраняется | `backend/server.py:1505`, `3095-3096`, `9706` |
| Планировщик не трогает планы | `backend/scheduler.py:122-190` (5 задач, `plans` — 0 упоминаний) |
| Завершение упражнения без `live_status` | `backend/server.py:4209-4219`, `4351-4361` |
| `is_training_now` по `status=in_progress` | `backend/server.py:1846-1848`, `1887` |
| `_app_today()` Europe/Moscow | `backend/server.py:10288-10292` |
| UTC-дата при старте сессии | `backend/server.py:3939` |
| Permission-gate под `onboarded` | `backend/server.py:2184`, `2352`, `6229-6236` |
| `onboarded_at=None` у placeholder-клиента | `backend/server.py:12195` |
| `access_tier` не перезаписывается при link | `backend/server.py:1761` |
| `unlink` не откатывает tier/permissions | `backend/server.py:1771-1792` |
| Единственный тренер: 3 прикладные защиты | `backend/server.py:1752-1756`, `2544-2547`, `2672-2676`; индекс `backend/seed.py:498` |
| `_athlete_bodyweight` читает `diary_profiles` | `backend/server.py:5733` |
| `diary_profile` (ед. ч.) — реальная запись | `backend/server.py:8612`, `8623`, `8772` |
| `SLUG_ALIASES` для карты мышц | `backend/muscle_engine.py:169-186` |
| 404 в истории упражнения | `backend/server.py:11824-11826` |
| Обработка 404 в UI | `frontend/src/components/ExerciseHistoryModal.js:27-28` |
| Ремап дней только при непустых `training_days` | `backend/server.py:1439-1440`, `2961` |
| `_remap_week_days` | `backend/server.py:1373-1397` |
| `_plan_public_snapshot` без фильтра `published` | `backend/server.py:1591-1599` |
| `get_active_plan` фильтрует недели | `backend/server.py:1549-1550` |
| Публикация завершает прочие планы | `backend/server.py:1493`, `2907-2912` |
| Чтение `plan.schedule` в уведомлениях | `backend/notifications.py:124`, `368` |
| Дефолты уведомлений при пустых настройках | `backend/notifications.py:25-45` |
| `close_stale_sessions` ставит `live_status=idle` | `backend/scheduler.py:103-110` |
| nginx: наружу только `/api/` | `/etc/nginx/sites-enabled/trainwbrain.conf:79-90`, `128` |

### 8.4 Ключевые цифры (сводка)

```
users=12  plans=27  workout_sessions=87  coach_links=3  invite_codes=2
plan_day_marks=0  body_metrics=0  goals=0  notification_settings=0  notification_log=0

sessions: finished=87/87 | mode=None=51, diary=36 | live_status on_workout при finished=34
          auto_closed=2 | без stats=7 | пустые exercises=3 | finished_at<started_at=26
          date≠MSK-день=62 | чистый UTC-фолбэк=3 | coach_confirmed=0 | comment=30 в 16 сессиях

plans: active=8 | completed=19 | published=25 | draft=2 | current_week=1 у 27/27
       start_date=null у 26 | недель published=false=0 | висячих slug=504 в 7 планах
       активных планов на атлета: ровно 1

sessions по неделям: week1=46, week2=5 (при current_week=1 у всех планов)
```

---

**Итог:** живая система работает и пишет данные, но три ключевых контура деградировали до состояния «код есть — данные не подтверждают»: (1) недельный прогресс плана не прокручивается вообще, (2) `live_status` рассинхронизирован у 39% сессий, (3) 504 упражнения в планах ссылаются на несуществующие слаги. Плюс два системных дефекта, обнуляющих контроль доступа и аналитику веса: permission-gate под флагом `onboarded` и коллекция-фантом `diary_profiles`.
