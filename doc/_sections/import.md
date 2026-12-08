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
