# Домен F — «Видео и обратная связь»: аудит

**Дата:** 2026-12-07 · **Роль:** senior product-аналитик (аудит read-only) · **Объект:** `/opt/trainwbrain` (FastAPI `backend/server.py` 12 628 строк, `backend/models.py` 741 строка, React `frontend/src`)
**Метод:** только чтение и `GET`. Мутаций не выполнялось, код не правился, сервисы не перезапускались.
**Метки достоверности:** `[подтверждено]` — проверено командой/файлом; `[предположение]` — вывод из косвенных данных; `[требует проверки]` — не проверяемо без мутирующих вызовов/рантайма.

---

## 0. Итог одной строкой (executive summary)

> **Видео в продукте отсутствует полностью — и как данные, и как API, и как UI, и как инфраструктура хранения.** Это не «частично» и не «в бэклоге»: в коде нет ни одного вхождения `video`/`видео`, ни одного медиа-поля в моделях сессии, ни одного эндпоинта загрузки, ни хранилища объектов, ни разрешений камеры в нативной оболочке.
> При этом **видео к конкретному подходу — заявленная ключевая функция ТЗ владельца** (`docs/calibration/CALIBRATION_SPEC.md:46,1676` — «главный запрос тренеров»). Итог: **P0-разрыв между обещанием продукта и его фактическими возможностями.**
>
> **Второй P0:** канал обратной связи **«тренер → клиент» отсутствует**. Комментарий в продукте однонаправленный (клиент → тренер) и **физически не может нести ответ тренера** — поле одно, автор не хранится.
>
> Ключевая поправка к формулировке лида: **«0 совпадений» — верно только для слова `video`/`видео`.** В коде **есть 4 рабочих multipart-эндпоинта и `UploadFile`** — но все они **транзиентный OCR-разбор изображений для ИИ**, без сохранения байтов. Это важно: транспорт для видео **переиспользуем**, а хранилища — **нет**.

---

## 1. Статус видео: [подтверждено] ОТСУТСТВУЕТ

### 1.1 Лексическое отсутствие (независимая перепроверка)

Выполнено в `/opt/trainwbrain`:

```
$ for q in video видео MediaRecorder getUserMedia "<video" webm mp4 video_ref technique_flag; do
    echo "$q backend=$(grep -rI -F "$q" backend/*.py | wc -l) frontend=$(grep -rI -F "$q" frontend/src/ | wc -l)"
  done
video          backend=0 frontend=0
видео          backend=0 frontend=0
MediaRecorder  backend=0 frontend=0
getUserMedia   backend=0 frontend=0
<video         backend=0 frontend=0
webm           backend=0 frontend=0
mp4            backend=0 frontend=0
video_ref      backend=0 frontend=0
technique_flag backend=0 frontend=0
```

`[подтверждено]` Ни одного вхождения нет ни в бэкенде, ни в `frontend/src`. Отдельно проверены записи с точкой (`.webm`, `.mp4`) — тоже 0.

**Замечание по методу:** у лида было «`grep -rI "video|видео"` = 0». Подтверждаю, но уточняю: этот grep ищет **только слово**. Он **не** доказывает отсутствие медиа-инфраструктуры — её надо проверять отдельно (§1.2–1.4). Именно там нашлось важное.

### 1.2 Список путей OpenAPI: 144 пути, медиа-эндпоинтов нет

Живой бэкенд `127.0.0.1:8000` отвечает на `GET /openapi.json` (код 200, 186 746 байт) — **идентично** снапшоту `/tmp/twb_openapi.json` (сравнение множеств путей: `live-only: []`, `snapshot-only: []`). `[подтверждено]`

```
LIVE paths: 144 ops: 169
snapshot paths: 144
live-only: []   snapshot-only: []
live kw hits (video|media|upload|attach|blob|stream|signed): []
```

144 пути, 169 операций, **0** путей с ключевыми словами медиа/загрузки/подписи ссылок. `[подтверждено]`

### 1.3 Единственный медиа-путь: 4 multipart-эндпоинта — это OCR, не хранение

Найдены **все** `UploadFile`/`File(...)` приложения (вне `backend/.venv`) — ровно 4:

| # | Эндпоинт | Строка | Что делает | Сохраняет байты? |
|---|----------|--------|------------|------------------|
| 1 | `POST /api/cardio/parse-photo` | `server.py:6525` | фото консоли кардио → vision → черновик | **Нет** |
| 2 | `POST /api/cardio/parse-photo-bg` | `server.py:6592` | то же, фоном (`job_id`) | **Нет** |
| 3 | `POST /api/ai/program/parse-file` | `server.py:7673` | .xlsx/.csv/.txt → текст → ИИ | **Нет** |
| 4 | `POST /api/ai/program/parse-photo` | `server.py:7726` | 1–8 фото программы → vision | **Нет** |

Механика всех четырёх (пример `server.py:6525-6561`): `raw = await file.read(max_bytes + 1)` → проверка размера → проверка MIME → `base64.b64encode(raw)` → отправка в LLM → возврат **черновика JSON**. Файл живёт только в памяти запроса. В комментарии кода прямо: *«Черновик не сохраняется»* (`server.py:6528`).

**Белый список MIME — только изображения, видео отклоняется явно** (`server.py:6547-6559`):

```python
mime = (file.content_type or "").lower()
if not mime.startswith("image/"):
    fn = (file.filename or "").lower()
    if fn.endswith((".jpg", ".jpeg")): mime = "image/jpeg"
    ...
    else:
        raise HTTPException(status_code=400, detail="Поддерживаются только изображения (jpg/png/webp/heic)")
```

`[подтверждено]` Любая попытка загрузить `video/mp4` вернёт **400**. Видео технически **невозможно** загрузить даже в «медиа-путь».

Фронтовые вызовы этих 4 эндпоинтов — все через `FormData`, и все — картинки: `api.js:108-121` (AI parse), `api.js:370-392` (cardio photo). `[подтверждено]`

### 1.4 Хранилища нет: ни объектного, ни файлового, ни статики

| Проверка | Команда/файл | Результат |
|---|---|---|
| `boto3`/`botocore`/`minio`/`cloudinary` в коде | `grep -rI -E "boto3\|minio\|s3client\|AmazonS3" backend/*.py` | **0** (только в `.venv`) `[подтверждено]` |
| `boto3` в зависимостях | `backend/requirements.txt:12` | **есть** `boto3==1.43.39` — но импортируется **0 раз** в `backend/*.py` `[подтверждено]` |
| `StaticFiles` / `app.mount` / `/uploads` / `/media` | `grep -n "StaticFiles\|app.mount\|/uploads\|/media" backend/server.py` | **0** `[подтверждено]` |
| Запись байтов на диск (`open(...,"wb")`, `NamedTemporaryFile`, `shutil.copy`, `os.makedirs`) | `grep -rn` по `server.py` | **0** `[подтверждено]` |
| Ключи хранилища в окружении | `backend/.env` — список ключей | **нет** ни `S3_*`, ни `AWS_*`, ни `GCS_*`, ни `STORAGE_*` `[подтверждено]` |
| Индексы TTL (`expireAfterSeconds`) | `grep -rn "expireAfterSeconds" backend/*.py` | **3**, и все не про медиа: `auth.py:226`, `seed.py:548` (сессии), `server.py:12585` (оракул) `[подтверждено]` |

**Вывод:** `boto3` лежит в requirements «на всякий случай» (мёртвая зависимость), инфраструктуры хранения нет вообще.
Единственное «медиа на выдачу» — прокси аватара Telegram: `GET /api/telegram/avatar/{user_id}/file` (`server.py:755`), который **стримит из Telegram**, а не из своего хранилища. `[подтверждено]`

### 1.5 Нативная оболочка: разрешений камеры/микрофона НЕТ

| Проверка | Результат |
|---|---|
| `NSCameraUsageDescription` / `NSMicrophoneUsageDescription` / `NSPhotoLibraryUsageDescription` во всём репозитории | **0** (grep по `*.plist`, `*.json`, `*.xml`; exit code 1) `[подтверждено]` |
| `frontend/ios/App/App/Info.plist` — любые `*UsageDescription` | **0** `[подтверждено]` |
| `frontend/capacitor.config.json` — плагины | только `SplashScreen`; **ни Camera, ни Media** `[подтверждено]` |
| `frontend/package.json` — `camera\|player\|media\|recorder` | **0 совпадений** `[подтверждено]` |
| `frontend/ios/App/Podfile` — `camera\|media\|player` | **0** `[подтверждено]` |

`[подтверждено]` Даже если завтра написать `<input type="file" capture>` — в iOS-сборке приложение **не получит доступ к камере** без `NSCameraUsageDescription` (iOS убивает процесс при попытке доступа). Это отдельный пункт работ, который часто забывают.

### 1.6 В моделях нет ни одного медиа-поля

Полный перебор `backend/models.py` (741 строка, 76 схем в OpenAPI) на `video|media|attach|photo|image|file|audio|storage|blob|mime|upload` даёт **12 совпадений — и все ложные**: `level` (совпало с `advanced`), `source_input: "quick|text|photo"` (`models.py:333,438`), `experience` (`:462,478`), `CARDIO_SOURCES` (`:628`), `photo_ref` (`:651,676,685`).

- `photo_ref` — **единственное** медиа-поле в продукте (`models.py:651`, кардио). Семантика: «ссылка на фото консоли». **Но ссылку некуда положить — хранилища нет**, поэтому поле фактически мёртвое: `[предположение]` пишется только если клиент пришлёт строку сам (`server.py:6210`, `:6410`).
- В `SetLog` (`models.py:266-279`), `SessionExercise` (`:281-310`), `WorkoutSession` (`:312-352`) — **медиа-полей нет ни одного**. `[подтверждено]`
- Схемы OpenAPI: единственные медиа-подобные — 4 автогенерированных `Body_*parse_photo*` + `CardioCreateReq.duration_sec`. В `SessionExercise`/`SetLog`/`WorkoutSession` медиа-свойств нет. `[подтверждено]`

### 1.7 Спецификация уже предусматривала видео — и её не реализовали

Важная находка для приоритизации: **дизайн видео уже описан в документах**, но не в коде:

- `docs/calibration/CALIBRATION_SPEC.md:46` — **Д-13**: *«Видео — отдельная фаза (V1), не блокирует MVP. В модели сразу есть `video_ref`, `technique_flag`»*.
- `docs/calibration/CALIBRATION_SPEC.md:929` — поле `video_ref: str|NULL — ключ объекта в хранилище (V1)` в модели `PerformedSet`.
- `docs/calibration/CALIBRATION_SPEC.md:1055` — расширение существующего `PUT /sessions/{id}/exercises/{order}/sets/{i}` телом с `video_ref`.
- `docs/calibration/CALIBRATION_SPEC.md:1676` — **V2-1**: *«Видео к подходу: загрузка, привязка, просмотр тренером, `technique_flag` из разбора — **главный запрос тренеров**»*.
- `docs/calibration/AS_IS_AUDIT.md:149,169` — зафиксировано: `grep -rin "video"` → **0**, «Видео к подходу отсутствует полностью».
- `PLAN_COACH_WORKFLOW.md:258` — **P2-1**: *«Прикрепление видео к упражнению — отсутствует полностью»*; `:261` — *«Все четыре загрузки файлов — только изображения… все отклоняют не-изображения»*.

`[подтверждено]` Оценка `PLAN_COACH_WORKFLOW.md:261` **совпадает** с моей независимой проверкой (§1.3). Расхождений нет.

**Вывод по §1:** статус видео — **[подтверждено] отсутствует полностью**: нет поля, нет API, нет хранилища, нет UI, нет разрешений ОС, нет библиотеки записи. При этом в ТЗ это **заявленная ключевая функция**, а в документах — **«главный запрос тренеров»**. Разрыв между обещанием и продуктом → **P0**.

---

## 2. Требуемая модель данных и API для видео

### 2.1 Принцип привязки: видео принадлежит ПОДХОДУ, а не тренировке

Ключевое проектное решение: якорь — **`session_id` + `exercise_order` + `set_index`**, потому что:
- `WorkoutSession.id` — UUID, стабилен (`models.py:315`); `SessionExercise.order` — стабильный индекс упражнения в сессии (`models.py:283`, используется как ключ во всех PATCH: `server.py:4137,4267,4391`);
- `SetLog` уже разворачивается по подходам и индексируется позиционно (`models.py:292`, `server.py:3288-3300` `_expand_set_logs`) — `set_index` **уже существует** как адресуемая сущность в `PATCH .../set/{set_index}` (`server.py:4267`);
- `plan_id`/`week_index`/`day_index` дублируются **денормализованно** — чтобы тренер мог строить выборки «все видео по неделе» без джойна, и чтобы видео не «отвязывалось» при смене плана. `WorkoutSession` уже хранит эти поля (`models.py:317-319`).

**Почему не вешать видео на `SetLog` напрямую:** `set_logs` — вложенный массив внутри `SessionExercise` внутри `WorkoutSession`. Один документ Mongo с видео-метаданными на каждый подход = рост документа + риск лимита 16 МБ + невозможность TTL-удаления per-video. Видео — **отдельная коллекция**, а в `SetLog` — только лёгкий указатель.

### 2.2 Коллекция `exercise_videos` (новая)

| Поле | Тип | Назначение | Обязательное |
|---|---|---|---|
| `id` | str (UUID) | PK | да |
| `athlete_telegram_id` | int | владелец; **основа всех ACL-проверок** | да |
| `session_id` | str | FK → `WorkoutSession.id` | да |
| `exercise_order` | int | FK → `SessionExercise.order` | да |
| `set_index` | int \| null | номер подхода; `null` = «видео к упражнению целиком» | да (nullable) |
| `plan_id` | str \| null | денормализация для выборок тренера | да (nullable) |
| `week_index` / `day_index` | int \| null | денормализация для «видео за неделю N» | нет |
| `storage_key` | str | ключ объекта в S3-совместимом хранилище (**не URL!**) | да |
| `storage_backend` | str | `s3` \| `gcs` \| `local` — на будущее | да |
| `mime` | str | `video/mp4` \| `video/webm` \| `video/quicktime` | да |
| `size_bytes` | int | фактический размер | да |
| `duration_sec` | float | длительность (проверять на сервере!) | да |
| `width` / `height` | int \| null | для превью/поворота | нет |
| `status` | str | `queued \| uploading \| ready \| failed \| deleted` | да |
| `source` | str | `camera` \| `gallery` \| `offline_queue` | да |
| `client_upload_id` | str \| null | **идемпотентность** офлайн-реплея (аналог `client_key`) | нет |
| `consent_at` | datetime \| null | когда клиент дал согласие на обработку видео | да |
| `consent_version` | str \| null | версия текста согласия (аудит) | да |
| `retention_until` | datetime | до какого момента хранить; основа TTL | да |
| `deleted_at` | datetime \| null | soft-delete (клиент удалил) | нет |
| `viewed_by_coach_at` | datetime \| null | **«просмотрено тренером»** — ядро петли ОС | нет |
| `coach_comment` | str \| null | ответ тренера **к этому видео** | нет |
| `coach_comment_at` | datetime \| null | когда ответил | нет |
| `technique_flag` | str \| null | `ok \| broken \| pain` — ручной или из ИИ | нет |
| `created_at` / `uploaded_at` | datetime | метаданные | да |

**Почему `storage_key`, а не `video_url`:** presigned URL истекает (минуты), хранить его бессмысленно; ключ объекта — стабилен, а URL выдаётся по запросу с проверкой прав (§2.4). Это же прямо зафиксировано в спецификации: `video_ref` = «ключ объекта в хранилище» (`CALIBRATION_SPEC.md:929`).

**Индексы:**
```js
db.exercise_videos.create_index([("session_id",1),("exercise_order",1),("set_index",1)])
db.exercise_videos.create_index([("athlete_telegram_id",1),("created_at",-1)])
db.exercise_videos.create_index([("athlete_telegram_id",1),("status",1),("viewed_by_coach_at",1)])  // очередь "не просмотрено"
db.exercise_videos.create_index([("retention_until",1)], {expireAfterSeconds:0})                      // TTL
db.exercise_videos.create_index("client_upload_id", {unique:true, sparse:true})                       // идемпотентность
```

### 2.3 Эндпоинты (вставлять рядом с `server.py:4267`, блок `PATCH .../set/{set_index}`)

| Метод | Путь | Назначение |
|---|---|---|
| `POST` | `/api/sessions/{session_id}/exercise/{order}/set/{set_index}/video/init` | создать запись `status=queued`, вернуть `{video_id, upload_url (presigned PUT), storage_key, expires_in}` |
| `POST` | `/api/sessions/{session_id}/exercise/{order}/set/{set_index}/video/confirm` | клиент сообщил «загрузил»; сервер **проверяет HEAD объекта** (size/mime/duration) → `status=ready` |
| `GET` | `/api/sessions/{session_id}/videos` | список видео сессии (клиент — свои; тренер — подопечного) |
| `GET` | `/api/videos/{video_id}/url` | presigned GET, TTL 5–15 мин, **с проверкой прав на каждый вызов** |
| `DELETE` | `/api/videos/{video_id}` | soft-delete: `deleted_at`, `status=deleted`, объект удаляется воркером |
| `PATCH` | `/api/videos/{video_id}/review` | **ответ тренера**: `{coach_comment, technique_flag, viewed_at}` → закрывает петлю ОС |
| `GET` | `/api/coach/{coach_id}/videos/pending` | **очередь тренера**: видео `status=ready AND viewed_by_coach_at IS NULL`, сортировка по дате |

**Права (переиспользовать существующие хелперы, не изобретать):**

| Кто | Что может | Проверка |
|---|---|---|
| Клиент-владелец | init/confirm/list/delete | `_assert_session_actor(current, s, "athlete", None)` (`server.py:1985`) — уже возвращает владельцу и его тренеру |
| Тренер подопечного | list/url/review; **не может** удалять | `_assert_coach_of(coach_id, athlete)` (`server.py:1898`) + `_assert_coach_mode` |
| Админ | только метаданные и аудит, **не контент** | `_assert_admin` (`server.py:2200`) — сейчас **админ не имеет доступа к сессиям** (`_assert_session_read`, `server.py:1967-1975`, пускает только владельца и тренера). Это осознанно — сохранить и для видео |

**Критично:** presigned URL выдавать **только** после проверки прав в БД. Нельзя делать предсказуемые пути вида `/uploads/{video_id}.mp4` — это IDOR (сравни: в коде уже есть осознанная защита от IDOR в `coach_clients`, `server.py:1993-1995`).

### 2.4 Лимиты, сжатие, офлайн, приватность

| Аспект | Значение | Обоснование |
|---|---|---|
| Длительность | **30–60 с** (жёсткий cap 60 с; сервер проверяет `duration_sec` из ffprobe, не верит клиенту) | техника видна за 1 подход; 60 с ≈ 8–15 МБ при 2–3 Мбит/с |
| Размер | **100 МБ** максимум (типичный файл 10–25 МБ) | текущий медиа-код уже режет 8 МБ для фото (`server.py:6533`) — механизм копируется |
| Форматы | вход: `video/mp4`, `video/webm`, `video/quicktime`; **канонизация в mp4/h264 на сервере** | iOS даёт .mov/HEVC — без транскода тренер не откроет |
| Сжатие на клиенте | MediaRecorder `videoBitsPerSecond: 1.5–2.5 Мбит/с` + `maxDuration: 60`; для галереи — canvas+WebCodecs или транскод на сервере | нативный `<input capture>` не сжимает → 60 с в 4K = 300 МБ |
| Офлайн-очередь | `IndexedDB` (Blob) + `client_upload_id`; на реконнекте — replay в порядке создания | **инфраструктуры нет**: `service-worker.js` не имеет queue, `package.json` без idb (проверено: `grep -i "queue\|offline\|sync" frontend/public/service-worker.js` — только `OFFLINE_HTML`-заглушка) `[подтверждено]` |
| Согласие | `consent_at` + `consent_version` при **первой** записи; отдельный экран | в коде согласий **нет вообще**: `grep -i "consent\|согласи" backend/*.py frontend/src` = 4 ложных совпадения (Google OAuth consent screen) `[подтверждено]` |
| Срок хранения | **дефолт 90 дней** → `retention_until`; TTL-индекс удаляет запись, воркер удаляет объект | сейчас TTL есть только для `user_sessions`/`oracle_answers` — шаблон готов (`server.py:12585`) |
| Удаление | soft-delete сразу; объект — воркером ≤ 24 ч; клиент может удалить в любой момент | право на удаление — требование приватности для видео тела |
| Шифрование | SSE на бакете (S3-SSE) + TLS | `[предположение]` для продакшена |

### 2.5 Куда встраивается в существующую схему (точки крепления)

```
WorkoutSession (models.py:312)
├── id / plan_id / week_index / day_index / athlete_telegram_id   ← денормализуется в видео
└── exercises[] : SessionExercise (models.py:281)
    ├── order                                                   ← exercise_order видео
    └── set_logs[] : SetLog (models.py:266)                      ← set_index видео
                                    └── video_ids: List[str]  ← ДОБАВИТЬ (обратный указатель, лёгкий)
```

В `SetLog` (`models.py:266-279`) добавить **одно** поле — `video_ids: List[str] = []`. Оно не заменяет коллекцию, а даёт быстрый рендер карточки без запроса. В `SessionExercise` (`models.py:281`) — `video_count: int = 0` для бейджа на карточке.

**UI-точки вставки (точные):**
- Клиент: `WorkoutView.js` — карточка упражнения, блок `SetList` (`WorkoutView.js:477`), рядом с `onDone`/`onSkip` каждого подхода. Кнопка «🎥 Записать подход» + превью `<video>`.
- Клиент: `SessionDetail.js:143` — в строке факта (`session-ex-compact`), бейдж «есть видео».
- Тренер: `CoachLiveSession.js:475` — `<WorkoutView mode="coach">`, видео-иконки рядом с подходами + клик → плеер.
- Тренер: `CoachDiaryBoard.js:1504-1517` — уже есть блок «Заметка к упражнению»; туда же — превью видео и поле ответа.
- Тренер: `Coach.js:208-217` — очередь «ждут ответа» (сейчас там только `live_status`).

---

## 3. Петля обратной связи: что есть и где разрывы

### 3.1 Схема полного цикла с видео и разрывы

```
КЛИЕНТ                                      ТРЕНЕР
  │
  │ 1. записал видео к подходу               ✗ ЗВЕНО 1 ОТСУТСТВУЕТ (нет записи/загрузки)
  │ 2. прикрепил к подходу                   ✗ ЗВЕНО 2 ОТСУТСТВУЕТ (нет модели/API)
  │ 3. написал комментарий                   ✓ ЕСТЬ (SessionExercise.comment, models.py:296)
  │ 4. нажал «Завершить»                     ✓ ЕСТЬ (server.py:4508)
  │                                          │
  │                                          ├─ 5. получил уведомление
  │                                          │    ~ ЧАСТИЧНО: WebSocket есть, Telegram — нет
  │                                          │    (bot-токен пуст, см. §3.4)
  │                                          ├─ 6. увидел видео в очереди
  │                                          │    ✗ ЗВЕНО 6 ОТСУТСТВУЕТ (очереди нет)
  │                                          ├─ 7. посмотрел, отметил «просмотрено»
  │                                          │    ✗ ЗВЕНО 7 ОТСУТСТВУЕТ (нет viewed_at)
  │ 9. получил ответ                         ├─ 8. ответил комментарием к таймкоду
  │    ✗ ЗВЕНО 9 ОТСУТСТВУЕТ                 │    ✗ ЗВЕНО 8 ОТСУТСТВУЕТ (нет канала)
  │    (нет поля, нет push, нет UI)          │
  │ 10. тренер скорректировал план            ✓ ЕСТЬ (CoachPlanEditor) — но БЕЗ связи с ОС
  │ 11. клиент узнал об изменении плана       ~ ЧАСТИЧНО (только WebSocket, если открыт)
  ▼
```

### 3.2 (а) Комментарий клиента — ЕСТЬ, но однонаправленный [подтверждено]

Поле: `models.py:296`
```python
comment: Optional[str] = None    # комментарий спортсмена для тренера (виден тренеру)
```
Комментарий в коде называется **«комментарий спортсмена для тренера»** — авторство зашито в семантику поля.

**Кто может писать:** `PATCH /api/sessions/{session_id}/exercise/{order}/edit` (`server.py:4391`), поле `comment` (`server.py:4483-4485`, лимит 500 символов). Права: `_assert_session_actor` → **и спортсмен, и тренер**. То есть технически тренер **может** записать текст в это же поле.

**Но это не канал «тренер → клиент»**, и вот почему (это ключевой вывод):
1. **Поле одно на двоих.** Если тренер напишет ответ, он **затрёт** комментарий клиента (PATCH перезаписывает `target["comment"]`, `server.py:4485`). Автор не хранится — нет `comment_by`, нет `comment_author_role`, нет `updated_at` у комментария.
2. **UI прямо говорит клиенту, что это его поле — тренеру:** `WorkoutView.js:664-673`
   ```jsx
   placeholder="Например: последняя серия далась тяжело, потягивало плечо…"
   ...
   <Check size={12} strokeWidth={3} /> Виден вашему тренеру
   ```
3. **Клиент не отличит ответ тренера от своего текста.** Рендер — `WorkoutView.js:561-568`, заголовок нейтральный «Заметки» (`:565`); `SessionDetail.js:143` — `<small className="session-ex-comment">{exercise.comment}</small>`. Признака авторства нет ни в одном месте.

`[подтверждено]` Отдельного поля «комментарий тренера клиенту» **нет**. Единственный способ тренеру что-то передать через это поле — молча перезаписать текст клиента. Это **потеря данных**, а не канал связи.

### 3.3 (б) Второй, скрытый разрыв: заметки тренера в плане НЕ доходят до клиента [подтверждено]

Это находка сверх брифа и она важнее, чем кажется:

- Тренер пишет заметку к упражнению плана: `CoachPlanEditor.js:191` — `<textarea ... placeholder="Комментарий для спортсмена" />`. Плейсхолдер **обещает**, что спортсмен это увидит.
- Бэкенд сохраняет это в `ProgramExercise.notes` (`models.py:114`), через `PlanExerciseReq.notes` (`server.py:3053`).
- Бэкенд **честно отдаёт** заметку клиенту: `server.py:3264-3267` — *«Комментарий тренера к группе подходов… попадает в историю/карточку тренировки»*, `row["notes"] = note[:500]`.
- **А фронт клиента её не рендерит.** `grep -c "notes" frontend/src/components/WorkoutView.js` → **0**. `PlanRows` (`WorkoutView.js:323-351`) выводит вес (`:332`), схему (`:339`), `%1RM` (`:341`), дроп-сет (`:352`) — **и ничего про `notes`**.

`[подтверждено]` Тренер пишет наставление → оно едет по API → и **молча выбрасывается на клиенте**. Это разрыв уже существующей функциональности (данные есть, UI нет), то есть **дешёвый фикс с высоким эффектом**.

### 3.4 (в) Канал «тренер → клиент» вне приложения — сломан [подтверждено]

Единственный путь «тренер → клиент» — Telegram:

| Звено | Факт | Файл:строка |
|---|---|---|
| Тренер уведомляется о завершении | функция есть | `notifications.py:251` `notify_coach_on_workout_complete` |
| Вызывается при finish | да | `server.py:4579` |
| **Но токен бота пуст** | `TELEGRAM_BOT_TOKEN=""` (длина 2 = две кавычки) | `backend/.env` `[подтверждено]` |
| → `send_message` возвращает `False` | `if not TELEGRAM_BOT_TOKEN: return False` | `telegram_bot.py:38-41` |
| Текст уведомления **не содержит** ни комментария, ни ссылки на разбор | *«Клиент завершил тренировку… Можешь посмотреть результаты в приложении»* | `telegram_bot.py:143-147` |
| Для дневниковых сессий `plan_id = null` → уведомление не уходит вовсе | `if not plan_id: return False` | `notifications.py:269-271` |

`[подтверждено]` Канал «тренер → клиент» вне приложения **не работает**: токена нет, а текст всё равно не несёт обратной связи. `[предположение]` В проде токен может быть задан через окружение — тогда Telegram-сообщения тренеру пойдут, но **ответ клиенту всё равно невозможен**: в приложении нет формы, а бот не принимает сообщения (`telegram_bot.py` — только `send_*`, нет polling/webhook приёма).

### 3.5 (г) «Прочитано / отвечено / кому нужен ответ» — НЕТ [подтверждено]

```
$ grep -n -i -E "read_at|viewed_at|is_read|unread|answered|replied|needs_reply|awaiting" backend/models.py
   → 0 совпадений
$ grep -n -i -E "read_at|is_read|unread|coach_viewed|viewed_at" backend/server.py
   → 0 совпадений
$ grep -rn -i -E "unread|is_read|read_at|needs_reply|awaiting|pending_reply" frontend/src/
   → 0 совпадений
```

`[подтверждено]` Ни одного поля статуса. Следствие: тренер **не может узнать**, что клиент что-то написал, и клиент **не может узнать**, что тренер прочитал. Единственный «статус» в системе — `filled_by`/`coach_confirmed` (`models.py:302-305,342-344`), но это про **выполнение**, не про обратную связь.

**Отдельно:** `coach_confirmed` — самая близкая к «ответу тренера» механика. Но **у неё нет UI вызова**: эндпоинты `POST /api/sessions/{id}/confirm` (`server.py:4683`) и `PATCH .../exercise/{order}/confirm` (`server.py:4711`) существуют в OpenAPI, но `grep -c -i "confirm" frontend/src/api.js` = **0** — фронт их **не вызывает**. `[подтверждено]` Мёртвый API.

### 3.6 (д) Изменение плана и что видит клиент [подтверждено]

- Правка плана: `CoachPlanEditor.js` (744 строки) — **есть**.
- Уведомление через WebSocket: `server.py:3079-3080, 3099-3100, 3223-3224` — `plan.updated` в комнату `plan:{id}` **и** в `user:{atgid}`.
- **Но клиент это событие почти не обрабатывает:** `DateSelector.js:650-654`
  ```js
  } else if (t.startsWith('plan') || t.startsWith('week') || t.startsWith('training_days')) {
    reloadPlan(); refreshProgress();
    if (t === 'plan.published') toast.message('Тренер открыл вам программу 💪');
  }
  ```
  Обрабатывается **только** `plan.published`. На `plan.updated` — тихий `reloadPlan()` **без уведомления**. `[подтверждено]`
- **И главное:** уведомления живут **только в WebSocket**. `useRealtime` подключён на 4 экранах (`CoachClient.js:142`, `CoachLiveSession.js:142`, `CoachDiaryBoard.js:740`, `DateSelector.js:657`). Если приложение закрыто — **событие теряется навсегда**: постоянного хранилища уведомлений нет (`db.notifications` — 0 вхождений; есть только `db.notification_settings` и `notification_log` для дедупликации напоминаний). `[подтверждено]`
- **Диффа плана нет:** `plan_sets_scheme` (`models.py:291`) — это «план vs факт» **внутри одной сессии**; сравнения «план вчера vs план сегодня» и баннера «что изменил тренер» нет. `[подтверждено]`

### 3.7 Что клиент может сообщить о боли/травме [подтверждено]

| Путь | Есть? | Детали |
|---|---|---|
| Комментарий-текст к упражнению | **да** | `models.py:296`, лимит 500. Плейсхолдер прямо подсказывает про боль: *«потягивало плечо…»* (`WorkoutView.js:665`) |
| Профиль «Травмы/ограничения» | **да, но только через ИИ-анкету** | `models.py:480` `injuries: List[str]`; пишется `server.py:8755-8756`; **в `frontend/src` поле `injuries` не редактируется нигде** (`grep -rn "injuries" frontend/src/` → 0) — только через `/diary/profile` (ИИ-разбор) |
| Структурированный флаг «боль в подходе» | **нет** | `quality_flags`/`technique_broken` в спецификации есть (`CALIBRATION_SPEC.md:929`), в коде — **0** |
| Чипы быстрой обратной связи (`light/normal/heavy/failed`) | **нет** | в `SetLog` только `notes`/`done`/`skipped` (`models.py:266-279`) |
| Вопрос тренеру | **нет канала** | см. §3.4 |
| ИИ-чат «Оракул» | **есть, но это НЕ тренер** | `/api/oracle/chat` (`server.py:10845`), `/api/diary/agent/chat` (`server.py:11581`), `/api/gpt/chat` — все LLM. **Явно отделяю: это самообслуживание, не связь с тренером** |
| Внутренние алерты ИИ | **есть** | `_DIARY_WEEKLY_SYSTEM` упоминает травмы (`server.py:11412`), но это генерация советов, не эскалация тренеру |

**Итог:** клиент может **написать текст в свободной форме**, и он даже попадёт в БД. Но: нет статуса, нет уведомления тренеру, нет выделения «болит» среди 500 символов, нет гарантии, что тренер это увидит. Для сценария «клиент сообщает о боли» — **неприемлемо** (это про здоровье).

---

## 4. UX разбора для тренера: сколько шагов до ответа

### 4.1 Замер пути «узнал → открыл → увидел → ответил»

| # | Шаг | Экран / файл | Статус |
|---|---|---|---|
| 1 | Узнать, что клиент закончил | `Coach.js:208-217` — бейдж `live_status === 'completed'` → «✓ Завершил» | ✓ есть, но требует, чтобы WS был открыт |
| 2 | Открыть клиента | `Coach.js:191` `navigate('/coach/${id}')` → `CoachClient.js:342` | ✓ 1 тап |
| 3 | Найти тренировку | `CoachClient.js` — отдельного «последняя тренировка» нет; только «Статистика» (`:453`) и «Тренировка вживую» (`:410`) | ⚠ **2–3 тапа**: `CoachClient` → «Статистика» (`Stats.js:1235`) → `RecentSessionsTile` (`Stats.js:579`) → `/stats/session/{id}` (`Stats.js:1222`) |
| 4 | Увидеть комментарий клиента | `SessionDetail.js:143` — `<small className="session-ex-comment">` в строке факта | ⚠ есть, но **мелким серым текстом** без выделения и без бейджа «есть комментарий» |
| 5 | Ответить | — | **✗ НЕВОЗМОЖНО**: на `SessionDetail` **0** `<input>`/`<textarea>` (`grep -c "<input\|<textarea\|contentEditable" SessionDetail.js` → **0**) |
| 6 | Скорректировать план | `CoachClient.js:648` → `CoachPlanEditor.js` | ✓ есть, но **отдельный маршрут, не связан с замечанием** |

**Итог: 4–6 тапов до того, чтобы УВИДЕТЬ. Ответить — нельзя вообще.**

### 4.2 Очередь «ждут ответа» — НЕТ [подтверждено]

```
$ grep -rn -i "ждёт ответ|ждут ответ|ожидают|на проверк|unread|непрочитан" frontend/src/ backend/*.py
   → 0 совпадений по существу
```

Что есть вместо очереди:
- `Coach.js` — список клиентов со `live_status` (`idle｜on_workout｜completed｜skipped`) + `last_workout_at`. Это **«кто тренируется»**, не «кто ждёт ответа».
- `CoachDiaryBoard.js` — самый близкий к «разбору» экран: 1612 строк, автосохранение, блок «Заметка к упражнению» (`:1504-1517`) с `textarea` (`:1513`). Но: (1) только для `mode="diary"`, (2) заметка **пишется**, а не **отвечает** на клиентскую, (3) `sessionToDraft` подставляет `notes: ex.comment || ex.notes || ""` (`:126`) — то есть **смешивает** комментарий клиента и заметку тренера в одно поле. Это подтверждает §3.2: одна строка на двоих.

`[подтверждено]` Сводного экрана «разбор присланного» нет. Тренер должен помнить, кого он не проверил.

### 4.3 Что это значит для бизнеса

Онлайн-коучинг продаёт **внимание тренера**. Сейчас:
- тренер не знает, что клиент что-то написал (нет уведомления, нет статуса);
- добравшись — видит серую строку в отчёте;
- ответить не может;
- значит, обратная связь уходит в WhatsApp/Telegram вручную → **цикл рвётся, ценность подписки не подтверждается**, клиент не видит, за что платит.

---

## 5. Таблица пробелов

| id | Сценарий | Шаги тренера | Статус | Пробел | Риск | Что добавить | Приоритет |
|----|----------|--------------|--------|--------|------|--------------|-----------|
| **F-1** | **Видео к подходу (ключевая функция ТЗ)** | — | **нет ничего** | Нет модели, API, хранилища, UI, разрешений ОС | **Критический.** Продукт обещает то, чего нет. Тренер не может оценить технику → главная причина оттока тренеров | Коллекция `exercise_videos` + S3/minio + 6 эндпоинтов + запись в `WorkoutView`/`SetList` + плеер у тренера | **P0** |
| **F-2** | **Ответ тренера клиенту** | 4–6 тапов до просмотра, ответить нельзя | **нет канала** | `comment` одно поле на двоих, автор не хранится; ответ затирает текст клиента; Textarea на `SessionDetail` отсутствует | **Критический.** Петля ОС разорвана → ценность подписки не доказана | Новая коллекция `feedback_threads` ИЛИ `comment_by` + отдельный `coach_comment`; `PATCH /api/videos|sessions/.../review`; UI ответа у тренера, отображение у клиента с бейджем «Тренер» | **P0** |
| **F-3** | **Заметка тренера к упражнению плана** | 1 шаг (пишет уже сейчас) | **пишется, но не показывается** | `ProgramExercise.notes` (`models.py:114`) отдаётся API (`server.py:3264`), но `WorkoutView.PlanRows` (`:323-351`) её не рендерит (`grep -c notes` → 0) | **Высокий.** Тренер уверен, что клиент видит наставление (плейсхолдер `CoachPlanEditor.js:191` так и говорит). Данные есть — теряются в UI | 3 строки в `PlanRows`: вывод `s.notes` | **P1** (дешёвый фикс) |
| **F-4** | **«Прочитано / отвечено / кому нужен ответ»** | — | **нет** | 0 полей статуса в моделях, 0 в API, 0 во фронте; очередь тренера отсутствует | **Высокий.** Тренер работает «слепо», клиент не знает, услышали ли его | `viewed_by_coach_at` + `coach_comment_at`; `GET /api/coach/{id}/videos/pending`; бейдж «ждёт ответа» в `Coach.js` | **P0** (вместе с F-2) |
| **F-5** | **Уведомление клиента об ответе/изменении** | — | **частично** (только WS) | Уведомления живут в WebSocket; при закрытом приложении **теряются навсегда**. `plan.updated` не показывает toast (`DateSelector.js:650-654`). Telegram-токен пуст (`telegram_bot.py:38-41`) | **Высокий.** Клиент не узнаёт, что тренер отреагировал | Коллекция `notifications` + `GET /api/notifications/inbox` + `PATCH .../read`; toast на `plan.updated` | **P1** |
| **F-6** | **Флаг «боль / травма» в подходе** | — | **нет** | `quality_flags`/`technique_broken`/чипы `light/normal/heavy` — есть в спеке (`CALIBRATION_SPEC.md:929`), в коде 0. `injuries` (`models.py:480`) не редактируется во фронте (0) | **Высокий (здоровье).** Боль клиента тонет в 500 символах свободного текста | Чипы в `SetList`: «болит / тяжело / нормально» + обязательный алерт тренеру при `pain` | **P1** |
| **F-7** | **Мёртвый API подтверждения** | — | **есть API, нет UI** | `POST /sessions/{id}/confirm` (`server.py:4683`), `PATCH .../confirm` (`server.py:4711`), `session.confirmed` обрабатывается (`DateSelector.js:640-643`), но `grep -c confirm frontend/src/api.js` = 0 | **Средний.** Функция «тренер подтвердил» не вызывается никогда → иллюзия контроля | Кнопка «Подтвердить» в `CoachLiveSession`/`SessionDetail` | **P2** |
| **F-8** | **Сводный экран разбора** | 4–6 тапов; очередь отсутствует | **нет** | `CoachDiaryBoard` — только `mode=diary`, смешивает `comment` и `notes` (`:126`) | **Средний.** Тренер не может планировать разбор | Один экран «Разбор»: список клиентов × непросмотренные видео/комментарии | **P2** |
| **F-9** | **Офлайн-загрузка видео** | — | **нет** | `service-worker.js` — только `OFFLINE_HTML`; `IndexedDB`/очереди нет; `package.json` без idb | **Средний.** В зале сеть нестабильна — видео потеряется (главный сценарий!) | `IndexedDB` + `client_upload_id` идемпотентность | **P1** (вместе с F-1) |
| **F-10** | **Согласие / срок хранения / удаление видео** | — | **нет** | `consent`/`retention`/`deleted_at` в коде 0; TTL есть только для `user_sessions`/`oracle_answers` | **Высокий (приватность).** Видео тела = спецкатегория данных; без согласия и TTL — правовой риск | `consent_at`, `consent_version`, `retention_until` + TTL-индекс, `deleted_at`, DELETE-эндпоинт | **P0** (блокер запуска видео) |

**Сводка приоритетов:** P0 — F-1, F-2, F-4, F-10 · P1 — F-3, F-5, F-6, F-9 · P2 — F-7, F-8.

---

## 6. Открытые вопросы

1. **Хранилище: где и чьё?** Нет ни S3, ни GCS, ни локального диска, ни ключей в `.env`. Нужно решение до начала работ: Yandex Object Storage (152-ФЗ, данные в РФ) / S3 / self-hosted MinIO. **Блокер архитектуры.** `[требует проверки]` — есть ли инфраструктура у владельца.
2. **Транскод видео.** iOS пишет HEVC/.mov — тренер на Android его не откроет. Нужен ли серверный ffmpeg-транскод (доп. стоимость CPU), или ограничиться записью через `MediaRecorder` (только web/PWA, но не нативная камера)? **Решение определяет объём F-1.**
3. **Токен Telegram-бота пуст.** `[предположение]` в проде задаётся иначе; нужно подтвердить, работает ли доставка уведомлений тренеру фактически. Проверить можно только `POST /api/notifications/test` — **запрещено рамками аудита**, не выполнялось.
4. **Юридическая модель согласия на видео.** Нужен текст согласия и версионирование; неясно, требуется ли отдельное согласие на обработку биометрических данных (лицо в кадре) — **требует юридической проверки**, не технической.
5. **Срок хранения по умолчанию.** 90 дней — моё предположение. Нужно решение продукта: 30/90/365/бессрочно (до удаления клиентом).
6. **Судьба `boto3` в requirements** (`requirements.txt:12`): мёртвая зависимость или задел под видео? Если задел — выбрать S3-совместимое хранилище и переиспользовать.
7. **`photo_ref` в кардио** (`models.py:651`) — поле-сирота: ссылку некуда положить (хранилища нет). Удалить или реализовать вместе с видео? `[предположение]` сейчас не заполняется автоматически.

---

## 7. Доказательства (команды)

Все команды выполнены в `/opt/trainwbrain`, только чтение и `GET`.

**1. Лексическое отсутствие видео**
```
$ for q in video видео MediaRecorder getUserMedia "<video" webm mp4 video_ref technique_flag; do
    echo "$q: backend=$(grep -rI -F "$q" backend/*.py | wc -l) frontend=$(grep -rI -F "$q" frontend/src/ | wc -l)"; done
video: backend=0 frontend=0        видео: backend=0 frontend=0
MediaRecorder: backend=0 frontend=0    getUserMedia: backend=0 frontend=0
<video: backend=0 frontend=0       webm: backend=0 frontend=0
mp4: backend=0 frontend=0          video_ref: backend=0 frontend=0
technique_flag: backend=0 frontend=0
```

**2. OpenAPI: 144 пути, 0 медиа-эндпоинтов (живой бэкенд = снапшот)**
```
$ curl -s http://127.0.0.1:8000/openapi.json -o /tmp/twb_openapi_live.json -w "%{http_code} %{size_download}"
200 186746
$ python3 -c "import json; d=json.load(open('/tmp/twb_openapi_live.json')); p=d['paths']; print(len(p), sum(len(v) for v in p.values()))"
144 169
live-only: []                        # множества путей совпадают со снапшотом
live kw hits (video|media|upload|attach|blob|stream|signed): []
live multipart ops: [('POST','/api/cardio/parse-photo',['multipart/form-data']),
                     ('POST','/api/cardio/parse-photo-bg',['multipart/form-data']),
                     ('POST','/api/ai/program/parse-file',['multipart/form-data']),
                     ('POST','/api/ai/program/parse-photo',['multipart/form-data'])]
```

**3. Четыре multipart-эндпоинта — OCR, без сохранения**
```
$ grep -rI -n "UploadFile" backend/ --include="*.py" | grep -v ".venv" | grep -v "/tests/"
backend/server.py:1        (импорт)
backend/server.py:6525     cardio_parse_photo
backend/server.py:6592     cardio_parse_photo_bg
backend/server.py:7673     ai_parse_program_file
backend/server.py:7726     ai_parse_program_photo
$ grep -n -E "open\(.*['\"]wb|NamedTemporaryFile|shutil\.(copy|move)" backend/server.py
   → 0 совпадений (ничего не пишется на диск)
```

**4. Нет хранилища и статики**
```
$ grep -rI -E "boto3|botocore|minio|s3client|AmazonS3|cloudinary" backend/*.py | grep -v ".venv"
   → 0
$ grep -n -E "StaticFiles|app\.mount|/uploads|/media" backend/server.py
   → 0
$ grep -n -E "S3_BUCKET|AWS_ACCESS|STORAGE_URL|presign" backend/*.py | wc -l
   → 0
$ python3 -c "..."  # ключи backend/.env без значений
storage-ish: []   # ни S3_*, ни AWS_*, ни GCS_*, ни STORAGE_*
```

**5. Нет разрешений камеры/микрофона в нативной оболочке**
```
$ grep -rn -i "NSCameraUsageDescription|NSMicrophoneUsageDescription|NSPhotoLibraryUsageDescription" --include="*.plist" --include="*.json" --include="*.xml" .
   → 0 (exit code 1)
$ grep -n "UsageDescription" frontend/ios/App/App/Info.plist
   → 0
$ grep -n -i "camera|player|media|recorder" frontend/package.json
   → 0 (exit code 1); в capacitor.config.json только плагин SplashScreen
```

**6. В моделях нет медиа-полей у сессии**
```
$ grep -n -i -E "video|media|attach|photo|image|file|audio|storage|blob|mime|upload" backend/models.py | wc -l
12      # все ложные: level/experience/source_input:photo/CARDIO_SOURCES/photo_ref
$ sed -n '266,352p' backend/models.py     # SetLog, SessionExercise, WorkoutSession
   → ни одного медиа-поля; только comment (models.py:296) и notes
```

**7. Комментарий — однонаправленный, автор не хранится**
```
$ grep -n "payload.comment" backend/server.py
4483:    if payload.comment is not None:
4485:        target["comment"] = c[:500] if c else None      # ПЕРЕЗАПИСЬ того же поля
$ grep -n "comment: Optional\[str\]" backend/models.py
296:    comment: Optional[str] = None    # комментарий спортсмена для тренера (виден тренеру)
$ sed -n '664,673p' frontend/src/components/WorkoutView.js
   placeholder="Например: последняя серия далась тяжело, потягивало плечо…"
   ...<Check/> Виден вашему тренеру
$ grep -c "notes" frontend/src/components/WorkoutView.js
0     # заметки тренера из плана НЕ рендерятся клиенту
```

**8. Нет статусов «прочитано/отвечено»**
```
$ grep -n -i -E "read_at|viewed_at|is_read|unread|answered|replied|needs_reply" backend/models.py | wc -l   → 0
$ grep -n -i -E "read_at|is_read|unread|coach_viewed|viewed_at" backend/server.py | wc -l                   → 0
$ grep -rn -i -E "unread|is_read|read_at|needs_reply|awaiting" frontend/src/ | wc -l                       → 0
```

**9. Уведомления не персистятся**
```
$ grep -c -E "db\.notifications" backend/server.py
0
$ grep -n "insert_one" backend/notifications.py     # только notification_log (дедуп напоминаний)
156,172,225,239,405,429,486,506
```

**10. Telegram-канал «тренер → клиент» сломан**
```
$ grep -n "if not TELEGRAM_BOT_TOKEN" backend/telegram_bot.py
38:    if not TELEGRAM_BOT_TOKEN:
41:        return False
$ python3 -c "проверка backend/.env без вывода значения"
TELEGRAM_BOT_TOKEN: SET (len=2)       # две кавычки = пустая строка
$ sed -n '142,147p' backend/telegram_bot.py   # текст уведомления: без комментария и ссылки
```

**11. Мёртвые API подтверждения**
```
$ grep -c -i "confirm" frontend/src/api.js
0
$ grep -n '@api_router.post("/sessions/{session_id}/confirm")' backend/server.py
4683
$ grep -n 'exercise/{order}/confirm' backend/server.py
4711
```

**12. Офлайн-очереди нет**
```
$ grep -n -i "queue|offline|sync" frontend/public/service-worker.js
16: const OFFLINE_HTML = `...`      # только заглушка-страница
45,80,90: (async () => {...})
   → нет IndexedDB, нет Background Sync, нет очереди
```

**13. Точки крепления (проверенные строки)**
```
backend/models.py:257  SessionSet
backend/models.py:266  SetLog            ← set_index (видео крепится сюда)
backend/models.py:281  SessionExercise   ← order (exercise_order)
backend/models.py:291  plan_sets_scheme  (дифф план/факт, НЕ дифф плана во времени)
backend/models.py:296  comment (клиент→тренер)
backend/models.py:312  WorkoutSession    ← session_id, plan_id, week_index, day_index
backend/models.py:480  injuries (DiaryProfile)
backend/server.py:1967 _assert_session_read      (только владелец + тренер)
backend/server.py:1985 _assert_session_actor     (ACL для записи)
backend/server.py:2200 _assert_admin
backend/server.py:3264 notes → в карточку (отдаётся, но не рендерится клиентом)
backend/server.py:4267 PATCH .../set/{set_index}  ← РЯДОМ вставлять эндпоинты видео
backend/server.py:4391 PATCH .../edit             (comment, 500 символов)
backend/server.py:4508 POST  .../finish
backend/server.py:4683 POST  .../confirm          (мёртвый: UI нет)
frontend/src/components/WorkoutView.js:323 PlanRows  (сюда notes)
frontend/src/components/WorkoutView.js:477 SetList   (сюда запись видео)
frontend/src/components/WorkoutView.js:561 рендер ex.comment
frontend/src/pages/SessionDetail.js:143   комментарий в отчёте (0 input/textarea)
frontend/src/pages/CoachPlanEditor.js:191 «Комментарий для спортсмена»
frontend/src/pages/Coach.js:208-217       live_status бейджи
frontend/src/pages/CoachLiveSession.js:475 WorkoutView mode="coach"
frontend/src/pages/Stats.js:1222,579,1235 статистика → сессия
frontend/src/components/DateSelector.js:640,650 WS-события
```

---

## 8. Что сделано / чего не делалось

**Сделано:** прочитаны `backend/server.py` (точечно, ~60 фрагментов), `backend/models.py`, `backend/notifications.py`, `backend/telegram_bot.py`, `backend/realtime.py`, `backend/oracle_chat.py`, `requirements.txt`; `frontend/src/api.js`, `App.js`, компоненты `WorkoutView/DateSelector/CoachDiaryBoard/HomeScreen`, страницы `Coach/CoachClient/CoachLiveSession/CoachPlanEditor/SessionDetail/Stats/Profile/MindsetAI/CoachDiary`; `capacitor.config.json`, `frontend/ios/**/Info.plist`, `frontend/package.json`, `frontend/public/service-worker.js`; документы `PLAN_COACH_WORKFLOW.md`, `docs/calibration/CALIBRATION_SPEC.md`, `docs/calibration/AS_IS_AUDIT.md`, `twb_plan.md`, `FULL_IMPLEMENTATION_COMPLETE.md`. Сделан `GET /openapi.json` и `GET /api/notifications/bot-info` (401, без кредов).

**Не делалось (запрещено рамками):** никаких `POST/PATCH/PUT/DELETE`; загрузки файлов на живой сервер; вызовов LLM; правок `backend/`/`frontend/`; перезапуска сервисов. `POST /api/notifications/test` для проверки Telegram-доставки **не вызывался** → вопрос №3 остаётся `[требует проверки]`. Содержимое `backend/.env` не выводилось — только факт «SET/EMPTY» и длина значения.
