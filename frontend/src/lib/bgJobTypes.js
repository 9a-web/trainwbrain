/**
 * bgJobTypes — единое место правды о видах и статусах фоновых ИИ-задач.
 *
 * Зачем отдельный модуль: об одной и той же задаче нужно знать в двух местах —
 * в нижнем оранжевом кружке (список задач) и на экране, который эту задачу
 * запустил. Если правила «что считать выполнением», «когда задача потеряна»
 * и «куда ведёт открытие» жили бы в компоненте, экраны начали бы расходиться
 * в трактовке одного и того же job. Здесь только данные и чистые функции:
 * ни React, ни DOM, ни сети — поэтому модуль легко проверить и переиспользовать.
 *
 * Формат записи задачи (localStorage "twb_bg_jobs", пишет useBackgroundJobs):
 *   { id, kind, preview, local, status: "pending"|"running"|"done"|"error",
 *     progress: string, pct?: number, stale?: boolean,
 *     result, error, createdAt: ISO, updatedAt: ISO }
 */

/** Сколько задача может молчать, прежде чем считаться потерявшей связь. */
export const STALE_MS = 10 * 60 * 1000;

/** Завершённые задачи старше этого срока вычищаются из хранилища (expired). */
export const EXPIRE_MS = 6 * 60 * 60 * 1000;

/**
 * Фазы, в которых задача ещё «живая» и требует кольца/спиннера.
 * Сюда входят live и indeterminate: по таблице статусов это те же running,
 * просто без числового процента. Если считать активной только фазу running,
 * кольцо кружка гасло бы ровно в тот момент, когда модель «думает».
 */
export const ACTIVE_PHASES = ["queued", "running", "live", "indeterminate"];

/** Завершённые фазы, которые можно скрыть одной кнопкой «Скрыть готовые». */
export const FINISHED_PHASES = ["done", "canceled"];

/**
 * Таксономия видов задач. kind приходит из addBgJob на экранах-инициаторах,
 * поэтому ключи должны совпадать с реальными значениями kind (см. AiImport,
 * Cardio, DiaryComposer, DiaryHome, CoachNotesImport, OracleChat).
 *
 * stages — человеческие стадии для случая, когда бэкенд ещё не прислал текст
 * progress: показываем стадию по проценту, а не сухое «выполняется».
 */
const PARSE_PHOTO_TYPE = {
  icon: "camera",
  title: "Разбор фото программы",
  route: "/programs/ai",
  stages: [
    "Открываем снимок…",
    "Распознаём упражнения…",
    "Проверяем подходы и веса…",
    "Собираем программу…",
  ],
  result: "Программа разобрана",
};

export const JOB_TYPES = {
  generate: {
    icon: "wand",
    title: "Генерация программы",
    route: "/programs/ai",
    stages: [
      "Анализируем запрос…",
      "Подбираем упражнения…",
      "Строим недели и дни…",
      "Расставляем веса и подходы…",
      "Почти готово…",
    ],
    result: "Программа готова",
  },
  refine: {
    icon: "pencil",
    title: "Правка программы",
    route: "/programs/ai",
    stages: [
      "Читаем текущую программу…",
      "Учитываем замечания…",
      "Перестраиваем дни…",
      "Пересчитываем подходы…",
      "Почти готово…",
    ],
    result: "Программа обновлена",
  },
  parse: {
    icon: "file",
    title: "Разбор программы",
    route: "/programs/ai",
    stages: [
      "Читаем текст…",
      "Распознаём дни и упражнения…",
      "Проверяем подходы…",
      "Собираем программу…",
    ],
    result: "Программа разобрана",
  },
  "parse-photo": PARSE_PHOTO_TYPE,
  // Исторический алиас: AiImport запускает фото-разбор с kind "photo".
  photo: PARSE_PHOTO_TYPE,
  cardio_parse: {
    icon: "activity",
    title: "Разбор фото кардио",
    route: "/cardio",
    stages: [
      "Открываем снимок…",
      "Считываем показатели…",
      "Сверяем с тренировками…",
      "Готовим кардио-запись…",
    ],
    result: "Кардио распознано",
  },
  diary_parse: {
    icon: "notebook",
    title: "Распознавание записи",
    route: "/profile",
    stages: [
      "Слушаем запись…",
      "Разбираем текст…",
      "Ищем подходы и веса…",
      "Собираем тренировку…",
    ],
    result: "Запись распознана",
  },
  diary_analyze: {
    icon: "brain",
    title: "Разбор тренировки",
    route: "/profile",
    stages: [
      "Читаем тренировку…",
      "Оцениваем нагрузку…",
      "Сравниваем с планом…",
      "Пишем разбор…",
    ],
    result: "Разбор готов",
  },
  diary_weekly: {
    icon: "chart",
    title: "Разбор недели",
    route: "/profile",
    stages: [
      "Собираем тренировки недели…",
      "Считаем объём…",
      "Ищем перекосы…",
      "Пишем разбор…",
    ],
    result: "Разбор недели готов",
  },
  diary_next: {
    icon: "calendar",
    title: "Сборка тренировки",
    route: "/profile",
    stages: [
      "Смотрим последние тренировки…",
      "Подбираем упражнения…",
      "Расставляем подходы…",
      "Собираем тренировку…",
    ],
    result: "Тренировка готова",
  },
  notes_import: {
    icon: "notes",
    title: "Разбор заметок",
    route: "/coach/notes",
    stages: [
      "Читаем заметки…",
      "Разделяем клиентов…",
      "Достаём планы…",
      "Собираем результат…",
    ],
    result: "Заметки разобраны",
  },
  oracle: {
    icon: "sparkles",
    title: "ИИ-Оракул",
    // tab=chat сразу открывает диалог. Это важно именно теперь: ленты ответов
    // на главном больше нет, и единственный путь к готовому ответу — строка
    // задачи в кружке. Без tab=chat человек попадал бы в «Кабинет» Оракула и
    // не видел ответа, за которым шёл.
    route: "/ai/oracle?tab=chat",
    stages: [
      "Думаем над вопросом…",
      "Сверяемся с данными приложения…",
      "Формулируем ответ…",
    ],
    result: "Ответ готов",
  },
};

/** Фолбэк для kind, которого мы ещё не знаем (новый вид задачи). */
const DEFAULT_TYPE = {
  icon: "sparkles",
  title: "Фоновая задача",
  route: "/programs/ai",
  stages: ["Готовим запрос…", "Выполняем…", "Почти готово…"],
  result: "Готово",
};

function timestamp(value) {
  const t = Date.parse(value || "");
  return Number.isFinite(t) ? t : 0;
}

/**
 * Метаданные задачи: иконка, название, маршрут, стадии, подпись результата.
 * Фолбэк названия — preview (то, что ввёл пользователь), затем общий текст:
 * новая задача неизвестного типа всё равно должна быть читаемой.
 */
export function jobMeta(job) {
  const j = job || {};
  const base = JOB_TYPES[j.kind] || null;
  return {
    kind: j.kind || "",
    icon: (base && base.icon) || DEFAULT_TYPE.icon,
    title: (base && base.title) || j.preview || DEFAULT_TYPE.title,
    route: (base && base.route) || DEFAULT_TYPE.route,
    stages: (base && base.stages) || DEFAULT_TYPE.stages,
    result: (base && base.result) || DEFAULT_TYPE.result,
  };
}

/**
 * Маршрут возврата к задаче. Параметр job нужен экранам, которые умеют
 * подхватывать незавершённую задачу по ?job=<id> (AiImport так делает).
 * Оракул ведёт в чат без ?question: в отличие от старой плашки, кружок —
 * не «спросить ещё раз», а «вернуться к работе».
 */
export function jobRoute(job) {
  const meta = jobMeta(job);
  const id = job && job.id;
  if (meta.route === "/programs/ai" && id) {
    return `${meta.route}?job=${encodeURIComponent(id)}`;
  }
  return meta.route;
}

/** Процент из записи задачи (бэкенд отдаёт его как progress_pct). */
function rawPct(job) {
  const j = job || {};
  const value = j.pct != null ? j.pct : j.progress_pct;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * Процент для отрисовки. Правило из спеки: 100 % показываем ТОЛЬКО у done —
 * пока задача идёт, бэкенд сам ограничивает прогресс 95 %, и ломать это
 * на клиенте нельзя (полная полоса при живой задаче выглядит как зависание).
 */
function displayPct(job, phase) {
  if (phase === "done") return 100;
  const value = rawPct(job);
  if (value == null) return null;
  return Math.max(0, Math.min(95, Math.round(value)));
}

/** Стадия по проценту — подпись, пока бэкенд не прислал живой progress. */
function stageAt(meta, pct) {
  const stages = (meta && meta.stages) || [];
  if (!stages.length) return "";
  if (pct == null) return stages[0];
  const index = Math.min(
    stages.length - 1,
    Math.max(0, Math.floor((pct / 100) * stages.length)),
  );
  return stages[index];
}

/**
 * Фаза задачи — сердце модуля. Все ветвления статусов живут только здесь,
 * компонент лишь раскрашивает готовые фазы.
 *
 * Порядок проверок важен:
 * 1) expired — завершённое и старое (> 6 ч) вообще не показываем;
 * 2) done/error/canceled — терминальные статусы;
 * 3) stale по флагу (хук поставил после 404 трижды) ИЛИ по молчанию > 10 мин;
 * 4) pending/queued — сервер ещё не начал;
 * 5) running раскладывается на running/live/indeterminate по наличию pct и
 *    текста прогресса.
 */
export function jobPhase(job, now = Date.now()) {
  const j = job || {};
  const status = String(j.status || "running");
  const updated = timestamp(j.updatedAt) || timestamp(j.createdAt) || now;

  // Завершённые задачи не должны копиться в карточке сутками.
  const finished =
    status === "done" || status === "error" || status === "canceled";
  if (finished && now - updated > EXPIRE_MS) return "expired";

  if (status === "done") return "done";
  if (status === "canceled") return "canceled";
  if (status === "error") {
    // «Отменено» — это не поломка, а действие пользователя: тон нейтральный.
    return j.error === "Отменено" ? "canceled" : "error";
  }

  // Хук ставит stale, когда сервер трижды ответил «такой задачи нет».
  if (j.stale === true) return "stale";

  if (status === "pending" || status === "queued") return "queued";

  // running: молчание > 10 мин означает, что связь с задачей потеряна.
  // updatedAt двигается на каждом успешном ответе сервера (это делает хук),
  // поэтому проверка честно отвечает на вопрос «мы давно ничего не слышали?».
  if (now - updated > STALE_MS) return "stale";

  const progress = typeof j.progress === "string" ? j.progress.trim() : "";
  if (rawPct(j) != null) return "running";
  // Текст «мыслей» модели без процента — живая, но неизмеримая работа.
  if (progress) return "live";
  return "indeterminate";
}

/**
 * Словесное описание фазы для aria-label и счётчиков. Отдельная функция,
 * чтобы экранный диктор слышал «выполняется», а не «running».
 */
export function jobPhaseWord(phase) {
  switch (phase) {
    case "queued":
      return "в очереди";
    case "running":
    case "live":
    case "indeterminate":
      return "выполняется";
    case "done":
      return "готово";
    case "error":
      return "ошибка";
    case "canceled":
      return "отменено";
    case "stale":
      return "нет связи";
    case "expired":
      return "истекло";
    default:
      return "в работе";
  }
}

/** Русская плюрализация: 1 задача / 2 задачи / 5 задач. */
export function pluralRu(count, one, few, many) {
  const n = Math.abs(count) % 100;
  const n1 = n % 10;
  if (n > 10 && n < 20) return many;
  if (n1 > 1 && n1 < 5) return few;
  if (n1 === 1) return one;
  return many;
}

/**
 * Возраст задачи человеческим языком: «12 с» | «3 мин» | «1 ч 04 мин».
 * field выбирает, от какой отметки считать: createdAt — сколько ждём,
 * updatedAt — когда завершилось/последний раз отзывалось.
 */
export function jobAgeText(job, now = Date.now(), field = "createdAt") {
  const j = job || {};
  const base =
    timestamp(j[field]) ||
    timestamp(j.createdAt) ||
    timestamp(j.updatedAt) ||
    0;
  if (!base) return "";
  const seconds = Math.max(0, Math.floor((now - base) / 1000));
  if (seconds < 60) return `${seconds} с`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} мин`;
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  if (hours < 24) {
    return restMinutes
      ? `${hours} ч ${String(restMinutes).padStart(2, "0")} мин`
      : `${hours} ч`;
  }
  return `${Math.floor(hours / 24)} д`;
}

/**
 * Полное описание строки задачи: фаза, подписи, процент, тон, действие.
 *
 * tone — не то же самое, что phase: у canceled и stale он нейтральный, у live
 * и indeterminate — «думающий» акцент. Компонент навешивает tone как
 * data-атрибут и больше ничего про статусы не знает.
 *
 * show — правило видимости (единственный источник правды):
 *   * expired не показываем;
 *   * раньше успешный локальный oracle скрывался, потому что его ответ стоял
 *     в ленте под приветствием на главном. Ленту убрали (главный больше не
 *     показывает ответы ИИ), и прятать стало нечего: если скрыть и строку,
 *     ответ исчезает из интерфейса совсем — чат-то закрыт. Поэтому готовый
 *     oracle показываем строкой «Ответ готов · Открыть»: это не ответ, а
 *     ссылка на него, и живёт она в карточке задач, а не на витрине.
 */
export function jobStatusInfo(job, now = Date.now()) {
  const j = job || {};
  const phase = jobPhase(j, now);
  const meta = jobMeta(j);
  // Процент показываем только у фаз с реальным прогрессом. У отменённой,
  // ошибочной и потерявшей связь задачи полоса — обманка: она замирает на
  // последнем значении и выглядит как «вот-вот дойдёт».
  const pct =
    phase === "running" || phase === "done" ? displayPct(j, phase) : null;
  const age = jobAgeText(j, now, "createdAt");
  const sinceUpdate = jobAgeText(j, now, "updatedAt");
  const progress = typeof j.progress === "string" ? j.progress.trim() : "";

  let label = "";
  let detail = "";
  let tone = phase;

  switch (phase) {
    case "queued":
      label = "В очереди";
      detail = age ? `ожидает старта · ${age}` : "ожидает старта";
      break;
    case "running":
      label = progress || stageAt(meta, pct);
      detail = `${pct}% · ${age}`;
      break;
    case "live":
      label = progress;
      detail = `думает ${age}`;
      break;
    case "indeterminate":
      // Оракул в чате — это тот самый индикатор «Оракул думает»: у него нет
      // ни процента, ни текста прогресса, только время.
      label = j.kind === "oracle" ? "Оракул думает…" : meta.title;
      detail = j.kind === "oracle" ? `думает ${age}` : `выполняется · ${age}`;
      break;
    case "done":
      label = (j.result && j.result.name) || meta.result;
      detail = sinceUpdate ? `готово · ${sinceUpdate} назад` : "готово";
      break;
    case "error":
      label = j.error || "Не удалось выполнить";
      detail = sinceUpdate ? `ошибка · ${sinceUpdate} назад` : "ошибка";
      break;
    case "canceled":
      label = "Отменено";
      detail = sinceUpdate ? `отменено · ${sinceUpdate} назад` : "отменено";
      tone = "neutral";
      break;
    case "stale":
      label = "Нет связи с задачей";
      detail = sinceUpdate
        ? `последний ответ ${sinceUpdate} назад`
        : "сервер не отвечает";
      tone = "stale";
      break;
    case "expired":
    default:
      label = "Истекло";
      detail = "";
      tone = "expired";
      break;
  }

  // Скрываем только просроченные: готовый ответ Оракула — единственное место,
  // откуда к нему можно вернуться, на главной его больше нигде нет.
  const show = phase !== "expired";

  // Действие строки. Активные задачи ведут туда, где их можно смотреть
  // (экран сам подхватит ?job=<id>); завершённые открывают результат;
  // ошибку можно повторить на экране-источнике; потерянные и отменённые —
  // только скрыть, открывать в них нечего.
  let action = "hide";
  if (phase === "done" || ACTIVE_PHASES.includes(phase)) action = "open";
  else if (phase === "error") action = "retry";

  return {
    phase,
    label,
    detail,
    pct,
    tone,
    show,
    action,
    // Возраст в секундах нужен, чтобы секунды в строке шли, даже когда текст
    // подписи не меняется (образец «12 с» → «13 с» без мутации label).
    ageSeconds: Math.max(
      0,
      Math.floor((now - (timestamp(j.createdAt) || now)) / 1000),
    ),
  };
}

/** Ярлык действия для кнопки в строке задачи. */
export function jobActionLabel(action) {
  if (action === "open") return "Открыть";
  if (action === "retry") return "Повторить";
  return "Скрыть";
}

/**
 * Активна ли задача. Спека называет running||queued, но live и indeterminate —
 * это те же running без числа (см. таблицу статусов). Если не учитывать их,
 * индикатор «Оракул думает» и кольцо «бегущая дуга» считались бы простоем.
 */
export function jobIsActive(job, now = Date.now()) {
  return ACTIVE_PHASES.includes(jobPhase(job, now));
}

/** Нужно ли вообще показывать задачу (правило из jobStatusInfo.show). */
export function jobVisible(job, now = Date.now()) {
  return jobStatusInfo(job, now).show;
}

/** Порядок строк в карточке: активные сверху, проблемы выше готовых. */
const PHASE_ORDER = {
  running: 0,
  live: 0,
  indeterminate: 0,
  queued: 1,
  error: 2,
  stale: 3,
  done: 4,
  canceled: 5,
  expired: 6,
};

/**
 * Сводка для свёрнутого кружка: видимые строки (уже отсортированные),
 * активные задачи, агрегированный процент и счётчики для aria-label.
 *
 * aggregatePct — среднее по активным задачам, у которых процент есть.
 * Нет ни одного процента (или нет активных) → null: кружок рисует бегущую
 * дугу, а не фальшивые 0 %.
 */
export function jobSummary(jobs, now = Date.now()) {
  const rows = (Array.isArray(jobs) ? jobs : [])
    .map((job) => ({ job, info: jobStatusInfo(job, now) }))
    .filter((row) => row.info.show)
    .sort((a, b) => {
      const orderA = PHASE_ORDER[a.info.phase] ?? 9;
      const orderB = PHASE_ORDER[b.info.phase] ?? 9;
      if (orderA !== orderB) return orderA - orderB;
      // Внутри одной фазы — свежие сверху.
      return timestamp(b.job.updatedAt) - timestamp(a.job.updatedAt);
    });

  const active = rows.filter((row) => ACTIVE_PHASES.includes(row.info.phase));
  const withPct = active.filter((row) => typeof row.info.pct === "number");
  const aggregatePct = withPct.length
    ? Math.round(
        withPct.reduce((sum, row) => sum + row.info.pct, 0) / withPct.length,
      )
    : null;

  const done = rows.filter((row) => row.info.phase === "done").length;

  return {
    rows,
    active,
    total: rows.length,
    // done отдельно от finished: «всё завершено успехом» — это только done,
    // иначе набор из одних отмен показывал бы галочку.
    done,
    errors: rows.filter((row) => row.info.phase === "error").length,
    finished: rows.filter((row) => FINISHED_PHASES.includes(row.info.phase))
      .length,
    stale: rows.filter((row) => row.info.phase === "stale").length,
    aggregatePct,
  };
}
