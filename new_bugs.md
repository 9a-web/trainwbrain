# Новый анализ архитектуры: запись тренировок тренером в режиме дневника

## Цель

Провести максимально глубокий анализ текущего состояния (после предыдущих 18 исправлений) функции дневника тренера,
найти ВСЕ оставшиеся баги и УЛУЧШИТЬ логику.

Файлы анализа:
- ~9817 строк server.py (backend)
- ~1206 строк CoachDiaryBoard.js + ~541 DiaryComposer.js + ~312 ExercisePickerModal.js + ~488 CoachLiveSession.js
- ~570 строк models.py, ~409 строк api.js
- ~1198 строк CSS (CoachDiary.css + CoachDiaryBoard.css + CoachLive.css)

---

## 1. ГЛУБОКИЙ РАЗБОР АРХИТЕКТУРЫ

### 1.1 Поток данных (Data Flow)

```
CoachDiary.js                              — страница: выбор подопечного + DateSelector
  └─ DateSelector.js (diaryMode=true)      — календарь, управление датой
       └─ CoachDiaryBoard.js               — главный компонент: редактор + автосохранение
            ├─ ExercisePickerModal.js       — выбор упражнения (модалка)
            ├─ Collapse.js                 — анимация раскрытия карточки
            ├─ CoachDiaryBoard.css         — стили
            └─ CoachDiary.css              — стили

CoachLiveSession.js                        — план-тренировка вживую (+ подсказка про дневник)
DiaryComposer.js                           — запись тренировки спортсменом (модалка)
```

### 1.2 Save-механизм (очередь с version + retry)

```
chainRef = Promise.resolve()  ← глобальная очередь
  │
  ├─ queueSave(opts) → doSave(opts)  ← каждый save ждёт предыдущий
  │    ├─ buildPayload(snap, status)  ← сборка тела запроса
  │    ├─ coachUpdateDiarySession (если session.id есть)
  │    └─ coachCreateDiarySession (если session.id нет)
  │
  ├─ retry при version_conflict (1 раз)
  ├─ retry при active_diary_exists (1 раз, подхват)
  └─ retry при active_session_exists (1 раз, force finished)
```

### 1.3 Серверные эндпоинты

| Эндпоинт | Метод | Функция | Назначение |
|----------|-------|---------|------------|
| /coach/{id}/diary/{athlete_id} | POST | coach_create_diary_session | Создать запись |
| /coach/{id}/clients/{aid}/diary/active | GET | coach_active_diary_session | Получить активную |
| /coach/{id}/clients/{aid}/diary/{sid} | PATCH | coach_update_diary_session | Обновить запись |
| /coach/{id}/clients/{aid}/diary/{sid} | DELETE | coach_delete_diary_session | Удалить запись |
| /coach/{id}/diary/{aid}/history | GET | coach_list_diary_sessions | История записей |

### 1.4 Модели данных

- `workout_sessions` (mode="diary"): id, athlete_telegram_id, coach_telegram_id, date, title, exercises, status, version, client_key, stats, difficulty_*
- `client_key` partial unique index → идемпотентность
- `version` → optimistic locking

---

## 2. НАЙДЕННЫЕ БАГИ (НОВЫЕ, ПОСЛЕ ПРЕДЫДУЩИХ 18 ИСПРАВЛЕНИЙ)

### 🔴 КРИТИЧЕСКИЕ (потеря данных / некорректное поведение)

#### БАГ #1: `hydratingRef` race condition — автосохранение может поймать несогласованное состояние

**Где:** `CoachDiaryBoard.js`, строки 203-219 (applyDraft), 221-239 (resetDraft), 475

**Проблема:**
```js
const applyDraft = useCallback((s) => {
    hydratingRef.current = true;   // ← строка 204
    revisionRef.current += 1;      // ← строка 205
    const draft = sessionToDraft(s);
    sessionRef.current = s;
    recordDateRef.current = draft.date;
    setSession(s);                 // ← setState
    // ... ещё setState ...
    setDirty(false);
    dirtyRef.current = false;      // ← синхронно
    setTimeout(() => { hydratingRef.current = false; }, 0); // ← асинхронно!
}, []);
```

React 19 может выполнить `setState` batch и перерендерить компонент **до** setTimeout callback.
В useEffect автосохранения (строка 520):
```js
if (!dirty || !hasContent || hydratingRef.current) return undefined;
```
Если React обработает setState batch, вызовет useEffect, а setTimeout ещё не выполнился — `hydratingRef.current` всё ещё `true`, и автосохранение **пропустится**.
Но если batch не произошёл — `hydratingRef.current` уже `false`, и автосохранение сработает **на промежуточном состоянии** между старым и новым.

**Исправление:** Использовать `Promise.resolve().then(...)` или устанавливать флаг синхронно в конце:
```js
const done = () => { hydratingRef.current = false; };
// в конце applyDraft/resetDraft:
Promise.resolve().then(done); // гарантированно после всех setState batch
```

#### БАГ #2: `stateRef` устарел в `handlePicked` — может потерять последнее упражнение

**Где:** `CoachDiaryBoard.js`, строки 580-614

**Проблема:**
```js
const handlePicked = (ex) => {
    const target = pickerTarget;
    const appendIndex = (stateRef.current.exercises || []).length; // ← строка 582
    setExercises((prev) => {
        const next = [...prev];
        if (target === "new" || target === null || target === undefined) {
            next.push({ ... });
            return next;
        }
        // ... replace at target ...
    });
};
```

`stateRef.current.exercises` обновляется в useEffect (строка 199-201), который работает **после** setState+commit. Между открытием пикера и выбором упражнения exercises могли измениться (добавлено/удалено). `appendIndex` окажется неверным.

**Сценарий:** Тренер:
1. Добавил упражнение А, Б (exercises.length=2)
2. Открыл пикер для упражнения В (target="new")
3. В это время автосохранение завершилось → exercises остались те же
4. В другом окне (realtime) пришло обновление → exercises = [A, C]
5. Тренер выбрал упражнение → `appendIndex = 2`, но в `prev.length = 2` → push (длина 3)
6. Но если упражнение удалилось → `appendIndex = 2`, `prev.length = 1` → push (длина 2)

**Исправление:** Вычислять appendIndex из prev в setExercises:
```js
const handlePicked = (ex) => {
    const target = pickerTarget.value; // useRef вместо useState
    setExercises((prev) => {
        const appendIndex = prev.length;
        // ...
    });
};
```
Или использовать `useRef` для `pickerTarget`.

#### БАГ #3: Гонка при быстром переключении дат — черновик может сохраниться под чужой датой

**Где:** `CoachDiaryBoard.js`, строки 453-498

**Проблема:**
```js
useEffect(() => {
    // ...
    (async () => {
        try {
            if (!ownerChanged) await flushRef.current?.(); // ← досохранение черновика
            if (cancelled) return;
            const list = await refreshHistory();
            // ... загрузка новой записи
        }
    })();
}, [coachId, athleteId, date, ...]);
```

`flushRef.current?.()` ставит задачу в `chainRef`, но `recordDateRef.current` уже мог быть изменён к моменту выполнения задачи. При переключении:
1. Дата = 2024-01-01 → эффект запущен, `flushRef` поставлен в очередь
2. Дата = 2024-01-02 → старый эффект cancelled, новый эффект, `flushRef` поставлен
3. Очередь: [save(2024-01-01), save(2024-01-02)]
4. save(2024-01-02) выполняется — `recordDateRef.current = 2024-01-02`, дата записи = 2024-01-02
5. save(2024-01-01) выполняется ПОЗЖЕ — `recordDateRef.current = 2024-01-02` (УЖЕ НОВОЕ!), дата = 2024-01-02

**Исправление:** Заморозить дату в момент постановки в очередь. Добавить замыкание:
```js
const flushRef = useRef(null);
flushRef.current = useCallback(() => {
    if (!dirtyRef.current) return Promise.resolve(null);
    const frozenDate = recordDateRef.current; // ← заморозка
    return queueSave({ silent: true, autosave: true, frozenDate });
}, [queueSave]);
```

И в `buildPayload` использовать `frozenDate`, если передан.

#### БАГ #4: `setOpenIdx` может выйти за границы массива при удалении упражнения

**Где:** `CoachDiaryBoard.js`, строка 653-665

**Проблема:**
```js
const removeExercise = (index) => {
    setExercises((prev) => {
        const next = prev.filter((_, i) => i !== index);
        return next.length ? next : [emptyExercise()];
    });
    setOpenIdx((cur) => {
        if (cur === index) return 0;
        if (typeof cur === "number" && cur > index) return cur - 1;
        return cur; // ← может вернуть cur >= new length
    });
};
```

Если `openIdx > index` и `index` — последний элемент, после удаления `cur - 1` может быть равен `newLength` (пустой массив → 1 элемент). Но если удалили не последний, а `openIdx` был последним — `cur > index` true, `cur - 1` корректно. Однако после `setOpenIdx` рендер с новым exercises ещё не произошёл. Проблема в том, что `setOpenIdx` считается от СТАРОЙ длины.

**Сценарий:** exercises = [A, B, C], openIdx = 2. Удаляем B (index=1). openIdx(2) → cur>1 → 2-1=1. Новый exercises = [A, C], длина 2. openIdx=1 корректно (указывает на C). Окей.

Но если openIdx=2 и удаляем C (index=2): openIdx(2) → cur===index → 0. exercises=[A, B], openIdx=0. Окей.

Если openIdx=0 и удаляем B (index=1): openIdx(0) → cur!==index, cur>index? 0>1? false → return 0. Корректно.

Не баг. Но потенциально может быть, если `typeof cur !== "number"` (например, null).

**Исправление для безопасности:**
```js
setOpenIdx((cur) => {
    if (cur === index || cur === null) return 0;
    if (typeof cur === "number" && cur > index) return cur - 1;
    return Math.max(0, Math.min(cur, newLength - 1));
});
```

Но `newLength` из setExercises не доступен. Используем функциональную форму:
```js
setExercises((prev) => {
    const next = prev.filter((_, i) => i !== index);
    return next.length ? next : [emptyExercise()];
});
// openIdx отдельно — может быть race. Лучше совместить.
```

---

### 🟡 СУЩЕСТВЕННЫЕ

#### БАГ #5: `buildPayload` читает `recordDateRef.current`, который может измениться между вызовами в очереди

Уже описано в баге #3. Дополнительно: `buildPayload` не получает frozenDate.

**Исправление:** Добавить параметр `frozenDate` в buildPayload.

#### БАГ #6: `coachActiveDiarySession` ищет только `status: "in_progress"`, но может найти устаревшую запись

**Где:** `backend/server.py`, строка 8252-8254

```python
s = await db.workout_sessions.find_one(
    {"athlete_telegram_id": athlete_id, "mode": "diary", "status": "in_progress"},
    {"_id": 0}, sort=[("created_at", -1)],
)
```

Если у спортсмена две in_progress записи (что невозможно из-за проверки в `_diary_live_other`, но теоретически может быть legacy), вернётся последняя созданная. На практике — всегда одна.

**Статус:** 🟢 Ок, защита на уровне create.

#### БАГ #7: `coach_list_diary_sessions` не фильтрует по датам на уровне MongoDB

**Где:** `backend/server.py`, строка 8327-8329

```python
docs = await db.workout_sessions.find(
    {"athlete_telegram_id": athlete_id, "mode": "diary"}, {"_id": 0}
).sort([("date", -1), ("created_at", -1)]).to_list(min(200, max(1, limit)))
```

Загружаются все записи (до 200), потом фильтруются по дате в Python. При 200 записях это нормально (документы маленькие). Но если у атлета 1000+ записей, можно было бы добавить фильтр по дате в MongoDB query.

**Статус:** 🟡 Оптимизация, не баг. Но если `from_`/`to` переданы — лучше добавить `$gte`/`$lte` в запрос.

#### БАГ #8: `coach_list_diary_sessions` отдаёт `stats` дважды

**Где:** `_serialize_session` (строка 3091-3095) уже добавляет `stats`:
```python
out["stats"] = _session_stats(session)
```

А `coach_list_diary_sessions` вызывает `_serialize_session(s)` для каждого документа. Это значит, что `stats` вычисляется дважды: один раз при сохранении (строка 7611) и второй раз при сериализации. Первый `stats` хранится в БД, второй — вычисляется на лету. При большом количестве запросов это нагрузка на CPU.

**Статус:** 🟡 Избыточность. Можно либо хранить в БД и не пересчитывать, либо не хранить и всегда считать. Сейчас `_session_stats` вызывается и при save, и при serialize.

#### БАГ #9: `schemeToRow` не обрабатывает `null`/`undefined` в `sets`

**Где:** `CoachDiaryBoard.js`, строка 94

```js
sets: String(Math.max(1, Math.min(MAX_SETS_PER_ROW, Number(sc?.sets) || 1))),
```

Если `sc.sets = null`, `Number(null) = 0`, `0 || 1 = 1`, `Math.max(1, min(..., 1)) = 1`. Корректно.

Но если `sc.sets = undefined`, `Number(undefined) = NaN`, `NaN || 1 = 1`. Корректно.

**Статус:** 🟢 Ок.

#### БАГ #10: Нет проверки, что athlete в `coachCreateDiarySession` существует

**Где:** `backend/server.py`, строка 8235

```python
await _assert_coach_of(coach_id, athlete_id)
```

`_assert_coach_of` проверяет, что coach_id является тренером athlete_id, но **не проверяет**, что athlete_id вообще существует как пользователь. Если тренер укажет несуществующий `athlete_id`, запись создастся с этим ID, и потом её нельзя будет найти через getUserById.

**Исправление:** Добавить вызов `_get_user_or_404(athlete_id)`.

#### БАГ #11: `_diary_apply_and_save` не проверяет, что session принадлежит athlete_id при update

**Где:** `backend/server.py`, строка 7588-7626

Функция получает `s` (уже загруженная запись), но не проверяет, что `s["athlete_telegram_id"]` совпадает с ожидаемым. В `coach_update_diary_session` запрос к БД уже фильтрует по `athlete_telegram_id` (строка 8278), так что защита есть.

**Статус:** 🟢 Ок, защита на уровне эндпоинта.

---

### 🟢 UI / UX / КОСМЕТИЧЕСКИЕ

#### БАГ #12: Нет отображения RPE в карточке дневника

В CoachDiaryBoard нет поля RPE (субъективная сложность). На сервере RPE сохраняется и участвует в расчёте difficulty, но тренер не может его указать.

**Исправление:** Добавить RPE-селектор (1-10) в карточку дневника.

#### БАГ #13: `elapsed` время отображается «—» до старта, но при загрузке существующей finished записи время не показывается

**Где:** `CoachDiaryBoard.js`, строка 841

```jsx
<span className="wv-stat-val">{session?.started_at ? fmtTimer(elapsed) : "—"}</span>
```

Для finished записи `started_at` есть, `elapsed` считается от разницы `started_at`-`finished_at`. Корректно.

#### БАГ #14: Футер `cd-footer` — `position: sticky` может перекрывать контент на iOS из-за safe-area-inset

**Где:** `CoachDiary.css`, строка 540

```css
padding: 14px 0 calc(16px + env(safe-area-inset-bottom, 0px));
```

В `CoachDiaryBoard.css` (строка 7): `position: static` переопределено. Так что sticky-поведение не применяется во встроенном режиме. Хорошо.

#### БАГ #15: Нет визуальной разницы между черновиком и сохранённой записью в истории

Если тренер начал вводить данные (черновик создан на сервере как in_progress), то в истории появится запись с бейджем «идёт». Но если запись ещё не создана (черновик только локально), в истории её нет.

Это нормально.

---

### 🚀 ОПТИМИЗАЦИИ (улучшения)

#### УЛУЧШЕНИЕ #1: Ленивая мемоизация карточек упражнений

React.memo для каждой карточки упражнения с проверкой `ex.name`, `isOpen`, `isLive`, `openIdx`.

#### УЛУЧШЕНИЕ #2: Кеш каталога упражнений (localStorage/sessionStorage)

ExercisePickerModal загружает каталог при каждом открытии. Каталог редко меняется. Кешировать на 5-10 минут.

#### УЛУЧШЕНИЕ #3: Оптимизация `refreshHistory`

Вызывать `refreshHistory()` после каждого save — избыточно. Оптимизировать: обновлять только при `status === "finished"` или раз в N секунд.

#### УЛУЧШЕНИЕ #4: Поле RPE в CoachDiaryBoard

Добавить RPE-селектор (как в DiaryComposer) для тренера. RPE влияет на difficulty score.

#### УЛУЧШЕНИЕ #5: Кнопка «Отменить изменения»

Добавить кнопку «Сбросить» рядом со статусом сохранения, которая вызывает `resetDraft(date)`.

#### УЛУЧШЕНИЕ #6: Подтверждение «Завершить тренировку»

При нажатии «Завершить» показывать подтверждение с подсчётом: «Завершить? Упражнений: N, подходов: M, тоннаж: K кг».

#### УЛУЧШЕНИЕ #7: Drag & drop для карточек упражнений

Использовать `@dnd-kit/core` или простой HTML5 drag & drop для перестановки карточек.

#### УЛУЧШЕНИЕ #8: Уведомление о низком заряде батареи/плохом соединении перед потерей данных

При `navigator.onLine === false` показывать предупреждение, если есть несохранённые данные.

---

## 3. ИСПРАВЛЕНИЕ НАЙДЕННЫХ БАГОВ

Ниже — конкретные изменения кода для исправления критических багов.