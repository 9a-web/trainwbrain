# AS-IS аудит: калибровка, 1ПМ и генерация плана в коде TrainWithBrain

Репозиторий: `/opt/trainwbrain`, коммит `405ba58` (2026-11-05).
Метод: только чтение кода (`read`, `grep -n`), плюс read-only запросы к Mongo (`trainwbrain_db`) для оценки объёма данных под миграцию.
Все ссылки `file:line` проверены чтением файла на момент аудита. Изменений в `backend/` и `frontend/` не вносилось.

Размер кодовой базы, релевантной задаче: `backend/server.py` — 12 628 строк, 167 эндпоинтов (`@api_router`), из них 36 строк упоминают `calibration`; `backend/models.py` — 741 строка; `CalibrationModal.js` — 415 строк; `CalibrationIndicator.js` — 53; `AutoPlanModal.js` — 356.

---

## 0. Краткая сводка (главное)

| № | Факт | Где |
|---|---|---|
| 1 | Калибровка — это **AI-подбор веса за один подход**, а не окно наблюдений: каждый attempt — отдельный вызов LLM, при `status="found"` точка сразу закрывается | `backend/server.py:9878`, `:10035`, `:10050`, `:10057` |
| 2 | Калибровка в UI **доступна только тренеру**: в режиме атлета загрузчик калибровок выходит по `return` | `frontend/src/components/WorkoutView.js:793`, `:980`, `:1017`, `:1055` |
| 3 | `_CALIBRATION_RULES` (содержит правила «сколько должен длиться подбор») **не вызывается нигде** | `backend/server.py:9821`, ссылка ровно одна — само определение (`grep -rn "_CALIBRATION_RULES" backend/` → 1 совпадение) |
| 4 | Стартовый вес калибровки берётся из **вручную введённых максимумов** `profile.maxes × 0.70`, а не из измерений | `backend/server.py:9843` |
| 5 | Результат калибровки (`working_weight`) попадает в планы **только через авто-план**; `plan.maxes` / `plan.one_rep_max` он не обновляет | `backend/server.py:9470`, `:9546`, `:9564`, `:9708`, `:9709` |
| 6 | В системе **две независимые модели 1ПМ**: `Plan.maxes` (`squat\|bench\|deadlift`) и `Plan.one_rep_max` (slug → кг). Они не синхронизируются | `backend/models.py:229`, `:230`; `backend/server.py:1410`, `:3262` |
| 7 | `rir`, `video`, `unit`-конверсия, `movement_pattern`, односторонние упражнения, офлайн-очередь мутаций, `calibration confidence` — **отсутствуют** (grep-доказательства в §2) | §2 |
| 8 | Шаг веса **жёстко 2.5 кг** во всех слоях; инвентаря блинов и настраиваемого инкремента нет | `backend/server.py:1368`, `:9085`; `CalibrationModal.js:127` |

---

## 1. Таблица «Сущность / Где в коде / Что делает сейчас / Чем противоречит целевому ТЗ»

### 1.1 Калибровка как отдельная процедура

| Сущность | Где в коде (file:line) | Что делает сейчас | Чем противоречит целевому ТЗ |
|---|---|---|---|
| `CalibrationPoint` | `backend/models.py:516` | Документ в `db.calibration_points`: `athlete_telegram_id`, `exercise_slug`, `target_min_reps` / `target_max_reps` / `target_rpe` (`:527`–`:529`), `working_weight` / `working_reps` / `working_rpe` (`:532`–`:534`), `attempts` (`:537`), `attempt_count` (`:538`), `status` (`:541`, комментарий `in_progress \| completed \| superseded \| archived`), `session_id` (`:544`), `plan_id` (`:545`), `calibrated_at` (`:549`) | Нет ни одного поля про окно наблюдений: нет `exposures`, нет `confidence`, нет `session_ref`. `session_id`/`plan_id` объявлены, но не заполняются никогда (единственная точка создания — `server.py:9978`, поля не передаются) |
| `CalibrationAttempt` | `backend/models.py:503` | Один подход: `weight` (`:507`), `reps` (`:508`), `rpe` (`:509`), `feeling` (`:510`, `light\|target\|heavy\|failed`), `assessment` (`:511`), `suggested_next_weight` (`:512`), `timestamp` (`:513`) | Хранит только то, что ввёл пользователь + вердикт ИИ. Нет `measured_at_iso`, нет привязки к `WorkoutSession`, нет флага «засчитано как exposure» — «окно измерений» собрать не из чего |
| `CalibrationStartReq` | `backend/models.py:552` | `exercise_slug`, `target_min_reps=6`, `target_max_reps=8`, `target_rpe=7.5`, `start_weight`, `athlete_telegram_id` | Нет параметра «сколько exposure нужно»; default-цель жёстко 6–8 повторов на RPE 7.5 для любого упражнения (включая изоляцию и базу) |
| `CalibrationAttemptReq` | `backend/models.py:561` | `weight`, `reps`, `rpe`, `feeling` | Нет `session_id` — попытка не привязывается к реальной тренировке |
| `POST /calibration/start` | `backend/server.py:9950` | Проверка «тренер или сам» (`:9960`–`:9967`), поиск в каталоге с 404 (`:9972`), расчёт стартового веса (`:9976`), clamp 0.5–2000 (`:9977`), создание точки со `status="in_progress"` (`:9978`–`:9991`), ответ `suggested_weight` (`:9992`–`:10000`) | Создаёт **новую** точку при каждом старте, не помечая предыдущую `superseded`. Уникального индекса нет (`backend/seed.py:594`–`:596` — индексы неуникальные) |
| `PATCH /calibration/{point_id}/attempt` | `backend/server.py:10003` | 404 (`:10015`), 409 если статус ≠ `in_progress` (`:10022`), 409 при `attempt_count >= 10` (`:10024`), clamp вес/повторы (`:10026`–`:10027`), вызов ИИ (`:10035`), запись `CalibrationAttempt` (`:10036`–`:10040`), `$push` + `$inc` (`:10043`–`:10047`), при `status=="found"` — запись `working_weight/reps/rpe`, `status="completed"`, `calibrated_at` (`:10050`–`:10069`) | **Один ответ ИИ закрывает калибровку.** Требование «окно 2–3 exposures» невыполнимо: после первого `found` статус `completed`, повторные попытки дадут 409 (`:10022`) |
| `_CALIBRATION_MAX_ATTEMPTS = 10` | `backend/server.py:9776` | Лимит попыток подбора | Ограничивает сверху, но не задаёт снизу: калибровка может «сойтись» за 1 подход (и это типовой путь) |
| `_CALIBRATION_MAX_WEIGHT = 2000.0` | `backend/server.py:9777` | Верхняя граница веса | — |
| `_CALIBRATION_SYSTEM` | `backend/server.py:9778`–`:9819` | Промпт с JSON-контрактом `assessment / status / adjustment_kg / suggestion / working_weight / working_rpe / explanation`; статусы `too_light \| too_heavy \| found \| unknown` | Промпт нацелен на «найти рабочий вес за минимум попыток» — прямо противоположно логике накопления наблюдений |
| `_CALIBRATION_RULES` | `backend/server.py:9821`–`:9833` | Текстовый блок правил процедуры | **Мёртвый код**: `grep -rn "_CALIBRATION_RULES" backend/` → 1 совпадение (само определение, `:9821`). В промпт (`:9901`) подставляется `_CALIBRATION_SYSTEM`, а не `_CALIBRATION_RULES` |
| `_calibration_start_weight` | `backend/server.py:9836`–`:9875` | Приоритет 1: `maxes[lift]*0.70` (`:9843`–`:9844`, маппинг slug→lift на `:9838`–`:9841`). Приоритет 2: топ-подход из последней завершённой сессии (`:9846`–`:9855`). Приоритет 3: среднее по мышечной группе за 10 сессий (`:9857`–`:9873`). Fallback — **захардкоженные 20.0 кг** (`:9875`) | Стартовый вес выводится из ручных максимумов; в 2 из 3 ветвей используется история, но она не сохраняется как «наблюдение» — просто число |
| `_calibrate_attempt_ai` | `backend/server.py:9878`–`:9947` | Тянет `diary_profile` (`:9882`), собирает `maxes` в строку для промпта (`:9883`–`:9884`), историю попыток (`:9894`–`:9898`), цели (`:9900`–`:9902`), форматирует `_CALIBRATION_SYSTEM` (`:9901`), один вызов `_ai_chat(..., temperature=0.3)` (`:9920`), валидация `adjustment_kg` с клампом (≤50 % от веса, `:9934`; границы 0.5 и 2000, `:9942`–`:9945`) | Один LLM-вызов на один подход. Нет ни оценки серии, ни усреднения, ни «сколько независимых сессий подтвердили вес» |
| `GET /calibration/{point_id}` | `backend/server.py:10073` | Детали точки | В `frontend/src/api.js:442` обёртка `getCalibration` объявлена, но **не импортируется ни одним компонентом** (`grep` по `src` → только определение) |
| `GET /calibration/exercise/{exercise_slug}` | `backend/server.py:10088` | Точка `completed` по упражнению через `_calibration_get_for` (`:10101`), сортировка `calibrated_at` desc (`:10109`) | «Последняя завершённая» = «последняя записанная». Если появится несколько exposure — семантика не определена |
| `GET /coach/{coach_id}/clients/{athlete_id}/calibration/points` | `backend/server.py:10114` | Список точек клиента | В `frontend/src/api.js:446` объявлен `getCoachCalibrationPoints`, но в UI не вызывается; `deleteCalibration` (`api.js:448`) — тоже |
| `DELETE /calibration/{point_id}` | `backend/server.py:10129` | Не удаляет, а ставит `status="archived"` (`:10141`–`:10143`) | Заявленный статус `superseded` (`models.py:541`) не присваивается нигде |

### 1.2 Калибровка во фронтенде

| Сущность | Где в коде (file:line) | Что делает сейчас | Чем противоречит целевому ТЗ |
|---|---|---|---|
| `CalibrationModal` — мастер | `frontend/src/components/CalibrationModal.js:21` | Пошаговый режим `setup \| attempt \| result \| done` (объявление `:25`), рендеры: `setup` `:172`, `attempt` `:233`, `result` `:321`, `done` `:380` | Линейный «диалог подбора». Нет шага «наблюдение в рамках обычной тренировки», нет списка exposures за период |
| Prefetch завершённой калибровки | `CalibrationModal.js:69`–`:73` | При открытии запрашивает `apiGetCalibrationByExercise`; если есть `completed` — **сразу прыгает на `done`** (`:73`) | Повторная калибровка тем же весом не перезапускается: пользователь видит «готово» и не может накопить второе наблюдение |
| Старт | `CalibrationModal.js:80`–`:101` | `apiStartCalibration` (`:85`), опционально `start_weight` из поля (`:90`, состояние объявлено `:34`) | Ручной старт «с нуля» каждый раз |
| Отправка попытки | `CalibrationModal.js:103`–`:135` | `apiSubmitAttempt` с `weight/reps/rpe/feeling` (`:111`–`:116`); при `found` → `setStep("done")` (`:122`–`:124`); иначе новый вес = `round((weight + adjustment_kg)/2.5)*2.5` (`:127`) | Округление до 2.5 кг жёстко в клиенте; один ответ = один вердикт |
| Шаг RPE | `CalibrationModal.js:268`–`:276` | Слайдер 1–10 шаг 0.5, подписи «Очень легко … Предельно» (`:279`) | RPE собирается только здесь; в обычной тренировке per-set RPE не пишется (см. §2) |
| «Ощущения» | `CalibrationModal.js:14`–`:19` | 4 кнопки `light / target / heavy / failed` | — |
| `CalibrationIndicator` | `frontend/src/components/CalibrationIndicator.js:13` | `null`, если `calibration.status !== "completed"`; `daysSince` из `calibrated_at` (`:15`–`:20`); `outdated = daysSince > 28` (`:22`); текст «Калибровка устарела» (`:34`); показывает `working_weight` кг (`:48`); «свежая» при ≤1 дне (`:49`–`:51`) | Единственный потребитель `calibrated_at`. Порог «28 дней» захардкожен в компоненте, не в конфиге |
| Монтирование в `WorkoutView` | `frontend/src/components/WorkoutView.js:435`, `:1092` | Индикатор у карточки, модалка в конце разметки; `athleteId` передаётся только в coach-режиме (`:1096`) | Проп `athleteId` объявлен в `CalibrationModal.js:21`, но **внутри компонента не используется ни разу** (`grep -n "athleteId" CalibrationModal.js` → только строка объявления) — калибровка «за клиента» из этой модалки невозможна |
| Загрузчик калибровок в сессии | `WorkoutView.js:791`–`:807` | `if (mode !== "coach" \|\| isPreview) return;` (`:793`) → в athlete-режиме калибровки не загружаются | **Атлет не видит и не может запускать калибровку** |
| Проброс `onCalibrate` | `WorkoutView.js:980`, `:1017`, `:1055` | `onCalibrate={mode === "coach" ? handleCalibrate : null}` | В athlete-режиме кнопка не рендерится вовсе |
| `CoachDiaryBoard` — загрузка | `frontend/src/components/CoachDiaryBoard.js:742`–`:760` | Грузит калибровки по slug'ам упражнений дня для клиента | Только тренерский дневник (`DateSelector.js:1081` — `diaryMode && coachMode && coachAthleteId`) |
| `openCalibration` | `CoachDiaryBoard.js:770`–`:777` | Тост «Сначала замените упражнение на каталоговое…» (`:773`), если нет slug | Калибровка невозможна для кастомных упражнений |
| `handleCalibrationClose` | `CoachDiaryBoard.js:780`–`:802` | Подставляет `working_weight` в первую строку подходов через `updateSet(idx, 0, "weight", ...)` (`:797`, проверка ветки `:793`–`:799`) | **Единственная автоматическая передача результата калибровки в тренировку.** `updateSet` (`:852`–`:859`) меняет только локальный state — до сохранения тренировки вес живёт лишь в памяти |
| Кнопка «Калибровать» | `CoachDiaryBoard.js:1334`–`:1341` | `title="Калибровать рабочий вес (ИИ подберёт)"` (`:1339`) | Формулировка прямо декларирует AI-подбор |
| Монтирование модалки | `CoachDiaryBoard.js:1603` | `<CalibrationModal athleteId={athleteId} />` | — |

### 1.3 Ручной ввод 1ПМ

| Сущность | Где в коде (file:line) | Что делает сейчас | Чем противоречит целевому ТЗ |
|---|---|---|---|
| `PlanCreate.maxes` | `backend/models.py:211` | `{squat,bench,deadlift}` — для масштабирования весов шаблона | Вводятся руками один раз при назначении плана; обновить их потом нельзя (см. `PlanMetaReq`) |
| `PlanCreate.one_rep_max` | `backend/models.py:210` | `slug → кг` — для расчёта `%1ПМ` | Второй, отдельный словарь 1ПМ |
| `Plan.maxes` | `backend/models.py:230` | Снимок максимумов на плане | Дублируется в каждом плане; единого источника нет |
| `Plan.one_rep_max` | `backend/models.py:229` | `slug → кг` на плане | Не синхронизирован с `maxes` |
| `POST /plans` | `backend/server.py:1444` | Принимает `one_rep_max` (`:1454`), `maxes` (`:1455`), `training_days` (`:1456`); снимок шаблона (`:1462`); масштабирование (`:1468`–`:1471`); снятие прошлого активного плана (`:1492`–`:1497`); создание `Plan(..., one_rep_max=:1507, maxes=:1508)` | Максимумы фиксируются в момент назначения. Дальнейшее изменение профиля на план не влияет |
| `_scale_and_map_weeks` | `backend/server.py:1399`–`:1439` | Коэффициенты `maxes[g]/base[g]` для squat/bench/deadlift (`:1410`–`:1413`), масштабирование каждого `s["weight"]` через `_round_2_5` (`:1432`), пересчёт `default_one_rep_max` (`:1433`–`:1435`), ремап дней (`:1438`–`:1439`) | Единственное место, где `maxes` реально влияют на веса. Работает только для базовых трёх движений; изоляция не масштабируется |
| `PlanMetaReq` | `backend/server.py:2974` | Только `name`, `current_week`, `start_date` | **Нет способа обновить `maxes`/`one_rep_max` существующего плана** — миграционный тупик |
| `ProgramConfigModal` (`Programs.js`) | `frontend/src/pages/Programs.js:41`, поля `:80`–`:97` | `needMaxes = !!tpl.requires_maxes` (`:42`); три числовых поля Присед/Жим/Тяга; `payload.maxes` (`:67`); валидация всех >0 (`:59`); монтируется `:544` | Ручной ввод трёх чисел, без истории, без подсказки «поставь из калибровки» |
| `assign()` в `Programs.js` | `:319`–`:338` | `createPlan({athlete_telegram_id, template_id, ...extra})` (`:322`–`:326`) | — |
| `AssignModal` (`CoachClient.js`) | `frontend/src/pages/CoachClient.js:26`, `:41`–`:48` | Те же три поля, заголовок «Максимумы спортсмена (1ПМ), кг» (`:60`); `payload.maxes` (`:48`); монтируется `:717` | Тренер вводит максимумы вручную, никак не связан с результатами калибровки клиента |
| `assign()` в `CoachClient.js` | `:190`–`:208` | `createPlan({athlete_telegram_id, template_id, coach_telegram_id, ...extra})` (`:193`–`:198`) | — |
| `OnboardingModal` (`DiaryHome.js`) | `frontend/src/components/DiaryHome.js:369`, `maxes` state `:374`, sanitize `:381`–`:383`, `putDiaryProfile` `:384` | Лейбл «Максимумы (кг, необязательно) — для точной оценки сложности» (`:425`), поля `:431`–`:437` | Третья точка ручного ввода 1ПМ, пишет в `diary_profile.maxes` |
| `PUT /diary/profile` | `backend/server.py:8744`, `:8759`–`:8761` | Нормализует `maxes` строго к `squat/bench/deadlift` | Ключи других упражнений отбрасываются |
| `_diary_profile_get` | `backend/server.py:8611`, defaults `:8619` | `"maxes": {}` по умолчанию | — |
| `_exercise_intensity` | `backend/server.py:8360`, `:8366`–`:8368` | Считает интенсивность через `maxes[lift_group]`, иначе через план-процент | `maxes` используется для оценки сложности дневника — ещё один независимый потребитель |
| `_diary_difficulty` | `backend/server.py:8381`, `:8384` | `maxes = (profile or {}).get("maxes")` → `_exercise_intensity` (`:8390`) | — |

Фактические данные (read-only выборка из `trainwbrain_db`): планов 27, из них с непустым `maxes` — 15 (ключи ровно `squat`/`bench`/`deadlift`), с непустым `one_rep_max` — 15 (ключи — slug'и: `bench-press`, `back-squat`, `deadlift`, `barbell-row`, `deadlift-competition`, `squat-paused`, …); ещё у одного документа `one_rep_max` равен `null`. Записей `diary_profile` — 14, **ни у одной нет заполненных `maxes`**. Калибровочных точек — 1, и она `in_progress` с пустыми `attempts`.

### 1.4 Генерация программы

| Сущность | Где в коде (file:line) | Что делает сейчас | Чем противоречит целевому ТЗ |
|---|---|---|---|
| `POST /ai/program/generate` | `backend/server.py:7578` | Рейт-лимит 30/600 (`:7581`), промпт ≥10 символов (`:7584`), фоновая задача `_ai_start_job` (`:7605`) | Генерирует **шаблон**, а не план; веса — «кг при базе 100» |
| `AiGenerateReq` | `backend/server.py:7327` | `prompt`, `answers` | Нет ни `maxes`, ни `calibration_ref`, ни целей по %1ПМ |
| `_ai_build_template` | `backend/server.py:7177`–`:7310` | `w_val = _round_2_5(float(pct))  # base_max = 100 кг → вес ≡ проценту` (`:7224`), `orm_map[slug] = 100.0` (`:7239`), шаблон с `default_one_rep_max` (`:7299`), `requires_maxes` (`:7300`), `base_maxes = {"squat":100,"bench":100,"deadlift":100}` (`:7301`), сохранение в `db.programs` (`:7310`–`:7318`) | Проценты хранятся как килограммы при базе 100. Это «условные» веса, а не реальные; масштабирование возможно только через `maxes` |
| `AiGenerateReq` → UI | `frontend/src/pages/AiImport.js:294` | `aiGenerateProgram`, опрос джобы (`:226`), переход в конструктор/назначение (`:523`, `assignTemplateId`) | Путь «ИИ → шаблон → план» двухшаговый |
| `AutoPlanModal` | `frontend/src/components/AutoPlanModal.js:56`–`:65` | payload: `goal`, `weeks`, `days_per_week`, `periodization`, `include_new_exercises`, `new_exercises_per_week`, `deload_every`, `use_plan_training_days` | Нет полей «единицы», «доступные блины», «целевой RIR», «учитывать калибровку» (последнее включено всегда неявно) |
| Предпросмотр/применение | `AutoPlanModal.js:67`–`:86`, `:98`–`:117` | `coachAutoPlanPreview` / `athleteAutoPlanPreview` (`:74`), `coachAutoPlanApply` (`:103`); кнопки «Черновик» (`:344`) и «Опубликовать»/«Назначить себе» (`:348`) | Применение = создать новый план; существующие `active`/`draft` планы помечаются `completed` (`server.py:9695`–`:9699`) |
| Точки монтирования | `CoachClient.js:725`, `CoachDiary.js:171`, `HomeScreen.js:360` | Тренер и атлет могут вызвать авто-план | — |
| `_build_auto_plan` | `backend/server.py:9464`–`:9685` | Собирает `calibration_map` из `db.calibration_points.find({status:"completed", working_weight:{$gt:0}})` (`:9470`–`:9477`), отстающие группы (`:9487`–`:9499`), дни шаблона (`:9502`), тренировочные дни (`:9511`–`:9523`), спецификации недель (`:9526`), ряды весов (`:9538`–`:9552`) | **Без `sort`** (`:9470`–`:9477`): при нескольких завершённых точках на упражнение выигрывает произвольная. Никаких «2–3 exposure» не проверяется |
| `_auto_progress_specs` | `backend/server.py:9190`–`:9247` | `weeks` клампится 2–16 (`:9193`); linear: `sets 4`, `reps 8−3p`, `pct .70+.15p`, `mult .97+.05p` (`:9197`–`:9200`); undulating-цикл из 4 недель (`:9201`–`:9208`); block: накопление/интенсификация/реализация (`:9209`–`:9220`); разгрузка при `deload_every` (`:9221`–`:9224`); поправки под цель и опыт (`:9230`–`:9246`) | `pct` считается, но на вес **не влияет** — вес считается от `mult` (см. ниже). RIR не используется |
| `_AUTO_PERIOD_LABELS` | `backend/server.py:9034` | `linear/undulating/block` → «Линейная/Волнообразная/Блочная» | — |
| `_auto_week_weight` | `backend/server.py:9427`–`:9448` | Приоритет: `calibration * mult` (`:9432`–`:9436`, для изоляции `mult+0.01`); иначе `last_weight * mult` (`:9443`); иначе `group_base * pct/0.75 * 0.85` (`:9446`–`:9448`); иначе `group_base * 0.75` | Вес недели = калибровочный вес × коэффициент. Если калибровка была «за один подход», ошибка тиражируется на весь цикл |
| `_auto_round_weight` | `backend/server.py:9085` | Округление до 2.5 кг | Нет настройки инкремента/блинов |
| `_auto_is_bodyweight` | `backend/server.py:9097` | Проверка «своё тело» | Единственный `weight_type`, который влияет на логику |
| `_apply_auto_plan` | `backend/server.py:9689`–`:9729` | Создаёт `Plan(..., one_rep_max={}, maxes={}, ...)` (`:9708`–`:9709`), пишет `auto_plan`-метаданные (`:9715`–`:9719`) | **Авто-план не заполняет ни `maxes`, ни `one_rep_max`** → `percent_1rm` в таких планах всегда `None` |
| `calibration_ref` | `backend/server.py:9588` | Пишется в каждый `ProgramExercise` авто-плана | **Молча отбрасывается**: `ProgramExercise` имеет `extra="ignore"` (`models.py:100`). Проверено: у сохранённого авто-плана в БД ключа `calibration_ref` нет, как нет и `label` у недели |
| Эндпоинты авто-плана | `backend/server.py:9732` (coach preview), `:9756` (athlete preview), `:9762` (athlete apply) | — | — |

### 1.5 Хранение плана и сессий

| Сущность | Где в коде (file:line) | Что делает сейчас | Чем противоречит целевому ТЗ |
|---|---|---|---|
| `SetScheme` | `backend/models.py:84`–`:96` | `weight` (`:88`), `sets` (`:89`), `reps` (`:90`), `notes` (`:93`), `drop` (`:96`) | Нет `rpe`, нет `rir`, нет `rest`, нет `tempo` |
| `ProgramExercise` | `backend/models.py:99`–`:121` | `target_sets` (`:108`), `target_reps` (строка, `:109`), `target_weight` (`:110`), `weight_type` (`:111`, комментарий `kg \| percent_1rm \| rpe \| bodyweight`), `target_rpe` (`:112`), `rest_seconds` (`:113`), `sets_scheme` (`:115`), `lift_group` (`:116`), `is_accessory` (`:117`), суперсеты (`:119`–`:121`) | `weight_type` объявлен с 4 значениями, но `percent_1rm`/`rpe` не обрабатываются нигде (см. §2) |
| `ProgramDay` / `ProgramWeek` | `backend/models.py:124`, `:133` | День с `is_rest`, неделя с `published` (`:137`) | — |
| `SessionSet` | `backend/models.py:257`–`:263` | `weight`, `sets`, `reps`, `percent_1rm` (`:261`), `notes` | Нет `rpe`/`rir`/`video` |
| `SetLog` | `backend/models.py:266`–`:278` | `weight`, `reps`, `percent_1rm`, `notes`, `done`, `skipped` | **Нет `rpe`** — проверил: `sed -n '257,279p' models.py \| grep -c rpe` → 0. Факт подхода без субъективной тяжести |
| `SessionExercise` | `backend/models.py:281`–`:309` | `sets_scheme`, `plan_sets_scheme` (оригинал из плана), `set_logs` (`:292`), `rest_seconds`, `tonnage`, `status`, `comment`, `edited`, `lift_group`, `is_accessory`, `filled_by`, `coach_confirmed`, суперсеты (`:307`–`:309`) | Нет `weight_type` в сессии — тип веса теряется при старте (см. `_view_exercise`) |
| `WorkoutSession` | `backend/models.py:312`–`:352` | `plan_id` (`:316`, null для `mode="diary"`), `mode`, `status`, `rpe` (уровень тренировки), `difficulty_score`, `exercises`, `version` (`:340`), `stats` (`:349`), `paused` | Наличие `version` есть, но у `diary`-сессий тот же CAS |
| `_build_session_exercises` | `backend/server.py:3364` | Разворачивает `ProgramDay` в упражнения сессии | — |
| `_view_exercise` | `backend/server.py:3328`–`:3354` | Карточка упражнения для UI | `grep` по `weight_type`/`target_rpe` в этом диапазоне → 0 совпадений: **`weight_type` и `target_rpe` не доходят до сессии**. Поэтому UI не может показать «свой вес»/целевой RPE в тренировке |
| `_resolve_sets` | `backend/server.py:3245`–`:3274` | Строит `percent_1rm` через `percent_of(w, slug, orm)` (`:3262`) | `orm` берётся из `plan.one_rep_max` (см. `:3931`, `:4418`) |
| `_expand_set_logs` | `backend/server.py:3276` | Разворачивает схему в плоские `set_logs` с `percent_1rm`, `done`, `skipped` | — |
| `_scheme_from_logs` | `backend/server.py:3300` | Сворачивает логи обратно в группы | — |
| `percent_of` | `backend/seed.py:151`–`:159` | `weight / one_rep_max[slug] * 100`, `None` если нет данных | Ключ — slug; для `maxes`-модели (squat/bench/deadlift) не работает |
| `_est_1rm` | `backend/server.py:3377` | Оценка 1ПМ по Эпли: `w*(1+r/30)`, fallback `w/(pct/100)` | Единственный «измерительный» механизм 1ПМ в коде — оценочный, по факту одного подхода |
| `_est_1rm`-потребители | `_athlete_detailed_stats` `backend/server.py:4969`, `one_rep_max_est` `:5084`–`:5094` (поля `lift`, `planned`, `achieved`, `top_weight`), возврат `:5182` | Раздел «1ПМ» в статистике | Сравнивает план vs факт, но не пишет результат обратно в `plan.maxes` |
| `_session_stats` | `backend/server.py:3490`–`:3544` | Тоннаж (`:3495`–`:3500`), `difficulty` (`:3502`), `duration_sec` (`:3505`–`:3517`), `progress_pct` (`:3519`), `sets_done`/`sets_planned` (`:3522`–`:3523`), `tonnage_planned` (`:3524`), `volume_pct` (`:3525`), `muscle_sets`, `lifts` (`:3542`–`:3543`) | Нет метрик качества калибровки (сколько exposure, разброс) |
| Фиксация статистики на finish | `backend/server.py:4508`; `frozen = _session_stats(s)` `:4521`; запись `stats` `:4529`; CAS + 409 «Тренировка изменилась» `:4536`–`:4544` | `stats` замораживается один раз | Замороженный снимок не пересчитывается при изменении `maxes` — исторические проценты «застыли» |
| `_serialize_session` | `backend/server.py:3598`, `:3601` | `out["stats"] = _session_stats(session)` | — |
| `POST /sessions/start` | `backend/server.py:3848` | Проверки доступа, 409 «одна живая сессия» (`:3901`), `orm = plan.get("one_rep_max")` (`:3931`), `"version": 0` (`:3945`) | При старте фиксируется `one_rep_max` из плана; последующее обновление 1ПМ сессию не меняет |
| `PATCH .../set/{set_index}` | `backend/server.py:4267`; `SetLogReq` `:4246`; CAS/409 `:4371` | Логирование подхода: вес/повторы/`done`/`skipped`; пересчёт `sets_scheme` из логов (`:4324`–`:4325`); при закрытии всех подходов — статус `finished` и заморозка `stats` (`:4355`–`:4367`) | В `SetLogReq` нет `rpe` → по-подходный RPE ввести некуда |
| `PATCH .../exercise/{order}` | `backend/server.py:4137`; CAS/409 `:4231` | Действия по упражнению (`done`/`skip`) | — |
| `PATCH .../exercise/{order}/edit` | `backend/server.py:4391`; `orm` из плана `:4418`; пересчёт `percent_1rm` `:4460`; обновление stats `:4495`; CAS `:4501` | Правка упражнения в сессии | — |

### 1.6 Инфраструктура

| Сущность | Где в коде (file:line) | Что делает сейчас | Чем противоречит целевому ТЗ |
|---|---|---|---|
| Единицы измерения | `backend/models.py:405` (`units: Optional[str]  # kg \| lb`, внутри `UserSettingsReq` `:403`); `backend/server.py:7804` (`if payload.units in ("kg","lb")`), `:7805` (`settings["units"] = payload.units`) | **Write-only**: `grep -rn "\[.units.\]\|settings.get(.units\|\"units\"\]" backend/*.py` → только строка записи `:7805`. Во фронтенде `grep -rn "units" frontend/src` → **0 совпадений**, `updateUserSettings` объявлен (`frontend/src/api.js:219`) и не вызывается нигде | Единиц нет: весь UI хардкодит «кг» (`WorkoutView.js:115`, `:332`, `:548`, `:631`, `:919`; `CoachDiaryBoard.js:1423` `cd-set-unit`) |
| Шаг веса / блины | `backend/server.py:1368` (`_round_2_5`), `:9085` (`_auto_round_weight`), `CalibrationModal.js:127`, `:248` (`step={2.5}`) | Везде 2.5 кг | Инвентаря блинов нет: `grep -rn "plate" backend/*.py \| grep -vi template` → 0 (88 совпадений — ложные, из «template») |
| `weight_type` | `backend/models.py:111` (комментарий: `kg \| percent_1rm \| rpe \| bodyweight`); `backend/server.py:819` (`EXERCISE_WEIGHT_TYPES = ("kg","bodyweight","band","machine_stack","assisted")`); `models.py:40` (комментарий `kg \| bodyweight \| band \| machine_stack`) | Валидация при создании упражнения (`server.py:918`–`:920` отбрасывает неизвестные); бэкфилл при старте (`:12595`–`:12608` — `bodyweight` для `equipment=="bodyweight"`, остальным `kg`) | **Три разных набора значений** в трёх местах. Логика ветвится только на `bodyweight` (`:9098`, `:9312`) и пишет только `bodyweight`/`kg` (`:9582`). `percent_1rm`, `rpe`, `band`, `machine_stack`, `assisted` — мёртвые значения |
| `target_rpe` | `backend/models.py:112`; записывается `backend/server.py:3051` (upsert упражнения плана), `:9999` (ответ калибровки) | Хранится, **но не отображается** в UI тренировки (в `WorkoutView.js` нет `target_rpe`; `PlanRows` показывает только вес/подходы/повторы/%) и не влияет на генерацию авто-плана (`:9572`–`:9589` — поля нет) | Целевой RPE есть в данных, но не в процессе |
| Односторонние упражнения | — | `grep -rin "unilateral\|one_sided" backend/*.py frontend/src` → 0 совпадений | Нет признака «на одну сторону», нет удвоения объёма |
| Видео к подходу | — | `grep -rin "video" backend/*.py frontend/src` → **0 совпадений** | Нет ни поля, ни загрузки |
| Загрузка файлов | `backend/server.py:6525` (`/cardio/parse-photo`), `:6592` (`/cardio/parse-photo-bg`), `:7672` (`/ai/program/parse-file`), `:7725` (`/ai/program/parse-photo`) | Все — in-memory base64 → JSON-ответ; файлы не сохраняются. `StaticFiles`/`app.mount` в `backend/` отсутствуют (`grep` → 0). `photo_ref` — просто строковое поле (`:6023`, `:6210`, `:6410`) | Хранилища вложений нет |
| `rir` | — | `grep -rin "rir" backend/*.py frontend/src` → **1 совпадение**: слово «RIR-автогуляция» внутри промпта `_AI_SYSTEM_GEN` (`backend/server.py:7043`). В `frontend/src` — 0 | RIR отсутствует как данные |
| RPE по подходу | `backend/models.py:266`–`:278` (`SetLog`) | Нет `rpe` (проверено grep → 0) | RPE есть только на уровне упражнения плана (`target_rpe`) и всей тренировки (`WorkoutSession.rpe`), не на подходе |
| Офлайн / PWA | `frontend/public/service-worker.js:8` (`CACHE = "twb-cache-v5"`), `:55` (`if (req.method !== "GET") return;`), `:66` (`if (url.pathname.startsWith("/api")) return;`), `:76`–`:84` (document — network-only, при ошибке 503 с заглушкой), `:89`–`:98` (статика network-first с кэшем) | Кэшируется только оболочка; **API не кэшируется, мутации не перехватываются** | Офлайн-режима нет: без сети нельзя ни прочитать данные, ни сохранить подход |
| Очередь мутаций | `frontend/src/components/WorkoutView.js:848`–`:878` | Очередь **в памяти** (`setLogGuardRef`), сериализует PATCH'и по подходу; при 409 ретрая нет | Перезагрузка страницы теряет несохранённые подходы. `grep -rn "localStorage" WorkoutView.js DateSelector.js CoachDiaryBoard.js` → 0; `indexedDB`/`localforage`/`dexie` в проекте нет |
| Optimistic locking | `backend/models.py:340` (`version`), запись `"version": 0` (`server.py:3945`); CAS+409: `:4231`, `:4371`, `:4501`, `:4544`, `:4643`, `:4672`, `:4703`, `:4742` | При конфликте — 409 с текстом «Конфликт: сессия изменена. Обновите и повторите» | Ретрай есть только у тренерской доски: `CoachDiaryBoard.js:482` (`version_conflict`), `:455`–`:500`. `WorkoutView` ретрая не делает (`:851`–`:878`); `DateSelector.js:790`–`:804` показывает тост «Не удалось сохранить подход» и теряет изменение |
| Idempotency дневника | `backend/server.py:8574`, `:8805`, `:8828`, `:8842` | `client_key` для дневниковых записей; отдельный код `version_conflict` | Механизм есть только у дневника, не у подходов плана |

---

## 2. Чего в коде нет вообще (grep-доказательства)

Команды выполнялись из `/opt/trainwbrain`. Счётчики — количество строк с совпадением.

| Отсутствует | Команда | Результат | Что это значит для ТЗ |
|---|---|---|---|
| `rir` | `grep -rin "rir" backend/*.py frontend/src` | backend **1** (`server.py:7043` — слово внутри промпта), frontend **0** | RIR нельзя ни задать, ни записать |
| `unit`/`units` (конверсия) | `grep -rin "units" frontend/src` → **0**; `grep -rn "\[.units.\]" backend/*.py` → только запись `:7805` | есть только запись в настройки | кг ↔ lb не поддерживается |
| `lb` | `grep -rn "\blb\b" backend/*.py` → **2** (комментарий `models.py:405`, проверка `server.py:7804`); `frontend/src` → **0** | нет | — |
| `video` | `grep -rin "video" backend/*.py frontend/src` | **0 / 0** | Видео к подходу отсутствует полностью |
| `confidence` для калибровки | `grep -rn "confidence" backend/*.py frontend/src` | backend **2** — только OCR кардио (`server.py:6588`, `:6649`); frontend **1** (`Cardio.js:862`) | Уверенности калибровки нет |
| `movement_pattern` | `grep -rin "movement_pattern" backend/*.py frontend/src` | **0 / 0** | Паттерн движения не моделируется |
| `unilateral` / `one_sided` | `grep -rin "unilateral\|one_sided" backend/*.py frontend/src` | **0 / 0** | — |
| `tempo` | `grep -rin "tempo" backend/*.py frontend/src` | backend 0; frontend **4** — ложные (латинские названия костей в `lib/anatomyMap.json`) | Темп не моделируется |
| `warmup`, `readiness` | `grep -rin` | **0 / 0** | Разминки и готовности нет |
| `exposure` (окно наблюдений) | `grep -rin "exposure" backend/*.py frontend/src` | backend **0**; frontend **1** — ложное (`MuscleBody3D.js:550`, `toneMappingExposure`) | Понятия «окно exposures» в коде нет |
| `offline`-очередь | `grep -rin "indexeddb\|localforage\|dexie" frontend/src frontend/public` | **0**; `localStorage` в `WorkoutView.js`/`DateSelector.js`/`CoachDiaryBoard.js` → **0** | Переживания офлайна нет: единственное подключение к SW — `frontend/src/index.js:36` |
| `_CALIBRATION_RULES` | `grep -rn "_CALIBRATION_RULES" backend/` | **1** — само определение `server.py:9821` | Правила процедуры — мёртвый код |
| Статус `superseded` | `grep -rn "superseded" backend/` | **1** — комментарий `models.py:541` | Никогда не присваивается |
| Тесты калибровки | `grep -rn "calibration" backend/tests/` | **0** | Поведение не зафиксировано тестами |
| Фронтовые тесты | `find frontend/src -name "*.test.js"` | **0** файлов | — |
| `StaticFiles` / хранилище файлов | `grep -rn "StaticFiles\|app.mount" backend/*.py` | **0** | Загруженные файлы нигде не живут |

Отдельно: `plate` даёт 88 совпадений в `backend/*.py` (все — подстрока в «template»: `grep -vi template` → 0) и 137 во `frontend/src` (после `grep -vi template` остаётся 11 — все в декоративном `ui/liquid-glass-logo-reveal.jsx`, `plateColor`). Реального инвентаря блинов нет.

---

## 3. Что можно переиспользовать без переделки

| Механизм | Где | Почему годится как есть |
|---|---|---|
| Каталог упражнений + резолвер | `backend/server.py:7837` (`_diary_catalog_list`), `:7848` (`_diary_catalog`), `_resolve_catalog_ex` (используется `:9972`) | Уже умеет «builtin + свои», отдаёт slug/группу/категорию — основа для привязки наблюдений |
| `_est_1rm` (Эпли + fallback по %) | `backend/server.py:3377` | Готовая оценка 1ПМ по факту подхода — можно считать медиану по 2–3 exposures |
| `percent_of` | `backend/seed.py:151`–`:159` | Расчёт `%1ПМ` со `slug → кг` уже есть |
| Подходное логирование `set_logs` + `done/skipped` | `backend/models.py:266`–`:278`; `_expand_set_logs` `:3276`; `_scheme_from_logs` `:3300`; эндпоинт `:4267` | Готовый поток «план → факт по подходам». Остаётся добавить `rpe`/`rir` в `SetLogReq` (`:4246`) и `SetLog` |
| Замороженный снимок статистики | `backend/server.py:4508`–`:4544`; `stats` `models.py:349` | Статистика уже иммутабельна после `finish` — надёжная база для исторических отчётов |
| Тональность/объём/«мышечные сеты» | `backend/server.py:3490`–`:3544` (`tonnage`, `muscle_sets`, `sets_done`/`sets_planned`, `lifts`) | Метрики уже считаются и отдаются в UI |
| «1ПМ: план vs факт» | `_athlete_detailed_stats` `:4969`, `one_rep_max_est` `:5084`–`:5094`, UI `frontend/src/pages/Stats.js:983` | Есть готовое сравнение — можно расширить полем «подтверждено N наблюдениями» |
| Недельная периодизация | `_auto_progress_specs` `:9190`–`:9247` | Готовые `sets/reps/pct/mult` по 3 режимам + разгрузка + поправки на цель/опыт |
| Расчёт веса недели | `_auto_week_weight` `:9427`–`:9448` | Приоритет «калибровка → история → группа» уже реализован; достаточно заменить источник калибровки |
| Каскад стартового веса | `_calibration_start_weight` `:9836`–`:9875` | Три источника (maxes → последняя сессия → среднее по группе) уже есть; hardcoded 20.0 — единственный слабый фолбэк |
| Индикатор актуальности | `CalibrationIndicator.js:13`–`:51` | Устаревание по `calibrated_at` (>28 дней) уже реализовано |
| Оптимистичная блокировка | `WorkoutSession.version` + CAS/409 (`:4231`, `:4371`, `:4501`, `:4544`); ретрай `CoachDiaryBoard.js:455`–`:500` | Рабочий паттерн; нужно распространить ретрай на `WorkoutView`/`DateSelector` |
| Фоновая очередь ИИ | `_ai_start_job` (`server.py:7605`), `getAiJob` / `pollUntilDone` (`frontend/src/pages/AiImport.js:202`–`:231`) | Готовый async-паттерн для длинных расчётов (например, пересчёта калибровочных профилей) |
| Роли «тренер/атлет» | `_assert_coach_of` (`:9965`), `_assert_coach_mode` (`:9962`), ветка «за клиента» в `:9960`–`:9966` | Права уже покрывают сценарий «тренер калибрует за атлета» — не хватает только UI |
| `_round_2_5` | `backend/server.py:1368` | Единая точка округления — сюда добавляется конфигурируемый инкремент |

---

## 4. Риски миграции данных

Фактическое состояние БД (`trainwbrain_db`, read-only):

| Коллекция | Факт |
|---|---|
| `calibration_points` | **1** документ, `status="in_progress"`, `attempts=[]`, `working_weight=null`, `session_id=null`, `plan_id=null` |
| `plans` | 27; `status="active"` — 8, `completed` — 19; с непустым `maxes` — 15 (только `squat/bench/deadlift`); с непустым `one_rep_max` — 15 (slug-ключи); `auto_plan` — 1 |
| `workout_sessions` | 87 документов, все `status="finished"` (активных нет); 80 со `stats`; 84 — с `set_logs`; 36 — `mode="diary"`, **51 — без поля `mode`** (легаси, `mode="plan"` не выставлен ни у одной); 16 — с `percent_1rm` в `sets_scheme` |
| `diary_profile` | 14 документов, **0** с заполненными `maxes` |
| `programs` (шаблоны) | 24, из них 16 с `requires_maxes=true` |
| `exercises` | 29; `weight_type`: `kg` — 25, `bodyweight` — 4 |

### 4.1 Калибровочные точки

1. **Единственный рабочий источник калибровки** — `status="completed"` + `working_weight > 0`, именно его читает `_build_auto_plan` (`server.py:9470`–`:9477`). Любое изменение семантики `status`/`working_weight` сломает авто-план.
2. **Нет сортировки при выборе точки** (`:9470`–`:9477`): при появлении второго `completed` на упражнение выбор становится недетерминированным. Сейчас маскируется тем, что точек нет; в миграции проявится сразу.
3. **Нет уникального индекса** (`backend/seed.py:594`–`:596` — индексы обычные): дубликаты точек на одно упражнение возможны и ничем не ограничены.
4. **`status="superseded"` объявлен, но не используется** (`models.py:541`): старые точки не вытесняются, накапливаются.
5. **`session_id`/`plan_id` всегда `null`** (`models.py:544`–`:545`; заполняются только в `CalibrationPoint(...)` на `:9978`, где их нет): связать прошлые калибровки с тренировками задним числом **нечем**.
6. **`attempts` — единственный след процедуры.** Если новая модель потребует «окно 2–3 exposures», из существующих `attempts` нельзя восстановить, были ли они в разных сессиях: `CalibrationAttempt` (`models.py:503`–`:513`) не имеет ни `session_id`, ни `date`. Есть только `timestamp` (`:513`).
7. **`working_weight` без контекста единиц**: поле просто `float`; `units` пишется в настройки (`:7805`), но нигде не читается — при появлении lb старые числа надо считать кг (по факту UI всегда кг: `WorkoutView.js:115`, `CoachDiaryBoard.js:1423`).

### 4.2 Планы с `maxes` / `one_rep_max`

1. **Два независимых словаря 1ПМ на одном документе** (`models.py:229`–`:230`). Разбивка по 27 планам: 13 — с обоими словарями, 2 — только `maxes`, 2 — только `one_rep_max`, **10 — ни одного** (в т.ч. авто-план). Единого источника истины нет.
2. **`maxes` нельзя обновить**: `PlanMetaReq` (`server.py:2974`) принимает только `name`/`current_week`/`start_date`. Планы «застыли» с максимумами на момент назначения.
3. **`_scale_and_map_weeks` масштабирует только 3 базовых движения** (`:1410`–`:1413`) и только при создании плана (`:1468`–`:1471`). Изоляция не масштабируется никогда.
4. **`one_rep_max` используется для `percent_1rm`** (`:3262`, `:4460`, `:3931`, `:4418`) через `percent_of` (`seed.py:151`), где ключ — slug. Он не связан с `maxes`, поэтому `%1ПМ` и «максимумы» могут противоречить друг другу в одном плане.
5. **Авто-планы не имеют ни того, ни другого**: `_apply_auto_plan` пишет `one_rep_max={}, maxes={}` (`:9708`–`:9709`). У таких планов `percent_1rm` всегда `None`; если миграция начнёт «достраивать» проценты из `maxes`, авто-планы их не получат.
6. **Шаблоны ИИ хранят проценты как килограммы при базе 100** (`:7224`, `:7239`, `:7301`). Для 24 шаблонов (16 с `requires_maxes`) число `70` в `target_weight` означает «70 %», а не «70 кг». Любой пересчёт обязан это учитывать — иначе веса уедут в 100 раз.
7. **`calibration_ref` в планах не сохраняется**: `ProgramExercise` c `extra="ignore"` (`models.py:100`) отбрасывает поле (`server.py:9588`). Проверено на живом авто-плане: ключа нет. Значит, связь «план ↔ калибровка» для существующих планов отсутствует и восстанавливается только эвристикой (по slug + ближайшей дате).

### 4.3 Исторические сессии с `percent_1rm`

1. **16 сессий содержат `percent_1rm` в `sets_scheme`**, 84 — `set_logs` (все 84 — завершённые). Проценты считались против `plan.one_rep_max` (slug) или против базы 100 у ИИ-шаблонов — две разные семантики в одних и тех же полях.
2. **`stats` заморожены на `finish`** (`:4521`, `:4529`): пересчёт процентов задним числом не изменит сохранённый `stats`, но изменит то, что показывает `_resolve_sets` при чтении. Возникнет расхождение «в карточке одно, в статистике другое».
3. **51 сессия без поля `mode`** — легаси-документы. Заполнять `mode` нужно осторожно: `mode="diary"` меняет ветки доступа (`:8189`, `:8828`, `:8842`).
4. **`SessionExercise` не хранит `weight_type`** (проверено: `_view_exercise` `:3328`–`:3354` не отдаёт поле; в моделях сессии его тоже нет). Для прошлых сессий тип веса невосстановим — можно только угадать по каталогу упражнений.
5. **`SetLog` не хранит `rpe`/`rir`** — исторические подходы не имеют субъективной тяжести. Любая новая метрика (например, «RPE-дрейф на калибровочном весе») на старых данных не считается.

### 4.4 Прочее, что заденет миграция

1. **`weight_type` бэкфилл при старте** (`:12595`–`:12608`, базовый блок `:12596`–`:12608`) принудительно ставит `kg` всему, у чего поля нет; `bodyweight` — только при `equipment=="bodyweight"`. Если появится `percent_1rm`/`rpe` как рабочие значения, бэкфилл при следующем рестарте перезапишет/пропустит их некорректно.
2. **Три несовпадающих набора `weight_type`** (`models.py:111` vs `server.py:819` vs `models.py:40`) — валидация (`:918`–`:920`) молча обнуляет неизвестное значение в `None`.
3. **`units` пишется, но не читается** (`:7805`): при вводе lb старые числа останутся в кг без пометки — потребуется явная миграция с флагом.
4. **Шаг 2.5 кг зашит в четырёх местах** (`:1368`, `:9085`, `CalibrationModal.js:127`, `:248`). Переход на конфигурируемый инкремент/блины потребует синхронного изменения всех четырёх, иначе UI и сервер разойдутся в округлении.
5. **`step={2.5}` в модалке калибровки** (`CalibrationModal.js:248`) не даст ввести вес с точностью 1.25 кг даже если сервер научится.
6. **Офлайн-очереди нет** (SW: `:55`, `:66`): при перезагрузке страницы несохранённые подходы теряются. Любая миграция, требующая «дозаписи» подходов, должна учитывать, что клиент может не дослать данные.
7. **Ретрай на 409 реализован только в `CoachDiaryBoard`** (`:482`). После изменения модели сессий конфликты участятся, а `WorkoutView`/`DateSelector` их не переживают (`DateSelector.js:794`–`:801` — тост и потеря изменения).

---

## 5. Что не проверено

| Пункт | Причина |
|---|---|
| Поведение под нагрузкой (реальные 409, конкурентные PATCH) | Аудит статический; сервер не запускался |
| Содержимое `db.workout_sessions` по конкретным `percent_1rm`-значениям | Смотрел только счётчики и наличие поля, не сверял арифметику по каждой сессии |
| `backend/oracle.py` (2 900+ строк) на предмет скрытой калибровочной логики | Вне заявленного скоупа; упоминания `unit` там — про парсинг текста (`_GROUND_UNITS`), не про единицы веса |
| Поведение `db.programs` после «refine» ИИ | Проверено только создание (`:7310`–`:7318`); ветка `replace` не анализировалась детально |
| Мобильные/PWA-сценарии на устройстве | Только чтение `service-worker.js` |
| Полнота обработки 409 во всех экранах | Проверены `WorkoutView`, `DateSelector`, `CoachDiaryBoard`, `CoachLiveSession`; остальные страницы не сканировались |
