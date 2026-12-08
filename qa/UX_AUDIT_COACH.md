# UX / Flow Audit — Coach's data-entry path ("fill in data FOR a client")

**App:** TrainWBrain (React 19 + FastAPI + MongoDB) · **Auditor:** ux-auditor (teammate)
**Date:** 2026-12-03 · **Viewport:** 390×844 (Telegram Mini App), Chromium headless, `https://trainwbrain.ru`
**Auth:** real coach session (`telegram_id 953488276686`, roles admin+athlete+coach), `active_mode` switched to `coach` via
`PATCH /api/users/953488276686/mode {"mode":"coach"}` (`backend/server.py:348`, `frontend/src/api.js:242`).

**Method.** Every claim below is backed by either (a) a `file:line` in the real source, or (b) a Playwright run whose
DOM text / API traffic / screenshot I actually inspected. Tap counts are measured with a capture-phase
`pointerdown` listener plus a `keydown` listener installed before the first tap; "text fields" counts
`input.fill()` calls, which corresponds 1:1 to a real keyboard entry. Scripts live in `/opt/trainwbrain/qa/w*.js`.

> **Honesty note.** I initially had vision-model summaries of some screenshots. Several of their claims were wrong
> (they asserted a nav-bar overlap that DOM measurement disproved, and claimed the client-card header showed the role
> word «Клиент» instead of a name — but the header correctly shows «Виталий» for a client whose stored `first_name` is
> "Виталий"). Those claims were discarded. Vision was also rate-limited for part of the session
> (`VISION_BACKEND_UNAVAILABLE`), so the bulk of the evidence here is DOM text + measured geometry, which is stronger.
> **Screenshot caveat:** `/opt/trainwbrain/qa/shots/` is shared with a teammate; files `10-coach-cabinet.png`,
> `11-coach-client.png`, `12-coach-diary.png`, `20-picker-open.png`, `21-variations-panel.png`,
> `22-exercise-added.png`, `23-sets-filled.png` are **not mine**. Everything else referenced here I produced myself.

---

## 0. Headline measurements

### 0.1 Recording a realistic 5-exercise × 3-set workout for a client (coach diary)

| Metric | Measured |
|---|---|
| **Taps (real, on a 390×844 touch viewport)** | **19** |
| **Wall-clock time** | **21.2 s** |
| Text fields the coach must fill | 19 (`weight`, `подх.`, `повт.` per exercise + 1 search query per exercise) |
| Characters typed | 76 |
| Extra taps caused by a collapsed card | **4** (one per exercise after the first) |
| Redundant "choose the variation" screens | **3 of 5** exercises |
| `POST`/`PATCH` writes | 1 POST + 6 PATCH, all `200` |
| Final persisted result | 5 exercises, 15 sets, 7140 kg — verified via `GET /api/coach/.../history` |

Run: `qa/w16_final_measure.js`. Console trace:

```
⏱ diary opened              | t=0.0s  taps=0
⏱ ex1 picked                | t=2.5s  taps=3
⏱ ex2 picked                | t=5.0s  taps=6
⏱ ex2 card expanded         | t=5.5s  taps=7    ← extra tap
⏱ ex3 card expanded         | t=8.6s  taps=11   ← extra tap
⏱ ex4 card expanded         | t=11.0s taps=14   ← extra tap
⏱ ex5 card expanded         | t=13.7s taps=17   ← extra tap
⏱ after autosave settle     | t=16.2s taps=17  STATUS: Сохранено
⏱ pressed "Завершить"       | t=18.5s taps=18
⏱ pressed "Сохранить"       | t=21.2s taps=19
TOTAL wall 21.2s | taps 19 | text fields 19 | chars 76
```

**21 s / 19 taps is a *good* raw number** — and it deserves to be said plainly. The problem is not speed, it is
(a) that this is a *scripted* run where I already knew every exercise name, and (b) what happens when a real coach
deviates even slightly (§1, §2). Below, the same flow without the 4 expand taps silently loses 4 of 5 exercises.

### 0.2 What the coach must do *before* that — and the biggest structural gap

The diary is **not plan-aware**. For a client who *has* a published programme, opening
`/coach/diary?athlete=<id>` on a day that the plan fills with a real workout gives a **blank slate**:

- Client **Виталий (`985576204641`)** has plan `Upper/Lower (гипертрофия)`, `visibility=published`,
  4 training days. `GET /api/plans/<id>/day?week=1&day=4&viewer=985576204641` returns title **«Верх B»** with
  **4 exercises** (Жим лёжа на наклонной 4×8, Подтягивания 4×8, …).
- Opening the diary for him on Thursday and tapping that very day in the date strip
  (`qa/w21_planprefill.js`, screenshot `29-diary-day4-plan.png`) still shows
  «0 УПР. · 0 ПОДХ. · — КГ ОБЪЁМ» and an empty «Добавить упражнение» card. No exercise names, no target sets/reps.
- Code: `DateSelector.js:1038-1055` renders `CoachDiaryBoard` for `diaryMode` and passes only
  `coachId/athlete/selectedDate`; `CoachDiaryBoard` has no plan prop at all (`CoachDiaryBoard.js:158-162`)
  and seeds `emptyExercise()` (`CoachDiaryBoard.js:32-35, 169`).

So the coach re-types from scratch what the app already knows. The plan-aware entry point exists — but on a
**different screen**: `/coach/<id>/live` ("Тренировка вживую") shows «Неделя 1 · выберите день» with
`Пн Верх A / Вт Низ A / Чт Верх B / Пт Низ B` chips (`CoachLiveSession.js:415-441`, screenshot `30-live-session.png`).
That path *starts a live session*, which is not the same intent as "log the workout we just did".
Two doors, two different jobs, and the door the coach is nudged towards is the empty one.

---

## 1. P0 — Data loss

### P0-1. Data typed into a collapsed exercise card is silently discarded
**Where:** `frontend/src/components/CoachDiaryBoard.js:959-1258` (render) + `components/Collapse.js:40-46`

After an exercise is picked, `handlePicked` sets `setOpenIdx(target)` (`CoachDiaryBoard.js:668-673`). For a
newly appended exercise `target === "new"`, so `openIdx` becomes `undefined` → **every** card compares
`isOpen = openIdx === idx` → `false`. The `<Collapse open={false}>` applies `height:0` **and** `inert`
(`Collapse.js:40-41`, `Collapse.js:65-67`). The set inputs stay in the DOM and `Playwright.fill()` **writes into
them and they hold the typed value**, but `inert` removes them from the tab order and they are not reachable/clickable
by a real user.

Measured (`qa/w17_collapsed_trap.js`): the `.ex-collapse` for exercise #2 reports `data-open="false"` and
`height = 0`, while the inner inputs still accept values. With validity checking, the typed values are then dropped
from the payload (`buildPayload` skips rows where `sets<=0 || reps<=0`, `CoachDiaryBoard.js:274-277`), and the red
banner «Приседания со штангой»: укажите подходы и повторы appears. Server state afterwards:

```
SERVER STATE: {"date":"2026-12-03","status":"in_progress",
               "ex":["Жим лёжа:[{\"weight\":80,\"sets\":3,\"reps\":8,...}]"]}
```

Only exercise 1 was ever sent. Before the validation existed to catch it, this is the shape of a silently
short workout. **Impact:** a coach logging 5 exercises can end up with 1 saved and no idea why — the core promise
("record a workout for my client") breaks.

**Fix proposal.** In `handlePicked` (`CoachDiaryBoard.js:668-673`) always open the card that was just filled:
`setOpenIdx(target === "new" || target == null ? next.length - 1 : target)` — needs the new index, so compute it
inside the `setExercises` updater and store it in a ref, or switch to a `useEffect` that sets `openIdx` to the last
index whenever `exercises.length` grows. Additionally, `addSet` (`:706`) already calls `setOpenIdx(index)` — apply the
same rule for "newly added" everywhere. Defence in depth: don't `continue` on an invalid row in `buildPayload`; mark
it and surface a per-card inline error instead of dropping it.

### P0-2. The diary opens on **Monday**, not today — for any client with a live plan session
**Where:** `frontend/src/components/DateSelector.js:322-334`

```js
useEffect(() => {
  if (!coachMode || !plan?.id || !activeAny) return;
  if (activeAny.status !== 'in_progress' || activeAny.mode === 'diary') return;   // ← guard
  if (activeAny.plan_id !== plan.id) return;
  ...
  setWeekOffset(clampOffset(wk - baseWeek));
  const d = activeAny.date ? new Date(`${activeAny.date}T12:00:00`) : null;
  if (d && !Number.isNaN(d.getTime())) setSelectedDate(d);                        // ← hijacks the date
}, [coachMode, plan?.id, activeAny, baseWeek, clampOffset]);
```

This effect exists to jump the **«План»** tab to the athlete's running plan session. It shuts off only when
`activeAny.mode === 'diary'` — but plan-driven sessions store **no `mode` at all**. Measured for client
`960755865909`:

```
GET /api/coach/953488276686/clients/960755865909/session
{'id':'90a64971-…','status':'in_progress','mode':None,'date':'2026-11-30',
 'plan_id':'cef51c25-…','week_index':1,'day_index':1,'title':'Всё тело A'}
```

2026-11-30 is a **Monday**. Boot trace (`qa/w9_datedebug.js`, polling every 250 ms):

```
{ i:3, label:null,       selDay:"Чт3" }   ← correct: today (Thu 3 Dec), tz Europe/Moscow
{ i:4, label:"30 Ноября", selDay:"Пн30" } ← after data loads the diary has moved to Nov 30
…stays "30 Ноября" through i=39
```

Control experiment (`qa/w10_date2.js`): client **Виталий** (no active session) → «3 Декабря / Чт 3» (correct);
client **Клиент** (active plan session) → «30 Ноября / Пн 30» (wrong).

**Impact (P0):** the coach starts typing a today workout while the board is scoped to **three days ago**. Because the
board freezes `recordDateRef` on load (`CoachDiaryBoard.js:198, 218`) and autosaves under that frozen date
(`:317, 771-780`), the session is written to **2026-11-30**. The coach believes it's today's session; the client's
calendar and the coach's stats see it three days earlier. `qa/w10` + `qa/w9` are the reproduction; no synthetic
explanation is needed.

**Fix proposal.** Two lines: (a) skip the jump entirely in diary mode — add `diaryMode`/an explicit prop to the
guard at `DateSelector.js:323` (`if (diaryMode) return;`); and (b) treat "no mode" plan sessions as plan sessions
by testing `activeAny.mode !== 'plan'` positively rather than the negative `=== 'diary'`. The diary must always
start on *today*, and `CoachDiaryBoard` should surface the recorded date prominently so a date hijack can never be
mistaken for today.

---

## 2. P1 — Seriously hurts the coach's core job

### P1-1. A freshly added exercise immediately shows a red error, before the coach types anything
**Where:** `CoachDiaryBoard.js:664` (`markDirty()` in `handlePicked`) → autosave effect `:540-556` →
`buildPayload` `:318` → `doSave` `:347-352`.

`handlePicked` calls `markDirty()`. `hasContent` is already true once an exercise has a name and one row
(`:203-204`), and `live` defaults to `true` (`:180`), so the autosave effect fires 800 ms later
(`AUTOSAVE_MS`, `:29`). With `weight`/`sets`/`reps` still empty, `buildPayload` returns
`«X»: укажите подходы и повторы` (`:318`) and `doSave` renders it as a hard error:

```
status: "Не сохранено"
cd-error: «Приседания со штангой»: укажите подходы и повторы   [Повторить] [X]
```

Reproduced in `qa/w7_one_exercise.js` output and in `qa/w17_collapsed_trap.js`. **Impact:** every single exercise
addition paints the screen red and flips the save chip to "Не сохранено". A coach learns within a day to ignore
this banner — which is exactly the wrong instinct, because the same banner is the *only* signal for P0-1 and for a
genuine offline failure. **Fix:** suppress validation errors for the "nothing filled yet" case
(`autosave && !session && rows.length===0` → silent no-op), i.e. treat an empty-but-named exercise as "not ready",
not as "invalid". Distinguish a *warning* (amber, dismissible) from a *save failure* (red).

### P1-2. English muscle slugs leak into the coach UI ("legs", "quads", "core")
**Where:** `CoachDiaryBoard.js:1037-1039` (card chip) and `:1256-1258` (per-exercise meta)

Both render `ex.muscle_group` verbatim. The catalog stores slugs (`back-squat → ['legs']`,
`leg-extension → ['quads']`, `plank → ['core']` from `GET /api/exercises`), while the stats block two-line above
renders the Russian label. Reproduced DOM text from `qa/w7_one_exercise.js`:

```
Приседания со штангой
● Ожидает
legs
...
Группа: legs
```

and from `qa/w13/w16` runs: `Группа: quads`, `Группа: core`. Notably the **draft** stats block also leaks it
(`statsBlock` falls back to `exercises.reduce((acc,e)=> e.muscle_group || acc, null)`, `:843-846`), so before the
first save the badge reads `legs`, and after saving the server replaces it with the letter `Н`/`Н+Г+С+К`.
Three different renderings of one concept on one screen.

**Fix:** map slugs through the shared RU label table used elsewhere (the card already has a reverse map at
`:851-857` for letters) and use it in both render sites; ideally have the picker return the Russian label.

### P1-3. Three competing "record a workout" doors, and the labels don't distinguish them
**Where:** `CoachClient.js:373-416` (two stacked entries) + `CoachClient.js:419-432` (stats)

The client card offers, in order:
`Тренировка вживую — «Наблюдать и заполнять в реальном времени»`,
`Дневник тренера — «Записывать тренировку в реальном времени с прогрессией»`,
`Статистика — «Тоннаж, прогресс, 1ПМ, соответствие плану»` (screenshot `03-client-card-top.png`).

These two first rows describe nearly the same job in nearly the same words, but behave completely differently:
the first is a live/real-time session against the plan, the second is (per §0.2) a plan-blind free-form record.
The second row is the one styled with the orange accent border (`CoachClient.js:404`), so it reads as primary —
and it is the weaker one for a coach who wants to log against the programme.
Also: no row is labelled «Записать тренировку»; the coach must infer from subtitles.
**Fix:** relabel by *intent*, not by *mechanism*: «Записать по программе (план)» → live/plan path,
«Записать свободную тренировку» → diary; make the diary plan-aware (§0.2) so both are viable.

### P1-4. The diary never shows the previous time's weights
**Where:** `CoachDiaryBoard.js:31-35` (`emptySet()` = empty), `:96-105` (`schemeToRow` only maps the *current*
session), `:1098-1140` (set inputs have `placeholder="—"`)

When the coach adds an exercise there is no hint of what the client lifted last time. The only history surfaces are:
the collapsed «История дневника» list of whole sessions (`:1320-1348`) and `ExerciseHistoryModal` — which
**cannot be reached from the diary at all** (`grep` shows it is only imported/rendered in
`CoachPlanEditor.js:15, 297, 733-741`, and `setHistoryModal` is only ever called with `null`, i.e. dead code).
Progressive overload — the trainer's actual job — is therefore manual look-up. The API already holds this: each
exercise card could call the existing progress endpoint for the slug.
**Fix:** hydrate `emptySet()`/new cards with last session's `weight×reps` for that `exercise_slug` (the equipment
for this exists: `getCoachClientExerciseProgress`, used by `Stats.js:1226-1229`), shown as a placeholder
("прошлый раз 80×8") plus a tap-to-accept, exactly like the `CalibrationModal` prefill path already does at
`CoachDiaryBoard.js:641-651`.

### P1-5. Coach stats open on a scope that says "no workouts" when the client *does* train
**Where:** `Stats.js:904-906` (`scope` defaults to `"plan"`, `period` defaults to `DEFAULT_PERIOD`)
+ `StatsPeriodBar`/`lib/period.js` (`DEFAULT_PERIOD = "week"`), `Stats.js:934-937`.

`/coach/960755865909/stats` — a client with 7+ finished workout records — first paints:

```
Пока нет силовых тренировок
После первой тренировки появятся тоннаж, прогресс и графики.
```

Because the default query is `stats?period=week&plan_id=<active plan>` and `_finished_sessions` additionally
requires `any(e.status == "done")` (`backend/server.py:4862, 4870`) plus the plan linkage. Measured via API for that
client:

| query | `range` | `summary.total_workouts` |
|---|---|---|
| `period=week&plan_id=cef51c25-…` | 2026-11-26 → 2026-12-02 | **0** |
| `period=week` | 2026-11-26 → 2026-12-02 | **0** |
| `period=month` | 2026-11-03 → 2026-12-02 | **5** (170 t, 65 sets) |

The data is all there behind the tabs — «Всё время» shows 180 t, 9 workouts, 1ПМ, adherence, per-exercise progress
(screenshot `28-stats-full-page.png`). But the **first screen a coach sees** declares the client has never trained.
This is a truthful empty state for a badly-chosen default, and it is the default the coach gets for *every* client
whose sessions aren't plan-linked. **Fix:** default `scope` to all-time (or auto-fall-back to all-time and say so
in the empty state: «По активной программе за неделю записей нет — показать за всё время →»).

---

## 3. P2 — Annoying / friction

| # | Finding | Where | Evidence |
|---|---|---|---|
| P2-1 | Adding 5 exercises forces **3 unnecessary "Вариации" screens** (Приседания, Жим, Тяга match the hard-coded `VARIATIONS` keyword list) — an extra tap + decision per exercise | `ExercisePickerModal.js:26-55, 140-155, 196-272`; `getVariationKey` matches on substring | measured `variationScreens=3` in `qa/w16_final_measure.js` |
| P2-2 | The exercise just added is **collapsed**, so the number the coach must tap grows with every exercise (4 extra taps out of 19) | `CoachDiaryBoard.js:668-673` | `qa/w16`: «card expanded (extra tap=true)» ×4 |
| P2-3 | No plan-based day is selectable from the diary, although week-dots + a «План» button are rendered right above it (the button opens plan *weeks*, not the workout) | `DateSelector.js:969-981`; `CoachDiaryBoard` has no plan prop | `29-diary-day4-plan.png` |
| P2-4 | The "Группа"/"Тоннаж" meta line duplicates the stats block above it; «Подходы: N» shows the *multiplied* set count next to a per-row list, so a 3-row × 3-set exercise reads "9 подх." while only 3 rows are visible | `CoachDiaryBoard.js:1240-1252`; `countSets` `:134-136`; observed «5 УПР. · 15 ПОДХ.» in `qa/w16` | `19-five-exercises-entered.png` |
| P2-5 | Two taps to finish: «Завершить» then «Сохранить» — with autosave already running, both are effectively submit actions | `CoachDiaryBoard.js:1293-1305` | `qa/w16` t=18.5s and t=21.2s |
| P2-6 | No rest timer anywhere in the record path (rest exists only as plan metadata, `CoachPlanEditor.js:171-186`) — a coach timing sets live has to use another app | `grep` for a timer in `CoachDiaryBoard.js` returns only the session stopwatch `:725-745` | — |
| P2-7 | Supersets are editable in the *plan* (`SupersetGroup` used only at `CoachPlanEditor.js:624`) but not in the *diary record*; drop-sets (⚡) exist in the diary but not in the plan editor — the two vocabularies don't line up | `CoachDiaryBoard.js:731-760` (drop) vs `CoachPlanEditor.js:615-655` (superset) | — |
| P2-8 | The muscle chip in the picker is a raw catalog slug too, so the coach picks between "legs/quads/hamstrings/calves" | `ExercisePickerModal.js:354-375` | `08-picker-search.png` |
| P2-9 | Duplicate door to one place: «Статистика» row and «Подробнее в статистике» button both open `/coach/<id>/stats` | `CoachClient.js:419-432` and `:479-485` | `03-client-card-top.png` |

---

## 4. P3 — Cosmetic

- The invite card's copy button is labelled just **«Код»** while the invite-row action below is «Копировать» — two
  labels for the same verb (`Coach.js:135-141` vs `InviteManager`).
- «Импорт истории из заметок» appears twice on `/coach` — once as the amber row (`Coach.js:147-158`) and once as a
  per-invite row inside the invite list (`screenshot 01-coach-cabinet.png`).
- The client's plan card prints the length twice: `… · 6 нед.` in the title and `6 нед. · виден спортсмену` in
  the subtitle (`CoachClient.js:492-495`).
- Nav mixes scripts: «ИИ-Оракул» next to «Прогресс»/«Профиль».

---

## 5. Things that work well (said plainly, because they do)

1. **Recording speed is genuinely good** once the coach knows the exercise names: 19 taps / 21 s for 5×3,
   including autosave, a POST and 6 PATCHes.
2. **Autosave is robust and self-healing.** The single-flight queue (`CoachDiaryBoard.js:459-464`), revision guard
   (`:411-413`), frozen dates (`:317`), idempotent `client_key` (`:359, 372`), one-shot retry on
   `version_conflict` / `active_diary_exists` / `active_session_exists` (`:381-407`) are real engineering.
   Verified live: 6 sequential PATCHes, every one `200`, no duplicated or interleaved state.
3. **Offline handling is correct and honest** (`qa/w24_offline.js`): with the network cut mid-session the board keeps
   the typed value in local state, shows «Нет связи с сервером — изменения не сохранены» + «Повторить», and when the
   network returns it **saves automatically** without the coach retyping (`Не сохранено` → `Сохранено`), with exactly
   one successful PATCH. That is the right behaviour.
4. **Notes import is fast and honest** (`qa/w23_notes.js`): paste → «Разобрать с ИИ» → preview in **5.0 s**,
   summary «1 тренировок · 2 упражнений · 8 подходов · 6130 кг тоннаж», and a useful warning
   «Имя клиента в заметках не найдено — выберите клиента вручную». 2 taps total. This is the best-designed coach
   flow I tested.
5. **Plan editor is dense but functional**: weeks as pills, day cards with weekday names, per-exercise
   `4×8` summaries, superset grouping, day-rest flag — a coach can read a whole week at a glance
   (`screenshot 22-plan-editor.png`).
6. **No console errors, no failed requests** on any coach screen I loaded in the happy path
   (only the deliberate offline test produced `ERR_INTERNET_DISCONNECTED`).
7. **Authority checks are correct.** `/coach/*` API calls return `403` outside coach mode
   (`_assert_coach_mode`, `backend/server.py:1991-2008`) and route guards redirect (`Coach.js:48-50`), so the
   front-end-only hiding is backed by the API.

---

## 6. Answers to the specific questions asked

- **Number of taps / time:** **19 taps, 21.2 s** for 5 exercises × 3 sets (measured, verified persisted).
  Pure typing without the 4 expand taps was 14 taps / 18.3 s — but lost exercises 2–5.
- **Needing to know exercise names by heart?** In the **diary** — no: the picker with search works well.
  In the **plan editor** — yes: `CoachPlanEditor.js:125` is a free-text `<input>`; the catalog picker is not used
  there (Lead's DB count of 144/288 `exercise_slug = null` is consistent with this).
- **Is previous data / prefill shown while entering?** **No.** Empty `placeholder="—"` only (§P1-4).
- **Can the coach see what the client sees?** Only through the separate `active_mode === "client"` preview
  (`App.js:192-196`); there is no in-context preview from the plan editor, and the plan editor renders labels
  (`legs`) the client never sees.
- **Can autosave lose data?** Yes — §P0-1 (inert collapsed inputs) and §P0-2 (wrong date).
  The queue itself does not lose data once a save is issued.
- **Offline behaviour?** Correct and self-recovering (§5.3).
- **Error messages?** Text is specific and actionable when a real failure occurs
  («Нет связи с сервером — изменения не сохранены» + «Повторить»), but the same red channel is used for a
  harmless not-yet-filled exercise (§P1-1), which trains the coach to ignore it.
- **Statistics reachable/understandable?** Reachable (2 taps from the cabinet) and rich once you pick a broader
  tab, but the default scope shows a false "no workouts" state (§P1-5).
- **Client report / video attachment?** **Does not exist.** `grep` across `frontend/src` for
  `отчёт|self_report|client_report|video|Видео` finds only notification toggles
  (`NotificationSettings.js:147-157`) and a loading string (`SessionDetail.js:97`). No upload UI, no attachment model,
  no endpoint. I only found session records created by QA with a title «QA client self-report»
  (`GET /api/coach/.../diary/960755865909/history`), which is a *label*, not a feature. The coach has no in-app way to
  receive a client's report or video.
- **Rest timer / supersets in the record path?** Rest: absent (§P2-6). Supersets: absent from the diary
  (§P2-7); drop-sets present there instead.

---

## 7. Reproduction scripts (all under `/opt/trainwbrain/qa/`)

| Script | What it proves |
|---|---|
| `w2_measure.js` | cabinet layout: last client card `b=1289` < content height `1389`, `padding-bottom:100px`, `.twb-tabbar` top `762` |
| `w5_verify.js` | `984...`/client-card header shows real name; tab-bar "overlap" is only mid-scroll (no offender at scroll bottom) |
| `w9_datedebug.js` | date hijack: `Чт3` → `30 Ноября / Пн30` after data loads |
| `w10_date2.js` | control: no active session → today; active session → Monday |
| `w13_workout_measure.js` | collapse-drag failure: 5 exercises typed, only 1 persisted |
| `w16_final_measure.js` | **authoritative measurement: 19 taps / 21.2 s / all 5 saved** |
| `w17_collapsed_trap.js` | `data-open="false"`, `height=0`, values discarded, server keeps 1 exercise |
| `w20_stats_periods.js` | stats default empty vs «Всё время» 180 t / 9 workouts |
| `w21_planprefill.js` | plan day 4 «Верх B» exists, diary stays at 0 упр. |
| `w23_notes.js` | notes import: 5.0 s, correct summary + warning |
| `w24_offline.js` | offline error + automatic recovery |

## 8. Prioritised fix list

1. **P0-2** `DateSelector.js:322-334` — one-line guard (`if (diaryMode) return;`) + positive mode test. *Wrong-date writes.*
2. **P0-1** `CoachDiaryBoard.js:668-673` — open the newly added card; stop dropping invalid rows silently (`:274-277`).
3. **P1-1** `CoachDiaryBoard.js:347-352` — don't show a red failure for an untouched exercise.
4. **P1-5** `Stats.js:904` — default scope to all-time / offer a fall-back in the empty state.
5. **P1-2** `CoachDiaryBoard.js:1037-1039, 1256-1258, 843-846` — localise `muscle_group`.
6. **P1-4** `CoachDiaryBoard.js:31-35` — prefill last session's weights per slug.
7. **§0.2** make `CoachDiaryBoard` plan-aware (pass the selected plan day's exercises) — removes the largest
   re-typing cost for the coach's most common case.
8. **P1-3** relabel the two entries on `CoachClient.js:373-416` by intent.
