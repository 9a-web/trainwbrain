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
