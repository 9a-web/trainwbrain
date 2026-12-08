import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Plus, ChevronLeft, ChevronRight, Trash2, Zap,
  Square, Pencil, History, Radio, ChevronDown, MessageSquareText, AlertTriangle,
  CloudOff, RefreshCw, X, Scale,
} from "@/lib/tabler-icons";
import { toast } from "@/lib/toast";
import {
  coachGetActiveDiary, coachListDiarySessions, coachCreateDiarySession,
  coachUpdateDiarySession, coachDeleteDiarySession,
} from "@/api";
import { useRealtime } from "@/hooks/useRealtime";
import ExercisePickerModal from "@/components/ExercisePickerModal";
import Collapse from "@/components/Collapse";
import { haptic, hapticNotify } from "@/lib/platform";
import { apiErrorText as errText, apiErrorCode } from "@/lib/apiError";
import CalibrationIndicator from "@/components/CalibrationIndicator";
import CalibrationModal from "@/components/CalibrationModal";
import { getCalibrationByExercise } from "@/api";
import { MUSCLE_LABELS } from "@/lib/muscles";
import "@/pages/CoachDiary.css";
import "@/components/CoachDiaryBoard.css";
import "@/components/WorkoutView.css";
import "@/components/CalibrationIndicator.css";

const MAX_SET_ROWS = 20;
const MAX_SETS_PER_ROW = 30;
const MAX_REPS = 500;
const MAX_WEIGHT = 2000;
// Столько же упражнений принимает бэкенд (server.py: DIARY_MAX_EXERCISES).
const MAX_EXERCISES = 40;
const AUTOSAVE_MS = 800;

const emptySet = () => ({ weight: "", sets: "1", reps: "" });
const emptyExercise = () => ({
  name: "", slug: null, exercise_id: null, muscle_group: null,
  is_accessory: false, sets: [emptySet()], notes: "",
});

const toISO = (d) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};
const todayISO = () => toISO(new Date());
const dayOf = (value) => String(value || "").slice(0, 10);

const fmtDate = (iso) => {
  if (!iso) return "";
  try {
    const d = new Date(`${dayOf(iso)}T12:00:00`);
    return d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
  } catch (e) {
    return iso;
  }
};
const fmtShortDate = (iso) => {
  if (!iso) return "";
  try {
    return new Date(`${dayOf(iso)}T12:00:00`)
      .toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  } catch (e) {
    return iso;
  }
};
const fmtTimer = (sec) => {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
    : `${m}:${String(r).padStart(2, "0")}`;
};

/** Сложность (score 0..100) → текстовый уровень, как в «Плане». */
const _fmtDifficulty = (score) => {
  if (score == null || !Number.isFinite(Number(score))) return "—";
  const levels = [
    { max: 14, label: "Очень легко" },
    { max: 26, label: "Легко" },
    { max: 38, label: "Средне" },
    { max: 50, label: "Тяжело" },
    { max: 999, label: "Очень тяжело" },
  ];
  for (const l of levels) { if (Number(score) <= l.max) return l.label; }
  return "—";
};

const newClientKey = () => {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  } catch (e) { /* игнорируем: fallback ниже */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
};

/** Схема подхода из ответа сервера → строка ввода. */
const schemeToRow = (sc) => ({
  weight: sc?.weight === null || sc?.weight === undefined ? "" : String(sc.weight),
  sets: String(Math.max(1, Math.min(MAX_SETS_PER_ROW, Number(sc?.sets) || 1))),
  reps: sc?.reps === null || sc?.reps === undefined
    ? ""
    : String(Math.min(MAX_REPS, Math.max(0, Number(sc.reps) || 0))),
  // Дроп-сет переживает открытие записи на правку: иначе сброс веса
  // превратился бы в два независимых подхода и связь потерялась бы.
  drop: sc?.drop === 1 || sc?.drop === 2 ? sc.drop : null,
});

const sessionToDraft = (s) => {
  const exs = (s.exercises || []).map((ex) => {
    const scheme = (ex.sets_scheme && ex.sets_scheme.length) ? ex.sets_scheme : [];
    const doneLogs = (ex.set_logs || []).filter((l) => l.done && !l.skipped);
    const src = scheme.length ? scheme : doneLogs;
    const accessory = !!ex.is_accessory;
    const sets = (src.length ? src : (accessory ? [] : [{ weight: "", sets: 1, reps: 10 }]))
      .slice(0, MAX_SET_ROWS)
      .map(schemeToRow);
    return {
      name: ex.exercise_name || "",
      slug: ex.exercise_slug || null,
      exercise_id: ex.exercise_id || null,
      muscle_group: ex.muscle_group || null,
      is_accessory: accessory,
      sets,
      notes: ex.comment || ex.notes || "",
    };
  });
  return {
    date: dayOf(s.date) || todayISO(),
    title: s.title || "",
    notes: s.notes || "",
    exercises: exs.length ? exs : [emptyExercise()],
  };
};

/**
 * Единый словарь групп мышц для дневника: слаг/буква → русская подпись.
 *
 * База — общий словарь проекта (@/lib/muscles), чтобы дневник не расходился
 * с картой мышц и планом. Сверху — короткие тренерские подписи и легаси-группы
 * дневника (legs, back, core, shoulders), которых в общей карте нет.
 */
const MUSCLE_LETTER_LABELS = {
  "Н": "Ноги", "Г": "Грудь", "С": "Спина", "П": "Плечи", "Р": "Руки", "К": "Кор",
};
const MUSCLE_LABEL_RU = {
  chest: "Грудь",
  quads: "Квадрицепс",
  legs: "Ноги",
  back: "Спина",
  shoulders: "Плечи",
  core: "Пресс",
  arms: "Руки",
  full_body: "Всё тело",
  cardio: "Кардио",
};
/** Слаг группы мышц → человекочитаемая русская подпись (никогда не сырой английский). */
const muscleLabelRu = (key) => {
  const raw = String(key == null ? "" : key).trim();
  if (!raw) return "";
  if (MUSCLE_LETTER_LABELS[raw]) return MUSCLE_LETTER_LABELS[raw];
  const k = raw.toLowerCase();
  const known = MUSCLE_LABEL_RU[k] || MUSCLE_LABELS[k];
  if (known) return known;
  const human = raw.replace(/[_-]+/g, " ").trim();
  return human.charAt(0).toUpperCase() + human.slice(1);
};

/** Упражнение из planPrefill → карточка черновика (контракт согласован с WS2). */
const prefillExerciseToDraft = (ex) => {
  const accessory = !!ex?.is_accessory;
  const scheme = (Array.isArray(ex?.sets_scheme) ? ex.sets_scheme : []).slice(0, MAX_SET_ROWS);
  return {
    name: (ex?.name || "").trim(),
    slug: ex?.exercise_slug || null,
    exercise_id: ex?.exercise_id || null,
    muscle_group: ex?.muscle_group || null,
    is_accessory: accessory,
    // Подсобные — без подходов, остальным строки из плана (вес, если он задан).
    sets: accessory ? [] : (scheme.length ? scheme.map(schemeToRow) : [emptySet()]),
    notes: "",
  };
};

const countSets = (ex) => (ex.is_accessory
  ? 0
  : (ex.sets || []).reduce((a, s) => a + (Number(s.sets) || 0), 0));
const tonnage = (ex) => (ex.is_accessory ? 0 : (ex.sets || []).reduce(
  (a, s) => a + ((Number(s.weight) || 0) * (Number(s.sets) || 0) * (Number(s.reps) || 0)), 0));
const filledRows = (ex) => (ex.sets || []).filter(
  (s) => (Number(s.sets) || 0) > 0 && (Number(s.reps) || 0) > 0);

/**
 * Прошлый рабочий вес по упражнению из уже загруженной истории дневника.
 *
 * Тренер заполняет одни и те же упражнения из недели в неделю, и самый частый
 * вопрос при вводе — «а сколько он поднимал в прошлый раз». Считаем по
 * `sets_scheme` прошлых записей: берём максимальный вес подхода, чтобы подсказка
 * была рабочим весом, а не разминочным. Ничего не сохраняем — только плейсхолдер.
 *
 * @returns {{weight: number, date: string|null, reps: number|null}|null}
 */
const lastWeightFor = (history, ex) => {
  const slug = (ex?.slug || "").trim();
  const name = (ex?.name || "").trim().toLowerCase();
  if (!slug && !name) return null;
  // История приходит от новых записей к старым, но не полагаемся на порядок.
  const sorted = [...(history || [])].sort((a, b) => String(b?.date || "").localeCompare(String(a?.date || "")));
  for (const s of sorted) {
    if (!s || s.status === "in_progress") continue;
    for (const e of (s.exercises || [])) {
      const sameSlug = slug && e.exercise_slug === slug;
      const sameName = !slug && name && (e.exercise_name || "").trim().toLowerCase() === name;
      if (!sameSlug && !sameName) continue;
      const rows = (e.sets_scheme || []).filter((r) => (Number(r?.weight) || 0) > 0);
      if (!rows.length) continue;
      const best = rows.reduce((a, r) => ((Number(r.weight) || 0) > (Number(a.weight) || 0) ? r : a), rows[0]);
      const reps = rows.map((r) => Number(r.reps) || 0).filter((x) => x > 0);
      return {
        weight: Number(best.weight),
        date: s.date || null,
        reps: reps.length ? Math.max(...reps) : null,
      };
    }
  }
  return null;
};

/**
 * CoachDiaryBoard — «Дневник» тренера: карточки упражнений подопечного.
 *
 * Работает и как живая запись (автосохранение в in_progress), и как запись
 * после тренировки. Тот же компонент используется на главном экране тренера
 * и на странице клиента, поэтому дизайн карточек единый.
 *
 * Гарантии сохранности данных (см. save-очередь ниже):
 *  • все сохранения идут строго по очереди — поздние правки никогда не
 *    «обгоняют» ранние и не теряются, пока идёт запрос;
 *  • дата записи фиксируется в момент загрузки/создания (recordDateRef), поэтому
 *    переключение дня не «перетаскивает» вчерашнюю запись на сегодня;
 *  • повторное создание идемпотентно (client_key), правка — с проверкой
 *    version: при конфликте подхватываем серверную версию и повторяем один раз;
 *  • при уходе со страницы с несохранёнными правками браузер предупреждает.
 */
export default function CoachDiaryBoard({
  coachId, athlete, initialDate = null, selectedDate = null, dateLocked = false,
  compact = false, embedded = false, onSaved = null, onChanged = null,
  onDateChange = null, onRequestPlan = null, planPrefill = null,
}) {
  const athleteId = athlete?.telegram_id || null;
  // Встроенный режим: дату задаёт общий селектор даты (как в «Плане»).
  const targetDate = dayOf(selectedDate || initialDate) || todayISO();
  const [date, setDate] = useState(targetDate);
  const [title, setTitle] = useState("");
  const [sessionNotes, setSessionNotes] = useState("");
  const [exercises, setExercises] = useState([emptyExercise()]);
  const [session, setSession] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  // Янтарная подсказка (не сбой): «ещё не заполнено» / «значение вне диапазона».
  const [hint, setHint] = useState(null);
  // Применённое предзаполнение из плана: { key, title } — рисует баннер.
  const [planFill, setPlanFill] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTarget, setPickerTarget] = useState(null);
  const [live, setLive] = useState(true);
  const [showHistory, setShowHistory] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [openIdx, setOpenIdx] = useState(0);
  const [calibrationFor, setCalibrationFor] = useState(null); // { index, exercise }
  const [calibrations, setCalibrations] = useState({}); // slug -> point
  const [calibrationOpen, setCalibrationOpen] = useState(false);

  const stateRef = useRef({});
  const sessionRef = useRef(null);
  const hydratingRef = useRef(false);
  const revisionRef = useRef(0);
  const dirtyRef = useRef(false);
  const savingCountRef = useRef(0);
  const saveRef = useRef(null);
  const flushRef = useRef(null);
  const chainRef = useRef(Promise.resolve());
  const clientKeyRef = useRef(newClientKey());
  const recordDateRef = useRef(targetDate);
  const dateRef = useRef(targetDate);
  const autoTimerRef = useRef(null);
  const ownerRef = useRef(athleteId);
  // key последнего применённого planPrefill: не пересеиваем один и тот же день.
  const appliedPrefillKeyRef = useRef(null);
  // Дата, для которой загрузка дневника уже завершилась (гейт для предзаполнения).
  const loadedDateRef = useRef(null);

  const hasContent = exercises.some(
    (e) => !!e.name && (e.is_accessory || (e.sets || []).length > 0));

  useEffect(() => { sessionRef.current = session; }, [session]);
  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);
  useEffect(() => { dateRef.current = date; }, [date]);
  useEffect(() => {
    stateRef.current = { date, title, sessionNotes, exercises, session, live };
  }, [date, title, sessionNotes, exercises, session, live]);

  const applyDraft = useCallback((s) => {
    hydratingRef.current = true;
    revisionRef.current += 1;
    const draft = sessionToDraft(s);
    sessionRef.current = s;
    recordDateRef.current = draft.date;
    setSession(s);
    setDate(draft.date);
    setTitle(draft.title);
    setSessionNotes(draft.notes);
    setExercises(draft.exercises);
    setOpenIdx(draft.exercises.findIndex((e) => e.name));
    setDirty(false);
    dirtyRef.current = false;
    setNotice(null);
    setHint(null);
    setPlanFill(null);
    appliedPrefillKeyRef.current = null;
    // Используем Promise.resolve().then() вместо setTimeout — гарантирует,
    // что все setState-батчи React 19 обработаются ДО сброса флага,
    // исключая race condition с автосохранением.
    Promise.resolve().then(() => { hydratingRef.current = false; });
  }, []);

  const resetDraft = useCallback((forcedDate) => {
    hydratingRef.current = true;
    revisionRef.current += 1;
    const d = dayOf(forcedDate) || dateRef.current;
    sessionRef.current = null;
    recordDateRef.current = d;
    clientKeyRef.current = newClientKey();
    setSession(null);
    setDate(d);
    setTitle("");
    setSessionNotes("");
    setExercises([emptyExercise()]);
    setOpenIdx(0);
    setDirty(false);
    dirtyRef.current = false;
    setError(null);
    setNotice(null);
    setHint(null);
    setPlanFill(null);
    appliedPrefillKeyRef.current = null;
    Promise.resolve().then(() => { hydratingRef.current = false; });
  }, []);

  const refreshHistory = useCallback(async () => {
    if (!coachId || !athleteId) return [];
    try {
      const data = await coachListDiarySessions(coachId, athleteId, { limit: 40 });
      const list = data?.sessions || [];
      setHistory(list);
      return list;
    } catch (e) {
      return [];
    }
  }, [coachId, athleteId]);

  const markDirty = useCallback(() => {
    revisionRef.current += 1;
    dirtyRef.current = true;
    setDirty(true);
    setError(null);
    // Подсказка относилась к прошлому состоянию — после правки она устарела.
    setHint(null);
  }, []);

  /** Собирает payload из текущего состояния + текст проблемы, если он невалиден. */
  const buildPayload = useCallback((snap, status, frozenDate) => {
    const exs = [];
    let problem = null;
    for (const e of (snap.exercises || [])) {
      const name = (e.name || "").trim();
      if (!name) continue;
      const accessory = !!e.is_accessory;
      const rows = [];
      for (const s of (e.sets || []).slice(0, MAX_SET_ROWS)) {
        const sets = Number(s.sets) || 0;
        const reps = Number(s.reps) || 0;
        if (sets <= 0 || reps <= 0) continue;
        let weight = null;
        if (s.weight !== "" && s.weight !== null && s.weight !== undefined) {
          weight = Number(s.weight);
          if (!Number.isFinite(weight) || weight < 0 || weight > MAX_WEIGHT) {
            problem = problem || `«${name}»: некорректный вес`;
            continue;
          }
        }
        const row = {
          weight,
          sets: Math.max(1, Math.min(MAX_SETS_PER_ROW, Math.round(sets))),
          reps: Math.max(0, Math.min(MAX_REPS, Math.round(reps))),
        };
        if (s.drop === 1 || s.drop === 2) row.drop = s.drop;
        rows.push(row);
      }
      if (!accessory && !rows.length) {
        // Карточка без единого заполненного подхода — это «ещё не заполнено»,
        // а не сбой: не отправляем её и НЕ помечаем ошибкой, иначе красный
        // баннер блокировал бы сохранение остальных упражнений.
        continue;
      }
      exs.push({
        name,
        exercise_slug: e.slug || null,
        exercise_id: e.exercise_id || null,
        muscle_group: e.muscle_group || null,
        is_accessory: accessory,
        notes: (e.notes || "").trim() || null,
        sets_scheme: accessory ? [] : rows,
      });
    }
    if (!exs.length) problem = problem || "Добавьте хотя бы одно упражнение";
    // frozenDate фиксируется в момент постановки в очередь (flushRef),
    // чтобы быстрые переключения дат не перезаписали черновик под новой датой.
    const payload = {
      date: frozenDate || recordDateRef.current,
      title: (snap.title || "").trim() || undefined,
      notes: (snap.sessionNotes || "").trim() || undefined,
      exercises: exs,
    };
    if (status) payload.status = status;
    return { payload, problem };
  }, []);

  /** Одно сохранение (вызывается только из очереди). */
  const doSave = useCallback(async ({ status, silent = false, autosave = false, strictStatus = false, frozenDate } = {}) => {
    if (!coachId || !athleteId) return null;
    const snap = stateRef.current;
    const { payload, problem } = buildPayload(snap, status, frozenDate);
    const hasAny = !!sessionRef.current || (snap.exercises || []).some((e) => (e.name || "").trim());
    if (!hasAny) return null;
    if (problem) {
      // Проблема валидации (например, вес вне диапазона) — янтарная подсказка,
      // а не красная ошибка: красный оставлен строго для сбоя сети/5xx (catch ниже).
      // «Добавьте хотя бы одно упражнение» при уже выбранном упражнении — шум:
      // незаполненную карточку и так подсвечивает unfilledHint ниже.
      const hasNamedEx = (snap.exercises || []).some((e) => (e.name || "").trim());
      if (problem === "Добавьте хотя бы одно упражнение" && hasNamedEx) {
        setHint(null);
        return null;
      }
      setHint(problem);
      setError(null);
      if (!autosave && !silent) { hapticNotify("warning"); toast.info(problem); }
      return null;
    }
    const revAtStart = revisionRef.current;
    savingCountRef.current += 1;
    setSaving(true);
    try {
      let res = null;
      let attempt = 0;
      // Одна повторная попытка при конфликте версий (и при «уже есть live-запись»).
      for (;;) {
        try {
          if (sessionRef.current?.id) {
            const body = { ...payload };
            if (Number.isFinite(Number(sessionRef.current.version))) {
              body.version = Number(sessionRef.current.version);
            }
            res = await coachUpdateDiarySession(coachId, athleteId, sessionRef.current.id, body);
          } else {
            const st = payload.status || (snap.live ? "in_progress" : "finished");
            res = await coachCreateDiarySession(coachId, athleteId, {
              ...payload, status: st, client_key: clientKeyRef.current,
            });
          }
          break;
        } catch (e) {
          const code = apiErrorCode(e);
          const detail = e?.response?.data?.detail;
          if (attempt < 1 && code === "version_conflict" && detail?.session?.id) {
            attempt += 1;
            sessionRef.current = detail.session;
            setSession(detail.session);
            continue;
          }
          if (attempt < 1 && code === "active_diary_exists" && detail?.session?.id) {
            // Живая запись уже открыта — подхватываем её (любую дату).
            attempt += 1;
            sessionRef.current = detail.session;
            setSession(detail.session);
            if (detail.date && dayOf(detail.date) !== recordDateRef.current) {
              setDate(dayOf(detail.date));
              recordDateRef.current = dayOf(detail.date);
              if (onDateChange) onDateChange(dayOf(detail.date));
            }
            setNotice(detail.message || null);
            continue;
          }
          if (attempt < 1 && code === "active_session_exists" && !strictStatus
              && !sessionRef.current?.id) {
            // Атлет сейчас тренируется по плану: не теряем введённое — сохраняем
            // обычной записью после тренировки (живой режим недоступен).
            attempt += 1;
            setNotice("Атлет тренируется по плану — запись сохранена без «живого» режима");
            res = await coachCreateDiarySession(coachId, athleteId, {
              ...payload, status: "finished", client_key: clientKeyRef.current,
            });
            break;
          }
          throw e;
        }
      }

      sessionRef.current = res;
      recordDateRef.current = dayOf(res?.date) || recordDateRef.current;
      setSession(res);
      if (res?.client_key) clientKeyRef.current = res.client_key;
      // Не гасим «есть изменения», если пользователь успел что-то поправить,
      // пока запрос был в пути: такие правки отправит следующий проход очереди.
      if (revisionRef.current === revAtStart) {
        setDirty(false);
        dirtyRef.current = false;
      }
      setError(null);
      setHint(null);
      if (!autosave && !silent) {
        hapticNotify("success");
        toast.success(res?.status === "in_progress"
          ? "Запись сохранена — тренировка идёт"
          : "Тренировка сохранена");
      }
      refreshHistory();
      if (onChanged) onChanged(res);
      if (onSaved && !autosave) onSaved(res);
      return res;
    } catch (e) {
      let msg = errText(e);
      const detail = e?.response?.data?.detail;
      // Открытая живая запись за ДРУГОЙ день: подсказываем, где её искать.
      if (apiErrorCode(e) === "active_diary_exists" && detail?.date) {
        msg = `${msg} Запись от ${fmtShortDate(detail.date)}${detail.title ? ` · ${detail.title}` : ""}.`;
      }
      setError(msg);
      if (!autosave) {
        hapticNotify("error");
        toast.error(msg);
      }
      return null;
    } finally {
      savingCountRef.current = Math.max(0, savingCountRef.current - 1);
      if (!savingCountRef.current) setSaving(false);
      // Правки, пришедшие во время запроса, досылаем сами: эффект автопрогона
      // уже отработал и больше не запустится (deps не менялись).
      if (dirtyRef.current && !hydratingRef.current) {
        clearTimeout(autoTimerRef.current);
        autoTimerRef.current = setTimeout(() => {
          if (dirtyRef.current && !hydratingRef.current) {
            saveRef.current?.({ silent: true, autosave: true });
          }
        }, 250);
      }
    }
  }, [coachId, athleteId, buildPayload, refreshHistory, onSaved, onChanged]);

  // Сохранения строго последовательно: каждый следующий ждёт предыдущий.
  const queueSave = useCallback((opts = {}) => {
    const run = chainRef.current.catch(() => {}).then(() => doSave(opts));
    chainRef.current = run.catch(() => {});
    return run;
  }, [doSave]);

  saveRef.current = queueSave;
  /** Досохранить черновик (если есть правки) и дождаться записи. */
  flushRef.current = useCallback(() => {
    if (!dirtyRef.current) return Promise.resolve(null);
    // Замораживаем дату сейчас, чтобы при быстром переключении календаря
    // черновик сохранился под той датой, с которой ушли, а не под новой.
    const frozenDate = recordDateRef.current;
    return queueSave({ silent: true, autosave: true, frozenDate });
  }, [queueSave]);

  useEffect(() => () => clearTimeout(autoTimerRef.current), []);

  // Внешняя дата (общий селектор) → локальная.
  useEffect(() => {
    if (selectedDate && dayOf(selectedDate) !== date) setDate(dayOf(selectedDate));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate]);

  // Загрузка записи на выбранную дату. Сначала досохраняем текущий черновик
  // (recordDateRef — дата ЕГО записи), затем грузим выбранный день.
  useEffect(() => {
    if (!coachId || !athleteId) return undefined;
    let cancelled = false;
    setLoading(true);
    // Сменился подопечный — черновик предыдущего сохранять и показывать нельзя
    // (иначе запись одного атлета уехала бы другому).
    const ownerChanged = ownerRef.current !== athleteId;
    ownerRef.current = athleteId;
    if (ownerChanged) {
      hydratingRef.current = true;
      revisionRef.current += 1;
      sessionRef.current = null;
      clientKeyRef.current = newClientKey();
      recordDateRef.current = date;
      setSession(null);
      setTitle("");
      setSessionNotes("");
      setExercises([emptyExercise()]);
      setDirty(false);
      dirtyRef.current = false;
      setError(null);
      setNotice(null);
      setTimeout(() => { hydratingRef.current = false; }, 0);
    }
    (async () => {
      try {
        if (!ownerChanged) await flushRef.current?.();
        if (cancelled) return;
        const list = await refreshHistory();
        if (cancelled) return;
        const active = await coachGetActiveDiary(coachId, athleteId).catch(() => null);
        if (cancelled) return;
        const pick =
          (active && dayOf(active.date) === date ? active : null) ||
          list.find((s) => dayOf(s.date) === date && s.status === "in_progress") ||
          list.find((s) => dayOf(s.date) === date);
        if (pick) applyDraft(pick);
        else resetDraft(date);
      } catch (e) {
        if (!cancelled) setError(errText(e, "Не удалось загрузить дневник"));
      } finally {
        if (!cancelled) {
          setLoading(false);
          // День загружен: только теперь можно предзаполнять (см. эффект ниже).
          loadedDateRef.current = date;
        }
      }
    })();
    return () => { cancelled = true; };
  }, [coachId, athleteId, date, refreshHistory, applyDraft, resetDraft]);

  // Предзаполнение дня из плана (planPrefill от общего селектора даты, WS2 → WS1).
  // Заполняем ТОЛЬКО пустой черновик и только один раз на key: уже введённые
  // данные не перезаписываем никогда. Сами ничего не сохраняем — автосейв
  // включится, когда тренер что-то поправит.
  useEffect(() => {
    const pf = planPrefill;
    if (!pf || !pf.key) return;
    if (loading || loadedDateRef.current !== date) return;
    if (appliedPrefillKeyRef.current === pf.key) return;
    if (sessionRef.current) return;
    if ((exercises || []).some((e) => (e.name || "").trim())) return;
    const items = (pf.exercises || [])
      .filter((e) => e && (e.name || "").trim())
      .slice(0, MAX_EXERCISES);
    if (!items.length) return;
    appliedPrefillKeyRef.current = pf.key;
    setExercises(items.map(prefillExerciseToDraft));
    setOpenIdx(0);
    setHint(null);
    setPlanFill({ key: pf.key, title: (pf.title || "").trim() || null });
  }, [planPrefill, loading, date, exercises]);

  // Таймер живой тренировки.
  useEffect(() => {
    const started = session?.started_at;
    if (session?.status !== "in_progress" || !started) {
      if (session?.status === "finished") {
        const a = new Date(session.started_at || 0).getTime();
        const b = new Date(session.finished_at || Date.now()).getTime();
        setElapsed(Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, (b - a) / 1000) : 0);
      } else {
        setElapsed(0);
      }
      return undefined;
    }
    const tick = () => setElapsed(Math.max(0, (Date.now() - new Date(started).getTime()) / 1000));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [session?.status, session?.started_at, session?.finished_at]);

  // Автосохранение «вживую»: изменения уходят на сервер с небольшой задержкой.
  useEffect(() => {
    if (!dirty || !hasContent || hydratingRef.current) return undefined;
    const current = sessionRef.current;
    // «После тренировки» (live=false) без записи — сохраняем только кнопкой.
    if (!current && !live) return undefined;
    const status = current?.status === "in_progress" ? "in_progress"
      : current?.status === "finished" ? "finished"
        : (live ? "in_progress" : "finished");
    clearTimeout(autoTimerRef.current);
    autoTimerRef.current = setTimeout(() => {
      if (hydratingRef.current) return;
      saveRef.current?.({ status, silent: true, autosave: true });
    }, AUTOSAVE_MS);
    return () => clearTimeout(autoTimerRef.current);
  }, [dirty, hasContent, date, title, sessionNotes, exercises, live, session?.id, session?.status]);

  // Перед закрытием таба — предупредить о несохранённых правках.
  useEffect(() => {
    const handler = (e) => {
      if (!dirtyRef.current) return undefined;
      e.preventDefault();
      e.returnValue = "";
      return "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  // Realtime: другой экран/устройство обновил запись.
  const onRealtime = useCallback((evt) => {
    const t = evt?.type || "";
    if (!t.startsWith("diary.")) return;
    const payload = evt?.payload || {};
    const aid = payload.athlete_telegram_id;
    if (aid && aid !== athleteId) return;
    if (payload.actor === "coach") return; // наши собственные сохранения
    refreshHistory();
    if (t === "diary.deleted") {
      if (sessionRef.current?.id === payload.session_id) resetDraft();
      return;
    }
    const incoming = payload.session;
    if (!incoming) return;
    if (incoming.id === sessionRef.current?.id) {
      if (dirtyRef.current || savingCountRef.current) {
        setNotice("Запись изменена на другом устройстве — обновите, чтобы увидеть правки");
        return;
      }
      applyDraft(incoming);
    } else if (!sessionRef.current && !dirtyRef.current && dayOf(incoming.date) === recordDateRef.current) {
      applyDraft(incoming);
    }
  }, [athleteId, refreshHistory, resetDraft, applyDraft]);
  useRealtime({ planId: null, enabled: !!coachId, onEvent: onRealtime });

  // Загружаем калибровки для всех упражнений в списке (для бейджа в карточке).
  const calibrationsLoadedRef = useRef({});
  useEffect(() => {
    const slugs = [...new Set(
      (exercises || []).map((e) => e.slug).filter(Boolean)
    )];
    if (!slugs.length) return;
    for (const slug of slugs) {
      if (calibrationsLoadedRef.current[slug]) continue;
      calibrationsLoadedRef.current[slug] = true;
      getCalibrationByExercise(slug)
        .then((point) => {
          if (point) {
            setCalibrations((prev) => ({ ...prev, [slug]: point }));
          }
        })
        .catch(() => {});
    }
  }, [exercises]);

  const pickerTargetRef = useRef(null);

  const openPicker = (index) => {
    pickerTargetRef.current = index;
    setPickerTarget(index);
    setPickerOpen(true);
  };

  const openCalibration = (index) => {
    const ex = exercises[index];
    if (!ex?.slug) {
      toast.info("Сначала замените упражнение на каталоговое (оно нужно для калибровки)");
      return;
    }
    setCalibrationFor({ index, exercise: ex });
    setCalibrationOpen(true);
  };

  const handleCalibrationClose = (workingWeight) => {
    setCalibrationOpen(false);
    setCalibrationFor(null);
    // Обновляем калибровки в состоянии — бейдж обновится
    const ex = calibrationFor?.exercise;
    if (ex?.slug) {
      getCalibrationByExercise(ex.slug)
        .then((point) => {
          if (point) setCalibrations((prev) => ({ ...prev, [ex.slug]: point }));
        })
        .catch(() => {});
    }
    // Если найден рабочий вес и это «в самый раз» — подставляем в карточку
    if (workingWeight && calibrationFor) {
      const idx = calibrationFor.index;
      const exNew = exercises[idx];
      if (exNew?.name) {
        updateSet(idx, 0, "weight", String(workingWeight));
        toast.success(`Рабочий вес ${workingWeight} кг подставлен в карточку`);
      }
    }
  };

  const handlePicked = (ex) => {
    const target = pickerTargetRef.current;
    const isNewExercise = target === "new" || target === null || target === undefined;
    // Индекс карточки, которую надо открыть. Для новой карточки это длина
    // текущего списка: апдейтер setExercises React выполняет позже, поэтому
    // вычислить индекс «снаружи» через него нельзя. Раньше сюда при target
    // === "new" уходил undefined → isOpen был false у ВСЕХ карточек и дневник
    // сворачивал даже ту карточку, которую тренер только что заполнял.
    const openTarget = isNewExercise ? exercises.length : Number(target);
    setExercises((prev) => {
      const next = [...prev];
      if (isNewExercise) {
        next.push({
          ...emptyExercise(),
          name: ex.name,
          slug: ex.slug || null,
          exercise_id: ex.id || ex.exercise_id || null,
          muscle_group: ex.muscle_group || ex.primary_muscle || null,
        });
        return next;
      }
      const current = next[target] || emptyExercise();
      const sameName = (current.name || "") === ex.name;
      next[target] = {
        ...current,
        name: ex.name,
        slug: ex.slug || null,
        exercise_id: ex.id || ex.exercise_id || null,
        muscle_group: ex.muscle_group || ex.primary_muscle || null,
        // Сменили упражнение — вес/повторы прежнего больше не актуальны.
        sets: sameName ? current.sets : [emptySet()],
        notes: current.notes || "",
      };
      return next;
    });
    // Открываем именно добавленную/заменённую карточку (индекс может быть 0).
    setOpenIdx(Number.isInteger(openTarget) && openTarget >= 0 ? openTarget : null);
    setPickerOpen(false);
    pickerTargetRef.current = null;
    setPickerTarget(null);
    markDirty();
    haptic("light");
  };

  const updateExercise = (index, patch) => {
    setExercises((prev) => prev.map((e, i) => (i === index ? { ...e, ...patch } : e)));
    markDirty();
  };

  const updateSet = (exIndex, setIndex, field, value) => {
    setExercises((prev) => prev.map((e, i) => {
      if (i !== exIndex) return e;
      const sets = e.sets.map((s, si) => (si === setIndex ? { ...s, [field]: value } : s));
      return { ...e, sets };
    }));
    markDirty();
  };

  const addSet = (index) => {
    setExercises((prev) => prev.map((e, i) => {
      if (i !== index) return e;
      const last = e.sets[e.sets.length - 1] || emptySet();
      if (e.sets.length >= MAX_SET_ROWS) return e;
      // Новая строка — один подход с тем же весом; количество подходов
      // в строке редактируется отдельным полем «Подх.».
      return { ...e, is_accessory: false, sets: [...e.sets, { ...last, sets: "1" }] };
    }));
    setOpenIdx(index);
    markDirty();
    haptic("light");
  };

  const removeSet = (exIndex, setIndex) => {
    setExercises((prev) => prev.map((e, i) => {
      if (i !== exIndex) return e;
      const sets = e.sets.filter((_, si) => si !== setIndex);
      return { ...e, sets: sets.length ? sets : [emptySet()] };
    }));
    markDirty();
  };

  /**
   * Отметка дроп-сета на строке подходов.
   *
   * Дроп-сет — это сброс веса ВНУТРИ подхода без отдыха. В записи он выглядит
   * как две строки: первая — начало серии (drop=1), следующая — продолжение
   * (drop=2). Тап по «⚡» переключает строку по кругу: нет → начало → нет.
   * Продолжение ставится автоматически на следующую строку, чтобы тренеру не
   * приходилось помечать две строки вручную.
   */
  const cycleDrop = (exIndex, setIndex) => {
    setExercises((prev) => prev.map((e, i) => {
      if (i !== exIndex) return e;
      const sets = e.sets.map((s) => ({ ...s }));
      const cur = sets[setIndex] || {};
      if (cur.drop) {
        // Снимаем метку со строки и с её продолжения.
        cur.drop = null;
        const next = sets[setIndex + 1];
        if (next && next.drop === 2) next.drop = null;
      } else {
        cur.drop = 1;
        const next = sets[setIndex + 1];
        if (next && !next.drop) next.drop = 2;
      }
      return { ...e, sets };
    }));
    markDirty();
    haptic("light");
  };

  const removeExercise = (index) => {
    setExercises((prev) => {
      const next = prev.filter((_, i) => i !== index);
      return next.length ? next : [emptyExercise()];
    });
    // Корректируем openIdx после удаления. Используем функциональную форму,
    // чтобы работать с актуальным состоянием после рендера.
    setOpenIdx((cur) => {
      if (cur === null || cur === undefined || cur === index) return 0;
      if (typeof cur === "number" && cur > index) return cur - 1;
      return cur;
    });
    markDirty();
    haptic("light");
  };

  const addExercise = () => {
    // ref — источник истины для handlePicked: без сброса здесь мог остаться
    // индекс карточки, открытой ранее, и новое упражнение затёрло бы её.
    pickerTargetRef.current = "new";
    setPickerTarget("new");
    setPickerOpen(true);
    haptic("light");
  };

  const startLive = async () => {
    if (!hasContent) {
      toast.info("Сначала добавьте упражнение");
      return;
    }
    haptic("medium");
    const res = await queueSave({ status: "in_progress", strictStatus: true });
    if (res) setLive(true);
  };

  const finish = async () => {
    haptic("medium");
    await queueSave({ status: "finished", strictStatus: true });
  };

  const manualSave = async () => {
    await queueSave({
      status: session?.status === "in_progress" ? "in_progress"
        : (session?.status === "finished" ? "finished" : (live ? "in_progress" : "finished")),
      strictStatus: true,
    });
  };

  const openHistorySession = async (s) => {
    if (dirtyRef.current && !window.confirm("Несохранённые изменения будут потеряны. Открыть запись?")) return;
    await flushRef.current?.();
    applyDraft(s);
    if (onDateChange && s.date) onDateChange(dayOf(s.date));
    setShowHistory(false);
    haptic("light");
  };

  const deleteHistorySession = async (s) => {
    if (!window.confirm("Удалить эту запись?")) return;
    try {
      await coachDeleteDiarySession(coachId, athleteId, s.id);
      toast.success("Запись удалена");
      if (sessionRef.current?.id === s.id) resetDraft(date);
      await refreshHistory();
    } catch (e) {
      toast.error(errText(e, "Не удалось удалить запись"));
    }
  };

  const changeDate = async (delta) => {
    // Сначала дописываем текущий черновик под ЕГО датой, иначе запись
    // «переедет» на новый день (или перезапишет чужую).
    await flushRef.current?.();
    const d = new Date(`${dayOf(date) || todayISO()}T12:00:00`);
    d.setDate(d.getDate() + delta);
    const next = toISO(d);
    setDate(next);
    if (onDateChange) onDateChange(next);
    haptic("light");
  };

  const totalSets = useMemo(
    () => exercises.reduce((a, e) => a + (e.name ? countSets(e) : 0), 0), [exercises]);
  const totalTonnage = useMemo(
    () => Math.round(exercises.reduce((a, e) => a + (e.name ? tonnage(e) : 0), 0)), [exercises]);
  const filledCount = useMemo(() => exercises.filter((e) => e.name).length, [exercises]);

  const isLive = session?.status === "in_progress";
  const isFinished = session?.status === "finished";

  // Данные для блока статистики — как в WorkoutView (план), из сессии (или из черновика).
  const statsBlock = useMemo(() => {
    if (session?.stats) {
      const s = session.stats;
      const d = session.difficulty || {};
      const score = d.score;
      // Категория из ИИ-анализа (по истории весов клиента) приоритетнее:
      // она может отличаться от шкалы по баллу.
      const difficulty = d.category || (score != null ? _fmtDifficulty(score) : (s.difficulty || "—"));
      return {
        tonnage: Number(s.tonnage) || 0,
        group: s.group || "—",
        difficulty,
        difficultyReason: d.reason || "",
        difficultyAi: !!d.ai,
      };
    }
    // Черновик без сессии: считаем на лету.
    const group = exercises.reduce((acc, e) => e.muscle_group || acc, null);
    return { tonnage: totalTonnage, group: group || "—", difficulty: "—", difficultyReason: "", difficultyAi: false };
  }, [session, exercises, totalTonnage]);

  // Группа для блока статистики: и буква «Н» из плана, и слаг «legs» из
  // серверной статистики → одна русская подпись (общий словарь muscleLabelRu).
  const statsGroup = (() => {
    const g = statsBlock.group;
    if (!g || g === "—") return "—";
    return muscleLabelRu(g);
  })();

  // Янтарная подсказка «карточка ещё не заполнена»: выводится из состояния,
  // поэтому исчезает сама, как только тренер укажет подходы и повторы.
  const unfilledHint = useMemo(() => {
    const misses = (exercises || []).filter(
      (e) => (e.name || "").trim() && !e.is_accessory && !filledRows(e).length);
    if (!misses.length) return null;
    const names = misses.map((e) => `«${e.name.trim()}»`).join(", ");
    return misses.length === 1
      ? `${names}: без подходов не сохранится — добавьте подходы и повторы`
      : `${names}: без подходов не сохранятся — добавьте подходы и повторы`;
  }, [exercises]);

  // Баннер «Заполнено из плана» живёт, пока селектор даты отдаёт тот же key.
  const showPlanFill = !!(planFill && planPrefill && planPrefill.key === planFill.key);

  const clearPlanFill = () => {
    // Возврат к пустому состоянию: предзаполнение было только локальным,
    // поэтому сами на сервер ничего не пишем (иначе создали бы запись).
    setExercises([emptyExercise()]);
    setOpenIdx(0);
    setPlanFill(null);
    setHint(null);
    if (sessionRef.current) {
      setNotice("Предзаполнение убрано — сохранённая запись не изменилась");
    }
    haptic("light");
  };

  const saveLabel = saving ? "Сохраняю…" : error ? "Не сохранено" : dirty ? "Есть изменения" : session ? "Сохранено" : "";
  // «—» на зелёном фоне не показываем: чип виден только когда есть что сообщить.
  const showSaveStatus = saving || !!error || dirty || !!session;

  // «Начать» — запустить живую запись (как кнопка запуска в «Плане»).
  const handleStart = async () => {
    if (!exercises.some((e) => (e.name || "").trim())) {
      toast.info("Сначала добавьте упражнение");
      return;
    }
    haptic("medium");
    setStarting(true);
    try {
      await queueSave({ status: "in_progress", strictStatus: true });
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className={`cd-board ${compact ? "cd-board-compact" : ""} ${embedded ? "cd-board-embedded" : ""}`} data-testid="coach-diary-board">
      {/* Верхняя строка: «Начать» (как в «Плане») + статус сохранения */}
      <div className="cd-top-row">
        {!session ? (
          <button className="launch-button" type="button" onClick={handleStart}
            disabled={loading || saving || starting} data-testid="cd-launch-btn">
            <Zap className="launch-button-icon" size={16} strokeWidth={2.5} />
            <span>{starting ? 'Запуск…' : 'Начать'}</span>
          </button>
        ) : null}
        {showSaveStatus ? (
          <span className={`cd-save-status ${error ? "error" : dirty ? "unsaved" : "saved"}`} data-testid="cd-save-status">
            {saving ? <RefreshCw size={12} className="cd-spin" /> : error ? <CloudOff size={12} /> : null}
            {saveLabel}
          </span>
        ) : null}
      </div>

      {/* Статистика дня — как блок «План»: иконка статуса слева + тоннаж/группа/сложность/время */}
      <div className="cd-stats-block wv-stats" data-testid="cd-stats-block">
        <div className="wv-status-icon">
          {isFinished ? (
            <img src="/complete.svg" alt="Завершено" width={24} height={24} className="wv-status-img" />
          ) : (
            <img
              src="/run.svg"
              alt={isLive ? "Тренировка идёт" : "Не начата"}
              width={24}
              height={24}
              className={`wv-status-img ${isLive ? "wv-status-spin" : ""}`}
            />
          )}
        </div>
        <div className="wv-stat">
          <span className="wv-stat-val">{Number(statsBlock.tonnage || 0).toLocaleString("ru-RU")}кг</span>
          <span className="wv-stat-label">Тоннаж</span>
        </div>
        <div className="wv-stat">
          <span className="wv-stat-val">{statsGroup}</span>
          <span className="wv-stat-label">Группа</span>
        </div>
        <div
          className="wv-stat"
          title={statsBlock.difficultyReason || "Сложность по истории весов клиента"}
        >
          <span className="wv-stat-val">
            {statsBlock.difficulty}
            {statsBlock.difficultyAi ? <span className="cd-ai-badge" title="Оценка ИИ по истории весов">ИИ</span> : null}
          </span>
          <span className="wv-stat-label">Сложность</span>
        </div>
        <div className="wv-stat">
          <span className="wv-stat-val">{session?.started_at ? fmtTimer(elapsed) : "—"}</span>
          <span className="wv-stat-label">Время</span>
        </div>
      </div>

      {error ? (
        <div className="cd-alert" data-testid="cd-error">
          <AlertTriangle size={14} />
          <span>{error}</span>
          <button
            type="button"
            className="cd-alert-retry"
            onClick={() => {
              setError(null);
              queueSave({ strictStatus: true, status: session?.status === "in_progress" ? "in_progress" : undefined });
            }}
          >
            Повторить
          </button>
          <button type="button" className="cd-alert-close" onClick={() => setError(null)} aria-label="Скрыть">
            <X size={13} />
          </button>
        </div>
      ) : null}

      {notice ? (
        <div className="cd-notice" data-testid="cd-notice">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Скрыть">
            <X size={12} />
          </button>
        </div>
      ) : null}

      {/* Янтарные подсказки: «ещё не заполнено» — не сбой, красным не подсвечиваем */}
      {!error && hint ? (
        <div className="cd-hint" data-testid="cd-hint">
          <AlertTriangle size={14} />
          <span>{hint}</span>
          <button type="button" className="cd-hint-close" onClick={() => setHint(null)} aria-label="Скрыть">
            <X size={13} />
          </button>
        </div>
      ) : null}
      {!error && !hint && unfilledHint ? (
        <div className="cd-hint" data-testid="cd-hint-unfilled">
          <AlertTriangle size={14} />
          <span>{unfilledHint}</span>
        </div>
      ) : null}

      {/* Предзаполнение из плана: заметно и с возвратом к пустому состоянию */}
      {showPlanFill ? (
        <div className="cd-planfill" data-testid="cd-planfill">
          <Zap size={14} />
          <span>
            Заполнено из плана: <b>{planFill.title || "тренировка дня"}</b>
          </span>
          <button
            type="button"
            className="cd-planfill-clear"
            onClick={clearPlanFill}
            data-testid="cd-planfill-clear"
          >
            Очистить
          </button>
        </div>
      ) : null}

      {loading ? (
        <div className="cd-empty"><div className="cd-empty-sub">Загружаю дневник…</div></div>
      ) : null}

      {/* Карточки упражнений — тот же дизайн, что в «Плане» */}
      <div className="cd-ex-list wv-exercises">
        {exercises.map((ex, idx) => {
          const filled = filledRows(ex).length;
          // Прошлый рабочий вес по этому упражнению (из уже загруженной истории).
          const prevWeight = lastWeightFor(history, ex);
          const allFilled = ex.is_accessory
            ? true
            : (ex.sets || []).length > 0 && filled === (ex.sets || []).length;
          // Статус «Ожидает» показываем только на заполненной (выбранной) карточке:
          // у пустой «Добавить упражнение» точка-статус не рисуется.
          const status = isFinished
            ? { label: "Выполнено", color: "#3BD16F" }
            : allFilled
              ? { label: "Заполнено", color: "#3BD16F" }
              : isLive
                ? { label: "В процессе", color: "#FFB020" }
                : { label: "Ожидает", color: "#FFC83F" };
          const isOpen = openIdx === idx;
          return (
            <div
              className={`ex-card cd-ex-card ${ex.name ? "" : "cd-ex-card-empty"} ${isLive && isOpen ? "ex-card-active" : ""} ${allFilled && ex.name ? "ex-card-done" : ""}`}
              key={idx}
              data-testid={`cd-ex-card-${idx}`}
            >
              <button
                type="button"
                className="ex-head"
                onClick={() => (ex.name ? setOpenIdx(isOpen ? null : idx) : openPicker(idx))}
                aria-expanded={ex.name ? isOpen : undefined}
                data-testid={ex.name ? `cd-ex-head-${idx}` : `cd-add-exercise-${idx}`}
              >
                <div className="ex-head-left">
                  {ex.name ? (
                    <span className="ex-name">{ex.name}</span>
                  ) : (
                    <span className="ex-name cd-ex-add-name">
                      <Plus size={22} strokeWidth={2.6} /> Добавить упражнение
                    </span>
                  )}
                  <span className="ex-status-line">
                    {ex.name ? (
                      <span className="ex-status" style={{ color: status.color }}>
                        ● {status.label}
                      </span>
                    ) : null}
                    {ex.muscle_group ? (
                      <span className="ex-by-flag" data-testid={`cd-ex-group-${idx}`}>
                        {muscleLabelRu(ex.muscle_group)}
                      </span>
                    ) : null}
                    {ex.slug && calibrations[ex.slug] ? (
                      <CalibrationIndicator
                        calibration={calibrations[ex.slug]}
                        onClick={(e) => { e.stopPropagation(); openCalibration(idx); }}
                      />
                    ) : null}
                    {ex.is_accessory ? (
                      <span className="ex-by-flag" data-testid={`cd-ex-acc-${idx}`}>без подходов</span>
                    ) : null}
                    {ex.notes ? (
                      <span className="ex-comment-flag" data-testid={`cd-ex-note-flag-${idx}`}>
                        <MessageSquareText size={12} />
                      </span>
                    ) : null}
                  </span>
                </div>
                <div className="ex-head-right">
                  {ex.name ? (
                    <span
                      className="ex-btn ex-btn-magic-sm"
                      role="button"
                      tabIndex={0}
                      aria-label="Заменить упражнение"
                      title="Заменить упражнение"
                      onClick={(e) => { e.stopPropagation(); openPicker(idx); }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          e.stopPropagation();
                          openPicker(idx);
                        }
                      }}
                      data-testid={`cd-ex-edit-${idx}`}
                    >
                      <Pencil size={14} />
                    </span>
                  ) : null}
                  {ex.name ? (
                    <ChevronDown size={22} className={`ex-chevron ${isOpen ? "open" : ""}`} />
                  ) : null}
                </div>
              </button>

              {ex.name ? (
                <>
                  <div className="ex-actions" data-testid={`cd-ex-actions-${idx}`}>
                    <span
                      className="ex-btn ex-btn-done"
                      role="button"
                      tabIndex={0}
                      onClick={() => addSet(idx)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); addSet(idx); }
                      }}
                      data-testid={`cd-ex-add-set-${idx}`}
                    >
                      <Plus size={15} strokeWidth={3} /> Добавить подход
                    </span>
                    <span
                      className="ex-btn ex-btn-skip"
                      role="button"
                      tabIndex={0}
                      onClick={() => removeExercise(idx)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); removeExercise(idx); }
                      }}
                      aria-label="Убрать упражнение"
                      data-testid={`cd-ex-remove-${idx}`}
                    >
                      <Trash2 size={15} />
                    </span>
                    {ex.slug ? (
                      <span
                        className="ex-btn ex-btn-magic-sm"
                        role="button"
                        tabIndex={0}
                        onClick={(e) => { e.stopPropagation(); openCalibration(idx); }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); openCalibration(idx); }
                        }}
                        aria-label="Калибровать рабочий вес"
                        title="Калибровать рабочий вес (ИИ подберёт)"
                        data-testid={`cd-ex-calibrate-${idx}`}
                      >
                        <Scale size={14} />
                      </span>
                    ) : null}
                  </div>

                  <Collapse open={isOpen}>
                    <div className="ex-body">
                      <div className="ex-plan">
                        <div className="setlist" data-testid={`cd-setlist-${idx}`}>
                          <div className="setlist-head">
                            <span className="setlist-title">Подходы</span>
                            <span className="setlist-count">{countSets(ex)} подх.</span>
                          </div>
                          {/* Подсказка прошлого веса: тап подставляет его в первый подход.
                              Главная экономия времени при вводе за клиента. */}
                          {prevWeight && !ex.is_accessory ? (
                            <button
                              type="button"
                              className="cd-prev-weight"
                              data-testid={`cd-prev-weight-${idx}`}
                              onClick={() => {
                                updateSet(idx, 0, "weight", String(prevWeight.weight));
                                haptic("light");
                              }}
                            >
                              <History size={12} />
                              В прошлый раз <b>{prevWeight.weight} кг</b>
                              {prevWeight.reps ? ` × ${prevWeight.reps}` : ""}
                              {prevWeight.date ? ` · ${fmtShortDate(prevWeight.date)}` : ""}
                              <span className="cd-prev-apply">подставить</span>
                            </button>
                          ) : null}
                          {ex.is_accessory ? (
                            <div className="cd-acc-row">
                              <span>Упражнение без подходов (растяжка, планка, кардио-вставка)</span>
                              <button
                                type="button"
                                className="cd-acc-convert"
                                onClick={() => updateExercise(idx, { is_accessory: false, sets: [emptySet()] })}
                              >
                                Указать подходы
                              </button>
                            </div>
                          ) : (
                            <>
                              <div className="cd-set-cols" aria-hidden="true">
                                <span />
                                <span>Вес, кг</span>
                                <span />
                                <span>Подх.</span>
                                <span />
                                <span>Повт.</span>
                                <span />
                              </div>
                              {ex.sets.map((st, si) => (
                                <div
                                  className={`setrow cd-set-row${st.drop ? " cd-set-drop" : ""}`}
                                  key={si}
                                  data-testid={`cd-set-row-${idx}-${si}`}
                                >
                                  <span className="set-num">
                                    {st.drop === 2 ? <span className="cd-drop-ico" aria-hidden="true">↳</span> : null}
                                    {si + 1}
                                  </span>
                                  <div className="cd-set-weight">
                                    <input
                                      className="set-input"
                                      type="number"
                                      inputMode="decimal"
                                      // Подсказка прошлого веса вместо пустого «—»:
                                      // тренер вводит одни и те же упражнения неделями.
                                      placeholder={prevWeight && si === 0 ? String(prevWeight.weight) : "—"}
                                      title={prevWeight && si === 0
                                        ? `В прошлый раз: ${prevWeight.weight} кг${prevWeight.reps ? ` × ${prevWeight.reps}` : ""}${prevWeight.date ? ` (${fmtShortDate(prevWeight.date)})` : ""}`
                                        : undefined}
                                      aria-label="Вес, кг"
                                      min="0"
                                      value={st.weight}
                                      onChange={(e) => updateSet(idx, si, "weight", e.target.value)}
                                      data-testid={`cd-set-weight-${idx}-${si}`}
                                    />
                                    <span className="cd-set-unit">кг</span>
                                  </div>
                                  <span className="cd-set-x">×</span>
                                  <input
                                    className="set-input set-input-count"
                                    type="number"
                                    inputMode="numeric"
                                    min="1"
                                    max={MAX_SETS_PER_ROW}
                                    placeholder="—"
                                    aria-label="Количество подходов"
                                    value={st.sets}
                                    onChange={(e) => updateSet(idx, si, "sets", e.target.value)}
                                    data-testid={`cd-set-sets-${idx}-${si}`}
                                  />
                                  <span className="cd-set-x">×</span>
                                  <input
                                    className="set-input set-input-reps"
                                    type="number"
                                    inputMode="numeric"
                                    min="1"
                                    max={MAX_REPS}
                                    placeholder="—"
                                    aria-label="Количество повторений"
                                    value={st.reps}
                                    onChange={(e) => updateSet(idx, si, "reps", e.target.value)}
                                    data-testid={`cd-set-reps-${idx}-${si}`}
                                  />
                                  <div className="set-ops">
                                    <button
                                      type="button"
                                      className={`set-op cd-set-op-drop${st.drop ? " on" : ""}`}
                                      onClick={() => cycleDrop(idx, si)}
                                      aria-label={st.drop ? "Убрать метку дроп-сета" : "Сделать дроп-сетом"}
                                      title={st.drop === 2
                                        ? "Продолжение дроп-сета (без отдыха)"
                                        : st.drop === 1
                                          ? "Начало дроп-сета"
                                          : "Отметить как дроп-сет"}
                                      data-testid={`cd-set-drop-${idx}-${si}`}
                                    >
                                      <Zap size={14} />
                                    </button>
                                    <button
                                      type="button"
                                      className="set-op cd-set-op-del"
                                      onClick={() => removeSet(idx, si)}
                                      aria-label="Удалить подход"
                                      data-testid={`cd-set-del-${idx}-${si}`}
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  </div>
                                </div>
                              ))}
                              <button
                                type="button"
                                className="edit-add-set"
                                onClick={() => addSet(idx)}
                                data-testid={`cd-add-set-inline-${idx}`}
                              >
                                <Plus size={14} /> Добавить подход
                              </button>
                            </>
                          )}
                        </div>
                        <div className="ex-meta">
                          <div className="ex-meta-row">
                            Тоннаж: <b>{Math.round(tonnage(ex)).toLocaleString("ru-RU")}кг</b>
                          </div>
                          <div className="ex-meta-row">
                            Подходов: <b>{countSets(ex)}</b>
                          </div>
                          {ex.muscle_group ? (
                            <div className="ex-meta-row">
                              Группа: <b>{muscleLabelRu(ex.muscle_group)}</b>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </div>
                    <div className="ex-comment" data-testid={`cd-ex-note-${idx}`}>
                      <div className="ex-comment-head">
                        <MessageSquareText size={14} />
                        <span>Заметка к упражнению</span>
                      </div>
                      <textarea
                        className="cd-ex-note-area"
                        rows={2}
                        placeholder="Техника, ощущения, что поправить…"
                        value={ex.notes}
                        onChange={(e) => updateExercise(idx, { notes: e.target.value })}
                      />
                    </div>
                  </Collapse>
                </>
              ) : null}
            </div>
          );
        })}
      </div>

      {exercises.length > 0 && exercises[exercises.length - 1].name ? (
        <button type="button" className="cd-add-ex" onClick={addExercise} data-testid="cd-add-exercise">
          <Plus size={17} /> Добавить упражнение
        </button>
      ) : null}

      {/* Заметка ко всей тренировке */}
      <div className="cd-session-notes">
        <textarea rows={2} placeholder="Заметка тренера о тренировке: самочувствие, техника, что править дальше…"
          value={sessionNotes}
          onChange={(e) => { setSessionNotes(e.target.value); markDirty(); }} />
      </div>

      {/* Итоги и действия */}
      <div className="cd-footer">
        <div className="cd-summary">
          <div className="cd-sum-stat"><b>{filledCount}</b><span>упр.</span></div>
          <div className="cd-sum-stat"><b>{totalSets}</b><span>подх.</span></div>
          <div className="cd-sum-stat cd-sum-tonnage">
            <b>{totalTonnage > 0 ? totalTonnage.toLocaleString("ru-RU") : "—"}</b><span>кг объём</span>
          </div>
        </div>
        <div className="cd-actions">
          {isLive ? (
            <button type="button" className="cd-finish-btn" onClick={finish} disabled={saving} data-testid="cd-finish-live">
              <Square size={14} /> Завершить
            </button>
          ) : null}
          <button type="button" className="cd-save-btn" onClick={manualSave} disabled={saving || !hasContent} data-testid="cd-save-btn">
            {saving ? "Сохраняю…" : dirty || !session ? "Сохранить" : "Сохранено ✓"}
          </button>
        </div>
      </div>

      {/* История записей: правки после тренировки */}
      <div className="cd-history">
        <button type="button" className="cd-history-toggle" onClick={() => setShowHistory((v) => !v)}>
          <History size={15} />
          <span>История дневника</span>
          <span className="cd-history-count">{history.length}</span>
          <ChevronDown size={15} className={showHistory ? "rot" : ""} />
        </button>
        {showHistory ? (
          <div className="cd-history-list">
            {history.length === 0 ? (
              <div className="cd-history-empty">Пока нет записей</div>
            ) : history.map((s) => (
              <div className={`cd-history-item ${session?.id === s.id ? "active" : ""}`} key={s.id}>
                <button type="button" className="cd-history-main" onClick={() => openHistorySession(s)}>
                  <span className="cd-history-date">{fmtShortDate(s.date)}</span>
                  <span className="cd-history-title">{s.title || "Тренировка"}</span>
                  <span className={`cd-history-badge ${s.status === "in_progress" ? "live" : "done"}`}>
                    {s.status === "in_progress" ? "идёт" : "готово"}
                  </span>
                </button>
                <button type="button" className="cd-history-del" onClick={() => deleteHistorySession(s)} aria-label="Удалить">
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {!session && !hasContent && onRequestPlan ? (
        <button type="button" className="cd-plan-hint" onClick={onRequestPlan}>
          Дневник работает без программы. Нужен план? Подберите его автоматически по истории.
        </button>
      ) : null}

      {pickerOpen ? (
        <ExercisePickerModal
          onSelect={handlePicked}
          onClose={() => { setPickerOpen(false); setPickerTarget(null); pickerTargetRef.current = null; }}
        />
      ) : null}

      {calibrationOpen && calibrationFor ? (
        <CalibrationModal
          open={calibrationOpen}
          onClose={handleCalibrationClose}
          exercise={calibrationFor.exercise}
          athleteId={athleteId}
        />
      ) : null}
    </div>
  );
}
