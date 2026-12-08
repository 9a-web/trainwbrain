/**
 * Текст ошибки из ответа API.
 *
 * FastAPI отдаёт `detail` строкой (обычная валидация) либо объектом
 * (`{error, message, ...}` — конфликты версий, активные тренировки). Без этой
 * нормализации в тостах появлялось «[object Object]» и пользователь не понимал,
 * что произошло.
 */
export const apiErrorText = (error, fallback = "Не удалось сохранить") => {
  const detail = error?.response?.data?.detail;
  if (typeof detail === "string" && detail.trim()) return detail;
  if (detail && typeof detail === "object") {
    if (typeof detail.message === "string" && detail.message.trim()) return detail.message;
    if (typeof detail.error === "string" && detail.error.trim()) return detail.error;
  }
  if (error?.message === "Network Error") return "Нет связи с сервером — изменения не сохранены";
  if (error?.code === "ECONNABORTED") return "Сервер не ответил — попробуйте ещё раз";
  return fallback;
};

/** Код конфликта из detail (`active_session_exists`, `version_conflict`, ...). */
export const apiErrorCode = (error) => {
  const detail = error?.response?.data?.detail;
  return detail && typeof detail === "object" ? detail.error || null : null;
};

export default apiErrorText;
