import axios from "axios";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
export const API = `${BACKEND_URL}/api`;

// WebSocket-база (http(s) -> ws(s)), тот же хост/префикс, что и REST (через ingress).
// Guard: без REACT_APP_BACKEND_URL `.replace` на undefined ронял весь бандл.
export const WS_BASE = BACKEND_URL
  ? `${BACKEND_URL.replace(/^http/, "ws")}/api/ws`
  : "";

// Bearer-token auth (works across web, Telegram WebView and PWA). We deliberately
// do NOT use withCredentials so that CORS "*" stays valid (cannot combine "*"
// with credentials). The session cookie set by the backend is an unused bonus.
const client = axios.create({ baseURL: API });

// --- Auth token (Bearer) ---
const TOKEN_KEY = "twb_token";
export function getAuthToken() {
  try {
    return (typeof window !== "undefined" && window.localStorage.getItem(TOKEN_KEY)) || null;
  } catch (e) {
    return null;
  }
}
export function setAuthToken(token) {
  if (token) {
    client.defaults.headers.common["Authorization"] = `Bearer ${token}`;
  } else {
    delete client.defaults.headers.common["Authorization"];
  }
}
// Restore token on module load so a page refresh keeps the session
try {
  const saved =
    typeof window !== "undefined" && window.localStorage.getItem(TOKEN_KEY);
  if (saved) setAuthToken(saved);
} catch (e) {
  /* no-op */
}

// --- Аутентификация ---
export const authMe = () => client.get(`/auth/me`).then((r) => r.data);
export const authRegisterEmail = (email, password, name) =>
  client.post(`/auth/register`, { email, password, name }).then((r) => r.data);
export const authLoginEmail = (email, password) =>
  client.post(`/auth/login`, { email, password }).then((r) => r.data);
export const authTelegram = (init_data) =>
  client.post(`/auth/telegram`, { init_data }).then((r) => r.data);
export const authGoogleSession = (session_id) =>
  client.post(`/auth/google/session`, { session_id }).then((r) => r.data);
export const getGoogleConfig = () =>
  client.get(`/auth/google/config`).then((r) => r.data);
export const authGoogleOAuth = (code, redirect_uri) =>
  client.post(`/auth/google/oauth`, { code, redirect_uri }).then((r) => r.data);
export const authLogout = () => client.post(`/auth/logout`).then((r) => r.data);

// --- Пользователи ---
export const registerUser = (payload) =>
  client.post(`/users`, payload).then((r) => r.data);

// --- Упражнения ---
export const getExercises = (params) =>
  client.get(`/exercises`, { params }).then((r) => r.data);
export const createExercise = (payload, params) =>
  client.post(`/exercises`, payload, { params }).then((r) => r.data);
export const updateExercise = (id, payload) =>
  client.patch(`/exercises/${id}`, payload).then((r) => r.data);
export const deleteExercise = (id) =>
  client.delete(`/exercises/${id}`).then((r) => r.data);
// Подсказки конструктора: существующие упражнения, похожие на введённое имя.
export const findSimilarExercises = (name, excludeId) =>
  client.get(`/exercises/similar`, { params: { name, exclude_id: excludeId } })
    .then((r) => r.data);

// --- Шаблоны программ ---
export const getTemplates = (params) =>
  client.get(`/programs/templates`, { params }).then((r) => r.data);
export const getTemplate = (id) =>
  client.get(`/programs/templates/${id}`).then((r) => r.data);
export const createTemplate = (payload) =>
  client.post(`/programs/templates`, payload).then((r) => r.data);
export const updateTemplate = (id, body) =>
  client.patch(`/programs/templates/${id}`, body).then((r) => r.data);
export const deleteTemplate = (id) =>
  client.delete(`/programs/templates/${id}`).then((r) => r.data);

// --- P6: шаринг и импорт программ ---
export const shareTemplate = (id) =>
  client.post(`/programs/templates/${id}/share`).then((r) => r.data);
export const getSharedProgram = (code) =>
  client.get(`/programs/shared/${encodeURIComponent(code)}`).then((r) => r.data);
export const importSharedProgram = (code) =>
  client.post(`/programs/import/${encodeURIComponent(code)}`).then((r) => r.data);

// --- P6: ИИ-анализ программ ---
export const getAiStatus = () => client.get(`/ai/status`).then((r) => r.data);
export const aiProgramQuestions = (prompt) =>
  client.post(`/ai/program/questions`, { prompt }).then((r) => r.data);
export const getAiJob = (jobId) =>
  client.get(`/ai/program/jobs/${jobId}`).then((r) => r.data);
export const aiGenerateProgram = (prompt, answers = []) =>
  client.post(`/ai/program/generate`, { prompt, answers }).then((r) => r.data);
export const aiParseProgram = (text) =>
  client.post(`/ai/program/parse`, { text }).then((r) => r.data);
export const aiRefineProgram = (templateId, feedback) =>
  client.post(`/ai/program/refine`, { template_id: templateId, feedback }).then((r) => r.data);
export const aiParseProgramFile = (file) => {
  const fd = new FormData();
  fd.append("file", file);
  return client
    .post(`/ai/program/parse-file`, fd, { headers: { "Content-Type": "multipart/form-data" } })
    .then((r) => r.data);
};
export const aiParseProgramPhotos = (files) => {
  const fd = new FormData();
  (files || []).forEach((f) => fd.append("files", f));
  return client
    .post(`/ai/program/parse-photo`, fd, { headers: { "Content-Type": "multipart/form-data" } })
    .then((r) => r.data);
};

// --- Планы ---
export const createPlan = (payload) =>
  client.post(`/plans`, payload).then((r) => r.data);
export const getActivePlan = (telegramId) =>
  client.get(`/plans/active/${telegramId}`).then((r) => r.data);
export const getPlan = (id) =>
  client.get(`/plans/${id}`).then((r) => r.data);
export const cancelPlan = (id) =>
  client.post(`/plans/${id}/cancel`).then((r) => r.data);
export const getPlanDay = (id, week, day, viewer) =>
  client.get(`/plans/${id}/day`, { params: { week, day, ...(viewer != null ? { viewer } : {}) } }).then((r) => r.data);
export const getWeekProgress = (id, week, viewer, dates) =>
  client.get(`/plans/${id}/week-progress`, { params: { week, ...(viewer != null ? { viewer } : {}), ...(dates ? { dates } : {}) } }).then((r) => r.data);

// --- Тренировочные сессии (Phase 2) ---
export const startSession = (payload) =>
  client.post(`/sessions/start`, payload).then((r) => r.data);
export const getSession = (id) =>
  client.get(`/sessions/${id}`).then((r) => r.data);
export const getSessionMuscleLoad = (id, params) =>
  client.get(`/sessions/${id}/muscle-load`, { params }).then((r) => r.data);
export const getSessionMuscleMap = (id, params) =>
  client.get(`/sessions/${id}/muscle-map`, { params }).then((r) => r.data);
export const listSessionHistory = (_telegramId, params) =>
  client.get(`/sessions/history`, { params }).then((r) => r.data);
export const getActiveSession = (params) =>
  client.get(`/sessions/active`, { params }).then((r) => r.data);
export const sessionExerciseAction = (id, order, action, actor, by) =>
  client
    .patch(`/sessions/${id}/exercise/${order}`, null, {
      params: { action, ...(actor ? { actor } : {}), ...(by != null ? { by } : {}) },
    })
    .then((r) => r.data);
export const editSessionExercise = (id, order, body, actor, by) =>
  client
    .patch(`/sessions/${id}/exercise/${order}/edit`, body, {
      params: { ...(actor ? { actor } : {}), ...(by != null ? { by } : {}) },
    })
    .then((r) => r.data);
export const logSessionSet = (id, order, setIndex, body, actor, by) =>
  client
    .patch(`/sessions/${id}/exercise/${order}/set/${setIndex}`, body, {
      params: { ...(actor ? { actor } : {}), ...(by != null ? { by } : {}) },
    })
    .then((r) => r.data);
export const finishSession = (id) =>
  client.post(`/sessions/${id}/finish`).then((r) => r.data);
export const resumeSession = (id) =>
  client.post(`/sessions/${id}/resume`).then((r) => r.data);
export const pauseSession = (id, resume) =>
  client.post(`/sessions/${id}/pause`, null, { params: { resume } }).then((r) => r.data);

// ИИ-разбор мышц по тренировке (контракт muscle_load_v1)
// getSessionMuscleLoad объявлен выше и принимает optional params.
export const analyzeSessionMuscles = (id) =>
  client.post(`/sessions/${id}/muscle-load/analyze`).then((r) => r.data);

// --- Статистика ---
export const getStats = (telegramId) =>
  client.get(`/stats/${telegramId}`).then((r) => r.data);

// --- P7: подробная статистика (сбор с каждой тренировки) ---
export const getDetailedStats = (telegramId, params) =>
  client.get(`/stats/${telegramId}/detailed`, { params }).then((r) => r.data);
export const getExerciseProgress = (telegramId, params) =>
  client.get(`/stats/${telegramId}/exercise-progress`, { params }).then((r) => r.data);
export const getStreakData = (telegramId, params) =>
  client.get(`/stats/${telegramId}/streak`, { params }).then((r) => r.data);
export const getMuscleGroupsStats = (telegramId, params) =>
  client.get(`/stats/${telegramId}/muscle-groups`, { params }).then((r) => r.data);
export const getSessionDeviation = (sessionId) =>
  client.get(`/sessions/${sessionId}/deviation`).then((r) => r.data);
export const getPlanMissed = (planId) =>
  client.get(`/plans/${planId}/missed`).then((r) => r.data);
export const getCoachClientStats = (coachId, athleteId, params) =>
  client.get(`/coach/${coachId}/clients/${athleteId}/stats`, { params }).then((r) => r.data);
export const getCoachClientExerciseProgress = (coachId, athleteId, params) =>
  client.get(`/coach/${coachId}/clients/${athleteId}/exercise-progress`, { params }).then((r) => r.data);
export const getCoachClientMuscleGroups = (coachId, athleteId, params) =>
  client.get(`/coach/${coachId}/clients/${athleteId}/muscle-groups`, { params }).then((r) => r.data);

// --- Фаза 2: карта мышц 2D ---
export const getMuscleMap = (telegramId, params) =>
  client.get(`/stats/${telegramId}/muscle-map`, { params }).then((r) => r.data);
export const getCoachClientMuscleMap = (coachId, athleteId, params) =>
  client.get(`/coach/${coachId}/clients/${athleteId}/muscle-map`, { params }).then((r) => r.data);

// --- P2.1: пропуски / переносы тренировочных дней ---
export const skipPlanDay = (planId, body) =>
  client.post(`/plans/${planId}/day/skip`, body).then((r) => r.data);
export const reschedulePlanDay = (planId, body) =>
  client.post(`/plans/${planId}/day/reschedule`, body).then((r) => r.data);
export const markPlanDay = (planId, week, day, body) =>
  client.patch(`/plans/${planId}/day/${week}/${day}/mark`, body).then((r) => r.data);
export const unmarkPlanDay = (planId, week, day) =>
  client.delete(`/plans/${planId}/day/${week}/${day}/mark`).then((r) => r.data);
export const updateUserSettings = (telegramId, body) =>
  client.patch(`/users/${telegramId}/settings`, body).then((r) => r.data);

export const getTelegramAvatar = (userId) =>
  client.get(`/telegram/avatar/${userId}`).then((r) => {
    const data = r.data;
    // Backend отдаёт внутренний относительный URL прокси (без bot-токена).
    if (
      data &&
      typeof data.avatar_url === "string" &&
      data.avatar_url.startsWith("/") &&
      BACKEND_URL
    ) {
      data.avatar_url = `${BACKEND_URL}${data.avatar_url}`;
    }
    return data;
  });

// --- Пользователь по telegram_id (для режима тренера) ---
export const getUserById = (telegramId) =>
  client.get(`/users/${telegramId}`).then((r) => r.data);

// --- P3: Режим тренера ---
export const switchMode = (telegramId, mode) =>
  client.patch(`/users/${telegramId}/mode`, { mode }).then((r) => r.data);
export const coachInvite = (coach_telegram_id) =>
  client.post(`/coach/invite`, { coach_telegram_id }).then((r) => r.data);
export const coachLink = (code, athlete_telegram_id) =>
  client.post(`/coach/link`, { code, athlete_telegram_id }).then((r) => r.data);
export const coachUnlink = (athlete_telegram_id) =>
  client.post(`/coach/unlink`, { athlete_telegram_id }).then((r) => r.data);
// Расторжение связи со стороны тренера. Симметрично coachUnlink (который
// вызывает только сам атлет): без этого тренер не мог убрать ушедшего клиента
// из списка активных — запись висела навсегда.
export const coachUnlinkClient = (coachId, athleteId) =>
  client.post(`/coach/${coachId}/clients/${athleteId}/unlink`).then((r) => r.data);
export const getCoachClients = (telegramId) =>
  client.get(`/coach/${telegramId}/clients`).then((r) => r.data);

// --- Импорт истории тренировок из заметок тренера ---
// Разбор заметки идёт фоном: возвращается { job_id }, результат — в job.template.
export const coachNotesParse = (coachId, payload) =>
  client.post(`/coach/${coachId}/notes/parse`, payload).then((r) => r.data);
export const getCoachNotesDraft = (coachId, draftId) =>
  client.get(`/coach/${coachId}/notes/drafts/${draftId}`).then((r) => r.data);
export const updateCoachNotesDraft = (coachId, draftId, payload) =>
  client.patch(`/coach/${coachId}/notes/drafts/${draftId}`, payload).then((r) => r.data);
export const applyCoachNotesDraft = (coachId, payload) =>
  client.post(`/coach/${coachId}/notes/apply`, payload).then((r) => r.data);
export const createCoachClient = (coachId, payload) =>
  client.post(`/coach/${coachId}/clients`, payload).then((r) => r.data);
export const getCoachClientPlan = (coachId, athleteId) =>
  client.get(`/coach/${coachId}/clients/${athleteId}/plan`).then((r) => r.data);
export const getCoachClientSession = (coachId, athleteId) =>
  client.get(`/coach/${coachId}/clients/${athleteId}/session`).then((r) => r.data);
// Кто заполняет силовые клиенту: онлайн-клиент сам или тренер за него.
export const getCoachClientAccess = (coachId, athleteId) =>
  client.get(`/coach/${coachId}/clients/${athleteId}/access`).then((r) => r.data);
export const setCoachClientLogStrength = (coachId, athleteId, logStrength) =>
  client.patch(`/coach/${coachId}/clients/${athleteId}/access`, { log_strength: logStrength }).then((r) => r.data);
export const getAthleteCoach = (telegramId) =>
  client.get(`/athlete/${telegramId}/coach`).then((r) => r.data);
export const coachCreateDiarySession = (coachId, athleteId, payload) =>
  client.post(`/coach/${coachId}/diary/${athleteId}`, payload).then((r) => r.data);
export const coachListDiarySessions = (coachId, athleteId, params) =>
  client.get(`/coach/${coachId}/diary/${athleteId}/history`, { params }).then((r) => r.data);
export const coachGetActiveDiary = (coachId, athleteId) =>
  client.get(`/coach/${coachId}/clients/${athleteId}/diary/active`).then((r) => r.data);
export const coachUpdateDiarySession = (coachId, athleteId, sessionId, body) =>
  client.patch(`/coach/${coachId}/clients/${athleteId}/diary/${sessionId}`, body).then((r) => r.data);
export const coachDeleteDiarySession = (coachId, athleteId, sessionId) =>
  client.delete(`/coach/${coachId}/clients/${athleteId}/diary/${sessionId}`).then((r) => r.data);
export const coachAutoPlanPreview = (coachId, athleteId, body) =>
  client.post(`/coach/${coachId}/clients/${athleteId}/auto-plan/preview`, body).then((r) => r.data);
export const coachAutoPlanApply = (coachId, athleteId, body) =>
  client.post(`/coach/${coachId}/clients/${athleteId}/auto-plan/apply`, body).then((r) => r.data);
export const athleteAutoPlanPreview = (body) =>
  client.post(`/diary/auto-plan/preview`, body).then((r) => r.data);
export const athleteAutoPlanApply = (body) =>
  client.post(`/diary/auto-plan/apply`, body).then((r) => r.data);
export const setPlanVisibility = (planId, visibility) =>
  client.patch(`/plans/${planId}/visibility`, { visibility }).then((r) => r.data);
export const publishPlanWeek = (planId, week, published) =>
  client.patch(`/plans/${planId}/weeks/${week}/publish`, { published }).then((r) => r.data);
export const setPlanTrainingDays = (planId, training_days) =>
  client.patch(`/plans/${planId}/training-days`, { training_days }).then((r) => r.data);

// --- P6: шаринг плана (read-only) и экспорт ---
export const sharePlan = (planId) =>
  client.post(`/plans/${planId}/share`).then((r) => r.data);
export const unsharePlan = (planId) =>
  client.delete(`/plans/${planId}/share`).then((r) => r.data);
export const getSharedPlanByToken = (token) =>
  client.get(`/shared/plan/${encodeURIComponent(token)}`).then((r) => r.data);
export const exportPlanFile = (planId) =>
  client.get(`/plans/${planId}/export`, { responseType: "blob" });

// --- Редактор плана (тренер/владелец) ---
export const updatePlanMeta = (planId, body) =>
  client.patch(`/plans/${planId}`, body).then((r) => r.data);
export const upsertPlanDay = (planId, body) =>
  client.put(`/plans/${planId}/day`, body).then((r) => r.data);
export const deletePlanDay = (planId, week, day) =>
  client.delete(`/plans/${planId}/day`, { params: { week, day } }).then((r) => r.data);
export const upsertPlanExercise = (planId, body) =>
  client.put(`/plans/${planId}/exercise`, body).then((r) => r.data);
export const deletePlanExercise = (planId, week, day, order) =>
  client.delete(`/plans/${planId}/exercise`, { params: { week, day, order } }).then((r) => r.data);
export const addPlanWeek = (planId) =>
  client.post(`/plans/${planId}/week`).then((r) => r.data);
export const deletePlanWeek = (planId, week) =>
  client.delete(`/plans/${planId}/week`, { params: { week } }).then((r) => r.data);

// --- Фаза 1: возможности (роли / права / онбординг) ---
export const getCapabilities = () =>
  client.get(`/me/capabilities`).then((r) => r.data);

// --- Фаза 1: инвайты ---
export const createInvite = (payload) =>
  client.post(`/invites`, payload).then((r) => r.data);
export const listInvites = (params) =>
  client.get(`/invites`, { params }).then((r) => r.data);
export const revokeInvite = (id) =>
  client.post(`/invites/${encodeURIComponent(id)}/revoke`).then((r) => r.data);
export const redeemInvite = (code) =>
  client.post(`/invites/redeem`, { code }).then((r) => r.data);
export const checkInvite = (code) =>
  client.post(`/invites/check`, { code }).then((r) => r.data);

// --- Фаза 1: админ-панель ---
export const getAdminSummary = () =>
  client.get(`/admin/summary`).then((r) => r.data);
export const getAdminUsers = (params) =>
  client.get(`/admin/users`, { params }).then((r) => r.data);
export const updateAdminPermissions = (tg, permissions) =>
  client.patch(`/admin/users/${encodeURIComponent(tg)}/permissions`, { permissions }).then((r) => r.data);
export const setAdminAccessTier = (tg, access_tier) =>
  client.post(`/admin/users/${encodeURIComponent(tg)}/access-tier`, { access_tier }).then((r) => r.data);
export const setAdminRole = (tg, role) =>
  client.post(`/admin/users/${encodeURIComponent(tg)}/role`, { role }).then((r) => r.data);
export const getAdminInvites = (params) =>
  client.get(`/admin/invites`, { params }).then((r) => r.data);
export const revokeAdminInvite = (id) =>
  client.post(`/admin/invites/${encodeURIComponent(id)}/revoke`).then((r) => r.data);

// --- Фаза 3: кардио ---
export const createCardio = (body) =>
  client.post(`/cardio`, body).then((r) => r.data);
export const listCardio = (params) =>
  client.get(`/cardio`, { params }).then((r) => r.data);
export const patchCardio = (id, body) =>
  client.patch(`/cardio/${encodeURIComponent(id)}`, body).then((r) => r.data);
export const deleteCardio = (id) =>
  client.delete(`/cardio/${encodeURIComponent(id)}`).then((r) => r.data);
export const getCardioStats = (tg, params) =>
  client.get(`/stats/${encodeURIComponent(tg)}/cardio`, { params }).then((r) => r.data);
export const parseCardioPhoto = (file, onProgress) => {
  const fd = new FormData();
  fd.append("file", file);
  return client
    .post(`/cardio/parse-photo`, fd, {
      headers: { "Content-Type": "multipart/form-data" },
      onUploadProgress: onProgress,
    })
    .then((r) => r.data);
};

/**
 * Фоновый разбор фото кардио-тренажёра.
 * Возвращает { job_id, status: "running" }. Опрашивать через getAiJob.
 */
export const parseCardioPhotoBg = (file) => {
  const fd = new FormData();
  fd.append("files", file);
  return client
    .post(`/cardio/parse-photo-bg`, fd, {
      headers: { "Content-Type": "multipart/form-data" },
    })
    .then((r) => r.data);
};

export default client;

// --- Дневник (Diary) + ИИ-агент ---
export const getDiaryProfile = () =>
  client.get(`/diary/profile`).then((r) => r.data);
export const putDiaryProfile = (body) =>
  client.put(`/diary/profile`, body).then((r) => r.data);
export const createDiarySession = (body) =>
  client.post(`/diary/sessions`, body).then((r) => r.data);
export const listDiarySessions = (params) =>
  client.get(`/diary/sessions`, { params }).then((r) => r.data);
export const getDiarySession = (id) =>
  client.get(`/diary/sessions/${id}`).then((r) => r.data);
export const patchDiarySession = (id, body) =>
  client.patch(`/diary/sessions/${id}`, body).then((r) => r.data);
export const deleteDiarySession = (id) =>
  client.delete(`/diary/sessions/${id}`).then((r) => r.data);
export const diaryParse = (text) =>
  client.post(`/diary/parse`, { text }).then((r) => r.data);
export const diaryAnalyze = (session_id) =>
  client.post(`/diary/analyze`, { session_id }).then((r) => r.data);
export const diaryWeekly = () =>
  client.post(`/diary/agent/weekly`).then((r) => r.data);
export const diaryChat = (message, thread_id) =>
  client.post(`/diary/agent/chat`, { message, ...(thread_id ? { thread_id } : {}) }).then((r) => r.data);
export const getDiaryChat = (threadId) =>
  client.get(`/diary/agent/chat/${threadId}`).then((r) => r.data);
export const diaryNext = (hint) =>
  client.post(`/diary/agent/next`, { hint }).then((r) => r.data);

// Опрос фоновой ИИ-задачи дневника (переиспользует /ai/program/jobs/{id})
export const pollDiaryJob = async (jobId, { interval = 2500, timeout = 180000 } = {}) => {
  const t0 = Date.now();
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const j = await getAiJob(jobId);
    if (j.status && j.status !== "pending") return j;
    if (Date.now() - t0 > timeout) throw new Error("Превышено время ожидания ИИ");
    await new Promise((res) => setTimeout(res, interval));
  }
};

// --- Калибровка ---
export const startCalibration = (params) =>
  client.post(`/calibration/start`, params).then((r) => r.data);
export const submitCalibrationAttempt = (pointId, payload) =>
  client.patch(`/calibration/${pointId}/attempt`, payload).then((r) => r.data);
export const getCalibration = (pointId) =>
  client.get(`/calibration/${pointId}`).then((r) => r.data);
export const getCalibrationByExercise = (exerciseSlug) =>
  client.get(`/calibration/exercise/${encodeURIComponent(exerciseSlug)}`).then((r) => r.data);
export const getCoachCalibrationPoints = (coachId, athleteId) =>
  client.get(`/coach/${coachId}/clients/${athleteId}/calibration/points`).then((r) => r.data);
export const deleteCalibration = (pointId) =>
  client.delete(`/calibration/${pointId}`).then((r) => r.data);

// --- ИИ-Оракул: ответы строго по фактам приложения + безопасные действия ---
export const askOracle = (payload) =>
  client.post(`/oracle/ask`, payload).then((r) => r.data);
export const applyOracleAction = (payload) =>
  client.post(`/oracle/apply`, payload).then((r) => r.data);
export const getOracleContext = () =>
  client.get(`/oracle/context`).then((r) => r.data);
export const getOracleDashboard = (athleteId) =>
  client.get(`/oracle/dashboard`, { params: athleteId ? { athlete_id: athleteId } : {} }).then((r) => r.data);
export const getOracleBrief = (athleteId) =>
  client.get(`/oracle/brief`, { params: athleteId ? { athlete_id: athleteId } : {} }).then((r) => r.data);
export const suggestOracleWorkout = (payload) =>
  client.post(`/oracle/suggest`, payload).then((r) => r.data);

// --- ИИ-Оракул 2.0: многошаговый чат с агентами и сохранённые треды ---
export const oracleChat = (payload, opts = {}) =>
  client.post(`/oracle/chat`, payload, opts).then((r) => r.data);
export const getOracleAgents = () =>
  client.get(`/oracle/agents`).then((r) => r.data);
export const getOracleThreads = () =>
  client.get(`/oracle/threads`).then((r) => r.data);
export const getOracleThread = (threadId) =>
  client.get(`/oracle/threads/${encodeURIComponent(threadId)}`).then((r) => r.data);
export const deleteOracleThread = (threadId) =>
  client.delete(`/oracle/threads/${encodeURIComponent(threadId)}`).then((r) => r.data);
