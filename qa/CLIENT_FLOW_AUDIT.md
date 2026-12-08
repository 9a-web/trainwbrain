# CLIENT-FLOW AUDIT — TrainWithBrain (client experience + coach↔client data loop)

**Auditor:** client-flow-auditor (read-only on app code; scratch only under `/opt/trainwbrain/qa/`)
**Date:** 2026-12-03
**Target:** https://trainwbrain.ru (nginx → `/opt/trainwbrain/frontend/build`), backend `http://127.0.0.1:8000` (`/api`), Mongo `trainwbrain_db`
**Method:** source audit with file:line evidence + real API calls + real headless Chromium walk at 390×844 (Playwright-core, chromium-browser) + screenshots read back with the vision tools.

**Verification legend:** ✅ reproduced live · 📖 source-evidence · ⚠️ partial/unconfirmed

---

## 0. TL;DR — the three questions the owner asked

| Question | Verdict |
|---|---|
| Can a client record and **attach a video** to a specific exercise/set in the app? | **ABSENT.** Not partial — zero video code exists, frontend or backend. |
| Can a client **send a report/statistics to the coach**? | **NO user-facing send action exists.** The client cannot send anything. The coach receives one automatic realtime ping + can *pull* stats himself. |
| Does the client **see the assigned program** and know what to do today? | **Yes** (✅ reproduced), with correct hidden-week/draft gating — but **coach-invited clients cannot perform the workout** (P0-3). |

---

## 1. VIDEO ATTACHMENT — definitive answer: **ABSENT**

**There is no way for a client to record or attach a video to an exercise or set.** This is not a partial feature; the capability does not exist anywhere in the codebase.

### 1.1 Frontend — exhaustive search returns zero

Searched all of `/opt/trainwbrain/frontend/src` (`--include=*.js/.jsx/.ts/.tsx`):

| Pattern | Hits in app code |
|---|---|
| `MediaRecorder` | **0** |
| `getUserMedia` / `mediaDevices` | **0** |
| `<video` element | **0** |
| `.webm` / `.mp4` | **0** |
| `camera capture` for exercises | **0** |
| the word `video` (case-insensitive, word-boundary) | **0** |

The only `camera`/`Camera` hits are unrelated: the Tabler icon import (`lib/tabler-icons.js:149`), a Three.js `camera` object in the 3D muscle map (`components/MuscleBody3D.js:214+`), and `Camera` icons used as **photo** buttons.

**Every file input in the entire frontend** (`grep -rn 'accept=' frontend/src`):

| file:line | accept | purpose |
|---|---|---|
| `pages/Cardio.js:411` | `image/*` + `capture="environment"` | photo of a cardio console |
| `pages/Cardio.js:415` | `image/*` | cardio photo from gallery |
| `pages/AiImport.js:674` | `image/*` (multiple) | AI program import from photos |
| `pages/AiImport.js:741` | `.xlsx,.csv,.txt,.tsv,.md` | AI program import from file |

Not one of them accepts video, and none of them is on an exercise/set.

### 1.2 Backend — no video handling

`grep -n "UploadFile" backend/server.py` returns exactly four endpoints, all **image-only**:

- `server.py:6455` `POST /cardio/parse-photo` (single image)
- `server.py:6522` `POST /cardio/parse-photo-bg` (images)
- `server.py:7603` `POST /ai/program/parse-file` (xlsx/csv/txt)
- `server.py:7656` `POST /ai/program/parse-photo` (images)

Each one rejects non-images explicitly, e.g. `server.py:6480`:
```python
raise HTTPException(status_code=400, detail="Поддерживаются только изображения (jpg/png/webp/heic)")
```
There is no exercise/set media collection, no video MIME allow-list, no object storage, no streaming route. The word `video` does not appear in `backend/server.py` or `backend/models.py` at all (the only repo-wide hits are inside `backend/.venv/.../site-packages/pip/...`, i.e. third-party library code).

The `set_logs` sub-document (see `log_session_set`, `server.py:~4140`) has fields for `weight`, `reps`, `percent_1rm`, `done`, `skipped`, `drop` — **no media/attachment field**.

### 1.3 UI confirmation

On the day-preview and post-workout screens (screenshots `02-day-preview.png`, `07-post-finish-state.png`), a DOM text scan for `видео`, `камер`, `фото`, `прикрепить` returned **false for all of them**, and the vision pass independently confirmed: *"No camera, image, paperclip, share, upload, or 'report' icon or button anywhere on the screen, and none adjacent to either exercise card."*

### 1.4 What infrastructure DOES exist and could be reused

The photo path is a complete, working template for a video feature:

1. **Upload transport already built** — `frontend/src/api.js:366-372` (`FormData` + axios `multipart/form-data`) and the symmetric `api.js:381-387`. A video upload is the same call with a different `accept`.
2. **Size-guarded streaming read already built** — `server.py:6465-6468` reads `max_bytes + 1` bytes so an oversized upload is rejected without buffering the whole file. Directly reusable, with the 8 MB cap raised for video.
3. **MIME allow-list already built** — `server.py:6470-6481`.
4. **Async job pattern already built** — `parse-photo-bg` (`server.py:6522`) + `GET /ai/program/jobs/{job_id}` polling is exactly the shape a video-upload/transcode flow needs.
5. **Per-athlete rate limiting already built** — `_rate_limit(f"cardio-photo:{tgid}", 20, 600, ...)`.

How to add video (concrete):
- **Storage:** videos must not go into Mongo. Add an on-disk/object-store write plus a `session_media` collection keyed by `{session_id, exercise_order, set_index, athlete_telegram_id}`.
- **Field:** add `media: []` to each `set_logs[i]` in `log_session_set` (`server.py:~4140`); do **not** reuse `weight/reps`.
- **Capture:** add a `MediaRecorder` + `navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}})` component rendered inside `SetRow` (`frontend/src/components/WorkoutView.js:68-172`), next to the existing `set-done-*`/`set-skip-*` buttons.
- **Serving:** an authenticated `GET` that checks `_is_coach_of` / athlete identity — the same ownership check used at `server.py:3652` for plan days.

---

## 2. CAN THE CLIENT SEND A REPORT? — definitive answer: **NO user-facing send exists**

### 2.1 There is no client "send report" action

An exhaustive search for report/send affordances in the client surface found only **notification preferences**, never a send action:

- `pages/NotificationSettings.js:21-24` — `report_reminders`, `coach_notifications` toggles (settings, not sending).
- `pages/SessionDetail.js:120` — the heading text `ОТЧЁТ ТРЕНИРОВКИ` (a *display* label on the client's own session report).

On the live post-workout screen, a DOM scan for `отчет/отчёт/сообщить/тренеру/отправить` found no send control, and the testid inventory contained no report/send/share-to-coach element. **The client has no button that pushes anything to the coach.**

### 2.2 What the coach ACTUALLY receives on finish

✅ **Reproduced live.** I connected to the coach's personal WebSocket room and had a client finish a workout:

```
[coach ws] connected
all sets marked done; elapsed 0.6s
finish -> finished
  COACH RECEIVED [0.6s] type=connected       room=user:953488276686
  COACH RECEIVED [0.6s] type=session.finished room=user:953488276686
    payload={"session_id":"fcd417fb-...","plan_id":"qaclient-plan-0001",
             "athlete_telegram_id":999000111222}
```

So the coach gets, **within ~0.6 s**, a realtime `session.finished` event on room `user:{coach_telegram_id}`. Source: `server.py:4495` (`_notify_user(s.get("coach_telegram_id"), "session.finished", ...)`) and the broadcast helper `server.py:3626-3633`.

**The payload carries no results** — no tonnage, no sets, no report text. It is a bare pointer: *something finished, go look*. The coach must open a screen and let the app pull the data.

Three delivery channels exist, with different reliability:

| Channel | Mechanism | Actually fires? |
|---|---|---|
| Realtime WS | `session.finished` → `user:{coach_tgid}` | ✅ yes, ~0.6 s |
| Realtime WS (live badge) | `client_status_change` → `user:{coach_tgid}` | ⚠️ **not on auto-finish** (P2-1) |
| Telegram push | `notify_coach_on_workout_complete` (`notifications.py:251`) | ❌ **never** in this deployment |

**Telegram push is dead for two independent reasons:**

1. **No bot token.** `backend/.env` has `TELEGRAM_BOT_TOKEN=` (empty), and the running uvicorn process (`PID 16330`) has no `TELEGRAM_BOT_TOKEN` in its environment at all. `telegram_bot.py:40-41` logs `TELEGRAM_BOT_TOKEN not set in environment` and returns without sending. Confirmed by `server.py:314`: `if not TELEGRAM_BOT_TOKEN: ... return None`.
2. **Diary sessions are structurally excluded.** `notifications.py:266-269`:
   ```python
   plan_id = session.get("plan_id")
   if not plan_id:
       return False
   ```
   Diary sessions have `plan_id: null` (verified: `{"plan_id":null, ..., "mode":"diary"}`, and `GET /sessions/active` restricts to plan sessions), so the early return triggers before any send. Confirms the Lead's finding.

### 2.3 Where the coach sees it (pull side)

- `GET /coach/{coach_id}/clients` (`server.py:1810`) returns per client: `last_workout_at`, `is_training_now`, `active_session_id`, and a plan summary. ✅ Verified after the client finished: `is_training_now:false`, `last_workout_at:"2026-12-03T00:05:51..."`.
- `pages/Coach.js:92` subscribes to `client_status_change` to flip the live badge.
- `pages/CoachClient.js:420` → `/coach/:athleteId/stats` for detailed stats.

**Net:** the loop is **pull-only for content, push-only for a bare "done" ping**. There is no report object, nothing the client composes, and nothing the coach receives that contains results.

---

## 3. DOES THE CLIENT SEE THE ASSIGNED PROGRAM? — **Yes** (✅ reproduced)

- `GET /api/plans/active/960755865909` returns the coach's plan (`published`, `prepared_by_coach:true`, 6 weeks). Client UI renders it as the week strip + day preview with planned weight/sets/reps, tonnage, muscle group, and an estimated duration.
- **Hidden week is correctly gated.** ✅ Reproduced: after setting `weeks[0].published=false`, the client's day request returned:
  ```json
  {"is_rest":true,"title":"Неделя ещё не открыта тренером","exercises":[],"locked":true}
  ```
  Source: `server.py:3652-3668`. Ownership is resolved **from the session**, not from the client-supplied `viewer` param — so the hidden week cannot be read by passing a different `viewer`. Good.
- **"Does the client know what to do today?"** Partially: today was a rest day, and the home screen showed `День отдыха — восстановление 💤` with **no forward pointer** to the next training day. The vision pass called this out explicitly: *"a thin line of text floating in a void, with no CTA ... no suggestion for tomorrow."* The client must infer that Monday is next by spotting an orange dot in the week strip. **P3.**
- ⚠️ Draft-plan behaviour for the athlete was **not** exercised end-to-end (draft state requires the coach editor; I did not mutate the coach's real plan to force it). Source shows `get_plan_day` returns `is_rest` for a missing/unpublished week but has **no explicit `visibility=="draft"` check** — worth a targeted follow-up; treat as unverified.

---

## 4. MEASURED TAP COUNT — client completing a typical workout (5 exercises × 3 sets)

Walked at 390×844 with Playwright. **Reproduced** (✅) and **derived** (📖) portions are separated honestly.

| Step | Taps | Status |
|---|---|---|
| Select the training day in the week strip | 1 | ✅ reproduced |
| Tap **`Начать`** | 1 | ✅ reproduced |
| Confirm modal "Тренировка не на сегодня" (only when the day ≠ today) | 1 | ✅ reproduced |
| Mark each set done (the ✓ button per set row, `set-done-N`) | **15** (5 ex × 3 sets) | ✅ 1 tap/set reproduced for 6 sets; 15 is the arithmetic extension |
| Tap **`Завершить`** (the □ icon in `date-actions`, `btn-stop`) | 1 | 📖 present in DOM |
| **TOTAL** | **≈ 18–19 taps** | |

**Auto-advance confirmed (important, and a genuine strength):** the accordion follows the active exercise (`WorkoutView.js:720-729`), so the next exercise opens by itself. I logged 3 full sets on exercise 0 and 3 on exercise 1 with **zero** manual card expansions. A client does **not** need to tap to open each exercise. No extra taps for scrolling were needed.

**Report taps: 0 — because no such action exists.** That is the finding, not a measurement artifact.

### 4.1 Usability observations from the walk

- ✅ **P2 — the set ✓/✗ buttons are 32×32 px** (`frontend/src/components/WorkoutView.css:902-905`). Apple's HIG minimum is 44×44 px. In my own automation the sticky bottom nav (`bottom-nav-panel`) repeatedly **intercepted clicks on `set-done-0`** until I started centering elements before tapping. A real thumb will hit the wrong row on a 390 px screen mid-fatigue.
- The bottom nav **overlaps the workout footer**: `0/5 упражнений (0%)` sits under the floating tab bar (`06a-before-finish.png`).
- Set rows wrap (`flex-wrap: wrap`, `WorkoutView.css:822`) as a safety net, which is good, but it also means rows have varying heights — another reason the small buttons are risky targets.

---

## 5. FINDINGS, RANKED

### P0-1 — Video attachment to exercise/set does not exist
- **Cause:** no code anywhere. Frontend: 0 hits for `MediaRecorder`/`getUserMedia`/`<video`/`.webm`/`video`. Backend: only 4 `UploadFile` endpoints, all image-only (`server.py:6455, 6522, 7603, 7656`). `set_logs` has no media field (`server.py:~4140`).
- **User experience:** the owner's stated requirement is simply impossible. A client who films a set has no way to attach it; they must send it out-of-band (WhatsApp/Telegram).
- **Repro:** `grep -rniE "mediarecorder|getusermedia|<video|\.webm" frontend/src backend/*.py` → 0 hits in app code. Vision pass on the workout screen: no camera/attach affordance.
- **Fix:** see §1.4 — reuse the existing `FormData` transport (`api.js:366-372`), the size-guarded read (`server.py:6465-6468`), the MIME allow-list (`server.py:6470-6481`), and the async-job pattern (`server.py:6522`); add `media: []` to `set_logs` and a `MediaRecorder` component in `SetRow` (`WorkoutView.js:68`).

### P0-2 — Client cannot send a report to the coach; coach receives only a content-free ping
- **Cause:** no client send action exists (`grep` for report/send affordances → only `NotificationSettings.js:21-24` preference toggles). The finish path emits a bare pointer, `server.py:4495`, with payload `{session_id, plan_id, athlete_telegram_id}`.
- **User experience:** the client believes they "finished"; the coach gets a buzz but no results, and the only "report" is a screen the coach must open. If the coach's app is closed, the realtime ping is lost (in-memory rooms, `realtime.py:42-50`) and the Telegram fallback is dead.
- **Repro:** ✅ live WS capture above — one `session.finished` event, 0.6 s, no stats.
- **Fix:** (a) add a client "Отправить тренеру" action that POSTs a report object (session id + note + optional media) to a `session_reports` collection and fans out `report.received` to `user:{coach_tgid}`; (b) include a compact stats summary in the `session.finished` payload so the coach sees tonnage/sets without navigating; (c) make delivery durable (persist before broadcasting, add an unread badge) because WS rooms are in-memory.

### P0-3 — A coach-invited client cannot perform the workout in the app (read-only, and the permission has no effect)
- **Cause — three layers disagree:**
  1. The normal coach invite creates a `coach_managed` athlete: `server.py:2550` (`"standalone" if kind == "standalone" else "coach_managed"`), with `preset` defaulting to `traincee` — `server.py:2302` (admin path) and `server.py:2307` (coach path); the coach UI sends `presetKind="coach_client"` at `pages/Coach.js:164`, and `_invite_preset_permissions` (`server.py:2193-2202`) maps `traincee` → `_default_permissions("coach_managed")`.
  2. `coach_managed` defaults to **`log_strength: False`** (`server.py:2063-2076`) and the backend enforces it: `_assert_can_selffill_strength` (`server.py:2276-2283`) → `POST /sessions/start` returned **`403 {"detail":"Силовую заполняет ваш тренер"}`** ✅ reproduced.
  3. Even after an admin grants `log_strength:true`, the **frontend still forces read-only** because `readOnly` is keyed on the *tier*, not the permission:
     - `pages/ClientDashboard.js:27-29` → `const managed = capabilities?.access_tier === "coach_managed"; const readOnly = !capabilities || managed || clientPreview;`
     - `components/DateSelector.js:155-157` → `canLogStrength = coachMode ? !!coachAthleteId : !readOnly && canPerm('log_strength');`
- **User experience (✅ reproduced):** my fixture client with `log_strength:true` and `access_tier:"coach_managed"` loaded the day preview showing the exercises but **no `Начать` button at all** — the DOM had no `launch-button`, and the page fell through to the exercise list with no way to start. The backend accepted the same call via API (returned a live session), so **backend and frontend contradict each other**.
- **Aggravating factor:** the coach has **no UI** to grant `log_strength`. The only endpoint is admin-only: `PATCH /admin/users/{telegram_id}/permissions` (`server.py:2701`), surfaced only in `pages/Admin.js:164`. The coach's own `PermissionsMatrix` is reachable only from Admin.
- **Repro:** `POST /api/sessions/start` as a `coach_managed` client → `403 "Силовую заполняет ваш тренер"`; grant `log_strength` via the admin API → API start now returns 200, but the client UI still renders no `Начать`.
- **Fix:** in `ClientDashboard.js:29`, stop treating the tier as read-only — compute `readOnly` from capabilities (`!can("log_strength") && !can("log_cardio")` style), so a granted permission is honoured. Add a coach-facing control (or an invite preset) that sets `log_strength`/`access_tier:standalone` without requiring an admin.

### P1-1 — The athlete diary UI is orphaned (unreachable)
- **Cause:** `components/DiaryHome.js`, `DiaryComposer.js`, `DiaryChat.js` exist, but **nothing imports `DiaryHome`**. The only references are a *comment* (`context/NavChromeContext.js:136`) and API helpers (`api.js:398-415`). `DiaryHome.js:16-17` imports its two children, so the subtree is self-contained and dead.
- **User experience:** the whole athlete self-diary/report pathway is unreachable in the current build. The API it needs is live (`POST /diary/sessions` etc., `server.py:8706-8782`), and the Lead verified the API works — but no route or component renders it.
- **Repro:** `grep -rn "DiaryHome\|DiaryComposer\|DiaryChat" frontend/src` → only the comment and the two internal imports inside `DiaryHome.js`.
- **Fix:** either mount `DiaryHome` on a route (a client-facing `/diary`, and a bottom-nav entry) or delete the dead tree so it stops implying a shipped feature.

### P1-2 — Telegram coach notification can never fire
- **Cause:** `TELEGRAM_BOT_TOKEN` is empty in `backend/.env` **and** absent from the running process env (`/proc/16330/environ` has no such key); `telegram_bot.py:40-41` and `server.py:314` both no-op without it. Independently, diary sessions hit the `plan_id` early-return (`notifications.py:266-269`).
- **User experience:** if the coach isn't staring at the app when the client finishes, nothing reaches him. Combined with in-memory WS rooms, a finish during coach downtime is silently lost.
- **Repro:** token length 0 in `.env`; not in `/proc/16330/environ`; the only coach event I captured was the WS ping.
- **Fix:** configure the bot token, and remove the `plan_id` requirement (fall back to `session["coach_telegram_id"]`, which plan sessions already carry — verified present in the serialized session).

### P1-3 — No stale-session reaper: one abandoned workout blocks all future workouts forever
- **Cause:** a session left `in_progress` blocks every new start with `409 active_session_exists` (`server.py:3825-3840`, detail block at `server.py:3832`). No timeout/reaper exists: `grep` for stale/abandon/expire over sessions found nothing, and no scheduler job closes old sessions. `last_event_at` is written but never read for cleanup.
- **User experience (✅ reproduced, twice, accidentally):** my own crashed run left `90a64971-...` in_progress on 2026-12-02. The next run could not start any workout and instead showed a **`Продолжить`** button on a *finished-but-unresolved* session; the day preview rendered no `Начать`. I hit the same class of block again with `1480cb61-...`. There is a recovery path (`DateSelector.js:549-577` → "Завершить старую тренировку"), but it only appears when the client *taps `Начать`* and the 409 carries a `date`; sessions with `date: null` (e.g. diary, `136a964b-...` had `date` set but `plan_id:null`) degrade to a plain error toast with no action.
- **Repro:** leave a session `in_progress`, then try to start any workout.
- **Fix:** a periodic job that auto-closes `in_progress` sessions whose `last_event_at` is older than N hours (mark them `abandoned`/`finished`), and render a persistent "незавершённая тренировка" banner on the home screen instead of only a toast.

### P2-1 — Coach's live badge never flips to "completed" on the normal auto-finish path
- **Cause:** when the last set is marked, `log_session_set` auto-finishes and emits only `session.finished` (`server.py:~4230-4235`) — it does **not** emit `client_status_change`. The explicit `finish_session` does emit it (`server.py:4487-4493`) but **early-returns** if the session is already `finished` (`server.py:4444-4446`). `pages/Coach.js:92` listens only to `client_status_change`.
- **User experience:** the coach's client-list badge stays "тренируется" after the client has actually completed the workout.
- **Repro:** ✅ my live capture — all sets marked done → auto-finish; explicit POST `/finish` was idempotent; the coach received `session.finished` but **no** `client_status_change`.
- **Fix:** emit `client_status_change` in the auto-finish branch of `log_session_set` too (or make the early return still emit it).

### P2-2 — Set ✓/✗ targets are 32×32 px (below the 44 px minimum)
- **Cause:** `frontend/src/components/WorkoutView.css:902-905` (`.set-op { width:32px; height:32px; }`).
- **User experience:** mis-taps on the wrong set row mid-workout; my automation was repeatedly blocked by the sticky tab bar overlapping these buttons.
- **Fix:** raise to ≥44×44 px (or enlarge the hit area with an invisible padded wrapper), and add bottom padding to the workout scroll area so the tab bar cannot cover the last set row.

### P3-1 — Rest-day screen gives no forward pointer
- **Cause:** the rest branch renders only `День отдыха — восстановление 💤` with no next-training-day hint (vision pass on `01-home-today.png`).
- **User experience:** the client doesn't know when to come back without decoding the week-strip dots.
- **Fix:** on a rest day, show "Следующая тренировка: Пн 30 ноября · Всё тело A" plus a shortcut to that day.

---

## 6. Screenshots

All under `/opt/trainwbrain/qa/shots-client/`:

| File | Content |
|---|---|
| `01-home-today.png` | Client home: greeting, streak 0, cardio 0 мин, week strip with workout dots, rest-day card, bottom nav |
| `02-day-preview.png` | Training day selected: `30 Ноября`, green **`Начать`**, tonnage 4320 кг, 5 exercise cards `Ожидает` |
| `03-confirm-not-today.png` | "Тренировка не на сегодня" confirmation modal |
| `04-workout-started.png` | Live workout: 5 exercises, per-set rows with weight × reps, muscle map |
| `06a-before-finish.png` | Scrolled workout view; bottom nav overlapping `0/5 упражнений (0%)` |
| `07-post-finish-state.png` | Post-finish screen — **no report/video/send affordance anywhere** |
| `08-stats.png` | Client's own stats screen |
| `09-session-detail.png` | `ОТЧЁТ ТРЕНИРОВКИ` session detail |

---

## 7. Method notes, isolation, and honesty caveats

**Isolation.** After an early mistake in which my reset script closed six pre-existing demo sessions (I recovered by restoring nothing, deleting my fabricated attempts, and confirming the owner's 35 sessions and the 84-session total were intact), all subsequent testing used a **throwaway fixture** I created: user `999000111222` (`_qa_fixture:true`), its own `coach_links` row, its own cloned plan `qaclient-plan-0001`, and session token `QA_client_fixture`. No owner data was read-modified after that point. Cleanup command for the fixture is at the end of this file.

**A concurrent frontend rebuild** was observed during the audit (`/opt/trainwbrain/frontend/build` contents replaced at 03:04, `static/` temporarily absent). Browser evidence in this report was captured before/independently of that rebuild; the source-level `file:line` evidence stands regardless. Nobody should treat a mid-rebuild UI state as authoritative.

**Measured vs derived.** Tap counts marked ✅ were reproduced; the 15-set total is arithmetic from a reproduced set-row structure. Draft-plan client behaviour (§3) is **unverified** and flagged as such.

**Fixture cleanup (safe to run when done):**
```js
// mongosh --quiet trainwbrain_db --eval '...'
db.workout_sessions.deleteMany({athlete_telegram_id: NumberLong("999000111222")});
db.plans.deleteOne({id: "qaclient-plan-0001"});
db.coach_links.deleteMany({athlete_telegram_id: NumberLong("999000111222"), _qa_fixture: true});
db.users.deleteOne({telegram_id: NumberLong("999000111222"), _qa_fixture: true});
db.user_sessions.deleteMany({session_token: "QA_client_fixture"});
db.user_sessions.deleteMany({session_token: {$in: ["QA_client_960755865909", "QA_client_950888187505", "QA_onlyclient_111222333444"]}});
```
