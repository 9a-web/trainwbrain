/**
 * OracleChat — подраздел «Вопрос»: полноценный многоходовой чат с агентами.
 *
 * Что здесь есть (и чего не было раньше):
 *  • диалог, а не один ответ: история уходит на сервер, уточнения работают;
 *  • роли-агенты с разными задачами и быстрыми пресетами;
 *  • сохранённые треды: чат не теряется при перезагрузке и смене экрана;
 *  • подтверждение мутаций: ничего не пишется в план/дневник без «Да»;
 *  • «Повторить» и «Ответить заново» вместо тупика после ошибки;
 *  • остановка запроса, счётчик символов, авторастущее поле, безопасная
 *    клавиатура и кнопка «вниз»;
 *  • источники — человеческим языком, а не «F1/F2».
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Sparkles, Send, Square, Plus, ChevronDown, X, Trash2, MessageSquareText,
  Check, AlertCircle, Loader2, ArrowDown, Layers, History, BarChart3,
  Target, PencilLine, Trophy, CalendarDays, Flame,
} from "@/lib/tabler-icons";
import { useBackButton } from "@/hooks/useTelegramUI";
import {
  oracleChat, getOracleAgents, getOracleThreads, getOracleThread,
  deleteOracleThread,
} from "@/api";
import { haptic, hapticSelection, hapticNotify } from "@/lib/platform";
import { addBgJob, updateBgJob, removeBgJob } from "@/hooks/useBackgroundJobs";
import toast from "@/lib/toast";
import OracleAnswer from "./OracleAnswer";
import { BorderBeam } from "@/components/ui/border-beam";
import { pluralN } from "./format";
// Чат сам гасит навигацию на время открытых листов (агенты, история, «Да/Нет»).
import { useNavOverlay } from "@/context/NavChromeContext";
import "./tokens.css";
import "./OracleChat.css";

/* ---------- локальный фолбэк: чат работает даже если /oracle/context без агентов ---------- */
const FALLBACK_AGENTS = [
  {
    id: "oracle", name: "Оракул", tagline: "Точные факты по твоим тренировкам",
    icon: "sparkles", accent: "#FF8A24", tools: false,
    greeting: "Спроси про рекорд, историю упражнения, объём или восстановление — отвечу только цифрами из приложения.",
  },
  {
    id: "coach", name: "Тренер", tagline: "Решения: идти на рекорд, что делать сегодня",
    icon: "target", accent: "#6CCB96", tools: true,
    greeting: "Скажи, что планируешь, — посмотрю восстановление, историю и предложу конкретные веса.",
  },
  {
    id: "analyst", name: "Аналитик", tagline: "Объём, перекосы, застой и динамика",
    icon: "chart", accent: "#4FC3F7", tools: true,
    greeting: "Разберу объём, перекосы по группам и что перестало расти. Спрашивай цифрами или словами.",
  },
  {
    id: "builder", name: "Конструктор", tagline: "Соберёт тренировку из твоей истории",
    icon: "layers", accent: "#C77DFF", tools: true,
    greeting: "Соберу тренировку с реальными весами из твоей истории. Скажи группу или сколько времени есть.",
  },
];

const FALLBACK_TASKS = [
  { id: "week_review", agent: "analyst", title: "Разбор недели", subtitle: "объём, перекосы, что просело",
    prompt: "Разбери мою неделю: объём по группам мышц, перекосы и что просело." },
  { id: "record_ready", agent: "coach", title: "Готов ли к рекорду", subtitle: "восстановление и раскладка",
    prompt: "Стоит ли сегодня идти на рекорд в жиме лёжа? Если да — какая раскладка?" },
  { id: "build_legs", agent: "builder", title: "Тренировка на ноги", subtitle: "из истории, с весами",
    prompt: "Собери тренировку на ноги из моей истории." },
  { id: "stalls", agent: "analyst", title: "Что не растёт", subtitle: "застой и причина",
    prompt: "Что не растёт и что с этим делать?" },
  { id: "today", agent: "coach", title: "План на сегодня", subtitle: "что делать в зале",
    prompt: "Что мне делать на тренировке сегодня?" },
  { id: "history", agent: "oracle", title: "Последние тренировки", subtitle: "факты по датам",
    prompt: "Покажи последние тренировки: дата, название, подходы, тоннаж." },
];

const EXAMPLE_QUESTIONS = {
  oracle: [
    "Какой рекорд в жиме лёжа?",
    "Сколько подходов на спину за неделю?",
    "Когда я последний раз делал присед?",
  ],
  coach: [
    "Стоит ли сегодня идти на рекорд?",
    "Что делать на тренировке сегодня?",
    "Нормально ли я восстанавливаюсь?",
  ],
  analyst: [
    "Есть ли перекос по группам мышц?",
    "Что не растёт и почему?",
    "Как менялся тоннаж за месяц?",
  ],
  builder: [
    "Собери тренировку на ноги",
    "Тренировка на грудь и спину на 45 минут",
    "Что добавить в отстающие группы?",
  ],
};

const AGENT_ICONS = {
  sparkles: Sparkles,
  target: Target,
  chart: BarChart3,
  layers: Layers,
  history: History,
  trophy: Trophy,
  calendar: CalendarDays,
  flame: Flame,
};

const TASK_ICONS = {
  week_review: BarChart3,
  record_ready: Trophy,
  build_legs: Layers,
  stalls: Flame,
  today: CalendarDays,
  history: History,
};

const MAX_INPUT = 2000;
const MUTATING = new Set([
  "session_set", "session_mark_set_done", "session_scheme", "session_add_exercise",
  "session_finish", "session_pause",
  "diary_start_session", "plan_exercise_update", "plan_add_exercise",
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function agentIcon(icon, size = 17) {
  const Icon = AGENT_ICONS[icon] || Sparkles;
  return <Icon size={size} />;
}

function timeOf(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function relTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 90) return "только что";
  if (diff < 3600) return `${Math.round(diff / 60)} мин назад`;
  if (diff < 86400) return `${Math.round(diff / 3600)} ч назад`;
  if (diff < 172800) return "вчера";
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/* ---------- «печатает…» с честным таймером ---------- */
function Thinking({ agent, startedAt }) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSec(Math.round((Date.now() - startedAt) / 1000)), 500);
    return () => clearInterval(t);
  }, [startedAt]);
  return (
    <div className="ochat-think" role="status" aria-live="polite">
      <span className="ochat-think-dot" style={{ background: agent.accent }} />
      <span className="ochat-think-text">
        {agent.name} смотрит данные
        <span className="ochat-dots"><i /><i /><i /></span>
      </span>
      {sec >= 4 && <span className="ochat-think-sec">{sec} с</span>}
    </div>
  );
}

/* ---------- одна реплика ---------- */
function Message({ msg, agent, canEditPlan, applying, applied, onApply, onFollowUp,
                   onRegenerate, onRetry }) {
  if (msg.role === "user") {
    return (
      <div className="ochat-row user" data-testid="chat-user-message">
        <div className="ochat-bubble user">
          <span className="ochat-bubble-text">{msg.content}</span>
          <span className="ochat-bubble-time">{timeOf(msg.created_at)}</span>
        </div>
      </div>
    );
  }

  if (msg.role === "error") {
    return (
      <div className="ochat-row bot">
        <div className="ochat-error" role="alert">
          <AlertCircle size={16} />
          <span className="ochat-error-text">{msg.content}</span>
          {onRetry && (
            <button type="button" className="ochat-retry" onClick={() => onRetry(msg)}>
              Повторить
            </button>
          )}
        </div>
      </div>
    );
  }

  const answerId = msg.answer?.answer_id;
  const appliedKinds = answerId
    ? Object.keys(applied)
      .filter((k) => k.startsWith(`${answerId}:`))
      .map((k) => k.slice(String(answerId).length + 1))
    : [];
  return (
    <div className="ochat-row bot" data-testid="chat-bot-message">
      <OracleAnswer
        answer={msg.answer || { answer: msg.content }}
        answerId={answerId}
        appliedKinds={appliedKinds}
        applying={applying?.answerId === answerId ? applying.kind : null}
        canEditPlan={canEditPlan}
        // Действие всегда привязано к СВОЕМУ ответу: у старого сообщения
        // свой answer_id, иначе кнопка применит параметры другого вопроса.
        onApply={(action) => onApply(action, answerId)}
        onFollowUp={onFollowUp}
        onRegenerate={onRegenerate}
      />
    </div>
  );
}

export default function OracleChat({
  athleteId,
  sessionId,
  planId,
  canEditPlan = true,
  agentsData,
  initialQuestion = "",
  onQuestionConsumed,
  onApply,          // (action, answerId) => Promise<void> — мутации/переходы
  onAnswer,         // (result) => void — родителю, чтобы обновить кабинет
  onOverlayChange,  // (bool) => void — открыт ли лист поверх чата
}) {
  const agents = agentsData?.agents?.length ? agentsData.agents : FALLBACK_AGENTS;
  // Четыре плитки, а не шесть: в ленте высотой ~330 px шесть карточек и три
  // примера не помещались, и нижний ряд срезался композером. Остальное
  // доступно обычным вопросом.
  const tasks = (agentsData?.tasks?.length ? agentsData.tasks : FALLBACK_TASKS).slice(0, 4);
  const defaultAgent = agentsData?.default_agent || "oracle";

  const [agentId, setAgentId] = useState(() => {
    try {
      const saved = localStorage.getItem("twb_oracle_agent");
      if (saved && (agentsData?.agents || []).some((a) => a.id === saved)) return saved;
    } catch (e) { /* приватный режим */ }
    return defaultAgent;
  });
  const agent = agents.find((a) => a.id === agentId) || agents[0] || FALLBACK_AGENTS[0];

  const [messages, setMessages] = useState([]);
  const [threadId, setThreadId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [input, setInput] = useState("");
  // null | { answerId, kind }: «применяется» и «применено» относятся к
  // конкретному ответу. Раньше это был общий словарь по kind, и нажатие в
  // одном ответе помечало кнопку выполненной во всех остальных.
  const [applying, setApplying] = useState(null);
  const [applied, setApplied] = useState({});
  const [confirm, setConfirm] = useState(null);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [threadsOpen, setThreadsOpen] = useState(false);
  const [threads, setThreads] = useState([]);
  const [threadsLoading, setThreadsLoading] = useState(false);
  const [showJump, setShowJump] = useState(false);
  const [kbOffset, setKbOffset] = useState(0);
  const [startedAt, setStartedAt] = useState(0);
  // Луч на контуре поля ввода работает как индикатор состояния, а не как
  // украшение: пока поле пустое — еле тлеет, при наборе разгорается, во время
  // ответа модели бежит быстро. Так анимация сообщает, что происходит.
  const [composerFocus, setComposerFocus] = useState(false);

  const scrollRef = useRef(null);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const abortRef = useRef(null);
  const bgJobRef = useRef(null);
  const restoredRef = useRef(false);
  const live = useRef({ messages: [], threadId: null, agentId });
  live.current = { messages, threadId, agentId };

  const threadKey = `twb_oracle_thread:${athleteId || "me"}`;

  // Кнопка «назад» в Telegram: пока открыт лист, она закрывает лист, а не
  // уводит со страницы. Родитель тоже слушает эту кнопку, поэтому сообщаем ему
  // про открытый лист (см. onOverlayChange) — иначе сработали бы оба.
  const overlayOpen = agentsOpen || threadsOpen || !!confirm;
  // Открытый лист — повод убрать нижнюю навигацию: он сам прижат к низу экрана.
  useNavOverlay(overlayOpen);
  useBackButton(overlayOpen, () => {
    if (confirm) setConfirm(null);
    else if (threadsOpen) setThreadsOpen(false);
    else if (agentsOpen) setAgentsOpen(false);
  });

  useEffect(() => {
    onOverlayChange?.(overlayOpen);
  }, [overlayOpen, onOverlayChange]);

  /* ---------- прокрутка ---------- */
  const scrollToEnd = useCallback((smooth = true) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);

  useEffect(() => {
    if (!loading) return;
    scrollToEnd();
  }, [loading, scrollToEnd]);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowJump(gap > 160);
  }, []);

  /* ---------- клавиатура (Telegram WebView / iOS) ---------- */
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const apply = () => {
      const offset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setKbOffset(offset > 80 ? offset : 0);
    };
    apply();
    vv.addEventListener("resize", apply);
    vv.addEventListener("scroll", apply);
    return () => {
      vv.removeEventListener("resize", apply);
      vv.removeEventListener("scroll", apply);
    };
  }, []);

  /* ---------- треды ---------- */
  const loadThreads = useCallback(async () => {
    setThreadsLoading(true);
    try {
      const res = await getOracleThreads();
      setThreads((res.threads || []).filter((t) => !athleteId || String(t.athlete_id) === String(athleteId)));
    } catch (e) {
      /* история — не критичный путь: чат работает и без неё */
    } finally {
      setThreadsLoading(false);
    }
  }, [athleteId]);

  const openThread = useCallback(async (id) => {
    setThreadsOpen(false);
    try {
      const doc = await getOracleThread(id);
      const restored = (doc.messages || []).map((m) => ({
        id: `${m.created_at}-${m.role}`,
        role: m.role,
        content: m.content,
        answer: m.answer,
        created_at: m.created_at,
      }));
      setMessages(restored);
      setThreadId(doc.id);
      setAgentId(doc.agent || agentId);
      setApplied({});
      try { localStorage.setItem(threadKey, doc.id); } catch (e) { /* noop */ }
      requestAnimationFrame(() => scrollToEnd(false));
    } catch (e) {
      toast.error("Не удалось открыть чат");
    }
  }, [agentId, scrollToEnd, threadKey]);

  const newChat = useCallback(() => {
    abortRef.current?.abort();
    setLoading(false);
    setMessages([]);
    setThreadId(null);
    setApplied({});
    setInput("");
    try { localStorage.removeItem(threadKey); } catch (e) { /* noop */ }
    haptic("light");
    inputRef.current?.focus();
  }, [threadKey]);

  const removeThread = useCallback(async (id, e) => {
    e?.stopPropagation();
    try {
      await deleteOracleThread(id);
      setThreads((prev) => prev.filter((t) => t.id !== id));
      if (id === live.current.threadId) newChat();
      toast.success("Чат удалён");
    } catch (err) {
      toast.error("Не удалось удалить чат");
    }
  }, [newChat]);

  /* ---------- смена атлета ---------- */
  // Треды и вопросы привязаны к атлету: при переключении «Я ⇄ клиент» чат
  // начинается заново, иначе ответы по одному человеку остались бы на экране
  // другого (и кнопки применяли бы действия к чужой тренировке).
  const athleteKey = athleteId ? String(athleteId) : "me";
  const athleteRef = useRef(athleteKey);
  useEffect(() => {
    if (athleteRef.current === athleteKey) return;
    athleteRef.current = athleteKey;
    setMessages([]);
    setThreadId(null);
    setApplied({});
    setInput("");
  }, [athleteKey]);

  /* ---------- восстановление последнего треда ---------- */
  useEffect(() => {
    if (restoredRef.current === threadKey) return;
    restoredRef.current = threadKey;
    let saved = null;
    try { saved = localStorage.getItem(threadKey); } catch (e) { /* noop */ }
    if (saved) openThread(saved);
  }, [threadKey, openThread]);

  /* ---------- отправка ---------- */
  const buildHistory = (list, keep = 12) => list
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-keep)
    .map((m) => ({
      role: m.role,
      content: m.role === "assistant"
        ? (m.answer?.answer || m.content || "")
        : m.content,
    }));

  const send = useCallback(async (rawText, opts = {}) => {
    const text = (rawText ?? input).trim();
    if (!text || loading) return;
    if (text.length < 2) {
      toast.info("Напиши вопрос подробнее");
      return;
    }
    haptic("light");
    setInput("");
    setShowJump(false);

    const userMsg = { id: `u-${Date.now()}`, role: "user", content: text, created_at: new Date().toISOString() };
    // replaceLast — это «ответить заново»/«повторить»: старую реплику
    // пользователя и её ответ выбрасываем, иначе в истории окажется два
    // одинаковых вопроса подряд и агент запутается в контексте.
    let base = live.current.messages;
    if (opts.replaceLast) {
      base = base.slice();
      while (base.length && base[base.length - 1].role !== "user") base.pop();
      base.pop();
    }
    const nextMessages = [...base, userMsg];
    setMessages(nextMessages);
    setLoading(true);
    setStartedAt(Date.now());
    requestAnimationFrame(() => scrollToEnd());

    const controller = new AbortController();
    abortRef.current = controller;

    if (bgJobRef.current) removeBgJob(bgJobRef.current);
    const jobId = `oracle_chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    bgJobRef.current = jobId;
    // local: сервер не знает этот job-id, опрашивать его бессмысленно.
    addBgJob({ id: jobId, kind: "oracle", preview: text, local: true });

    try {
      // Небольшая задержка кадра: браузер успевает отрисовать сообщение и
      // «печатает…», иначе на медленном телефоне экран «замирает».
      await sleep(16);
      const res = await oracleChat({
        messages: buildHistory(nextMessages),
        thread_id: live.current.threadId || undefined,
        agent: live.current.agentId,
        athlete_id: athleteId ? Number(athleteId) : undefined,
        session_id: sessionId || undefined,
        plan_id: planId || undefined,
      }, { signal: controller.signal });

      const assistant = {
        id: `a-${Date.now()}`,
        role: "assistant",
        content: res.answer || "",
        answer: res,
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistant]);
      setThreadId(res.thread_id || null);
      if (res.thread_id) {
        try { localStorage.setItem(threadKey, res.thread_id); } catch (e) { /* noop */ }
      }
      updateBgJob(jobId, {
        status: "done", pct: 100, progress: "Ответ готов",
        result: { answer: res.answer, decision: res.decision },
      });
      hapticNotify("success");
      onAnswer?.(res);
      requestAnimationFrame(() => scrollToEnd());
    } catch (e) {
      const aborted = e?.name === "AbortError" || e?.code === "ERR_CANCELED";
      if (aborted) {
        setMessages(base);
        updateBgJob(jobId, { status: "error", error: "Отменено" });
      } else {
        const msg = e?.response?.data?.detail || e?.message || "Не удалось получить ответ";
        setMessages((prev) => [...prev, {
          id: `e-${Date.now()}`, role: "error", content: msg, retry: text,
        }]);
        updateBgJob(jobId, { status: "error", error: msg });
        hapticNotify("error");
        toast.error(msg);
      }
    } finally {
      setLoading(false);
      abortRef.current = null;
      bgJobRef.current = null;
    }
  }, [input, loading, athleteId, sessionId, planId, threadKey, scrollToEnd, onAnswer]);

  const sendRef = useRef(send);
  sendRef.current = send;

  /* Вопрос, переданный снаружи (кнопка в кабинете, ссылка ?question=…).
     Отправляем один раз и просим родителя очистить поле, чтобы возврат на
     вкладку не отправлял его повторно. */
  const askedOnceRef = useRef("");
  useEffect(() => {
    if (!initialQuestion || initialQuestion.length < 3) return;
    // Один и тот же внешний вопрос не должен уйти дважды, даже если родитель
    // перерисуется раньше, чем очистит поле (иначе двойной запрос к ИИ).
    if (askedOnceRef.current === initialQuestion) return;
    askedOnceRef.current = initialQuestion;
    onQuestionConsumed?.();
    sendRef.current?.(initialQuestion);
  }, [initialQuestion, onQuestionConsumed]);

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const retry = useCallback((msg) => {
    if (!msg?.retry) return;
    setMessages((prev) => prev.filter((m) => m.id !== msg.id));
    send(msg.retry, { replaceLast: true });
  }, [send]);

  const regenerate = useCallback(() => {
    const lastUser = [...live.current.messages].reverse().find((m) => m.role === "user");
    if (!lastUser || loading) return;
    setMessages((prev) => {
      const idx = prev.map((m) => m.role).lastIndexOf("assistant");
      return idx === -1 ? prev : prev.slice(0, idx);
    });
    // Даём React применить состояние, иначе send() возьмёт старую историю.
    setTimeout(() => send(lastUser.content, { replaceLast: true }), 0);
  }, [send, loading]);

  /* ---------- действия ---------- */
  const runAction = useCallback(async (action, answerId) => {
    setApplying({ answerId, kind: action.kind });
    try {
      await onApply?.(action, answerId);
      // Ключ — «ответ + действие»: после 409 «уже применено» бэкенд тоже
      // считает действие использованным, и интерфейс должен совпасть.
      setApplied((prev) => ({ ...prev, [`${answerId}:${action.kind}`]: true }));
      hapticNotify("success");
    } catch (e) {
      const status = e?.response?.status;
      if (status === 409) {
        // Повторное нажатие: не пугаем ошибкой, показываем итог.
        setApplied((prev) => ({ ...prev, [`${answerId}:${action.kind}`]: true }));
        toast.info(e?.response?.data?.detail || "Действие уже применено");
      } else {
        toast.error(e?.response?.data?.detail || "Не удалось выполнить действие");
        hapticNotify("error");
      }
    } finally {
      setApplying(null);
      setConfirm(null);
    }
  }, [onApply]);

  const applyAction = useCallback(async (action, answerId) => {
    if (!action) return;
    // Всё, что меняет план/дневник, спрашиваем явно: чат не должен править
    // данные «молча», даже если модель уверена.
    if (MUTATING.has(action.kind)) {
      setConfirm({ action, answerId });
      return;
    }
    await runAction(action, answerId);
  }, [runAction]);

  const pickAgent = useCallback((id) => {
    setAgentId(id);
    setAgentsOpen(false);
    hapticSelection();
    try { localStorage.setItem("twb_oracle_agent", id); } catch (e) { /* noop */ }
    // Смена роли = новый разговор: иначе агент ответит на прошлый контекст.
    if (live.current.messages.length) newChat();
  }, [newChat]);

  const askTask = useCallback((task) => {
    if (task.agent && task.agent !== agentId) {
      setAgentId(task.agent);
      try { localStorage.setItem("twb_oracle_agent", task.agent); } catch (e) { /* noop */ }
    }
    if (live.current.messages.length) newChat();
    setTimeout(() => sendRef.current?.(task.prompt), 30);
  }, [agentId, newChat]);

  /* ---------- поле ввода ---------- */
  const autoGrow = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, []);

  useEffect(() => { autoGrow(); }, [input, autoGrow]);

  const submit = (e) => {
    e?.preventDefault();
    if (loading) return;
    send();
  };

  const historyForEmpty = useMemo(() => EXAMPLE_QUESTIONS[agent.id] || EXAMPLE_QUESTIONS.oracle, [agent.id]);
  // Подсказка про Enter нужна только там, где есть физическая клавиатура:
  // на телефоне она занимает строку и ничего не объясняет.
  const hasKeyboard = useMemo(() => {
    if (typeof window === "undefined" || !window.matchMedia) return false;
    return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  }, []);
  const isEmpty = messages.length === 0;

  // Три состояния луча вместо одного: спокойный контур в покое, живой при
  // наборе и быстрый, пока модель отвечает.
  // glowSize держим меньше единицы: на дефолтном размытии ореол расплывался
  // в мутное пятно под полем и перестал читаться как контур.
  const beam = loading
    ? { duration: 1.3, strength: 1, glowSize: 0.85 }
    : composerFocus || input.trim().length > 0
      ? { duration: 2.6, strength: 0.8, glowSize: 0.6 }
      : { duration: 4.2, strength: 0.35, glowSize: 0.45 };

  return (
    <div
      className="ochat"
      data-testid="oracle-chat"
      // Сдвиг композера над экранной клавиатурой Telegram WebView: считаем по
      // visualViewport, а не по «угаданной» высоте окна. data-kb включает
      // соответствующий отступ в CSS — инлайновый стиль там не годится,
      // потому что композер стоит в потоке флекс-колонки.
      data-kb={kbOffset > 0 ? "on" : "off"}
      style={{ "--ochat-kb": `${kbOffset}px` }}
    >
      {/* выбор роли */}
      <button
        type="button"
        className="ochat-agentbar"
        onClick={() => { setAgentsOpen(true); hapticSelection(); }}
        aria-label="Сменить агента"
      >
        <span className="ochat-agentbar-icon" style={{ color: agent.accent, background: `${agent.accent}22` }}>
          {agentIcon(agent.icon, 16)}
        </span>
        <span className="ochat-agentbar-text">
          <span className="ochat-agentbar-name">{agent.name}</span>
          <span className="ochat-agentbar-tagline">{agent.tagline}</span>
        </span>
        <ChevronDown size={16} className="ochat-agentbar-chev" />
      </button>

      {/* лента */}
      <div
        className="ochat-scroll"
        ref={scrollRef}
        onScroll={onScroll}
        role="log"
        aria-live="polite"
        aria-label="Диалог с агентом"
      >
        {isEmpty && (
          <div className="ochat-empty">
            {/* Имя агента уже видно в плашке роли выше — в приветствии
                повторяли его третий раз подряд, и экран выглядел как три
                одинаковых заголовка. Здесь только суть и тон. */}
            <div className="ochat-hello">
              <span className="ochat-hello-avatar" style={{ background: `${agent.accent}1f`, color: agent.accent }}>
                {agentIcon(agent.icon, 22)}
              </span>
              <p className="ochat-hello-text">{agent.greeting}</p>
            </div>

            <div className="ochat-empty-label">С чего начать</div>
            <div className="ochat-tasks">
              {tasks.map((t) => {
                const Icon = TASK_ICONS[t.id] || Sparkles;
                return (
                  <button
                    key={t.id}
                    type="button"
                    className="ochat-task"
                    onClick={() => askTask(t)}
                  >
                    <span className="ochat-task-icon"><Icon size={15} /></span>
                    <span className="ochat-task-body">
                      <span className="ochat-task-title">{t.title}</span>
                      <span className="ochat-task-sub">{t.subtitle}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Без отдельного заголовка: строка пилюль читается как
                продолжение подсказок, а лишний лейбл выталкивал низ
                пустого состояния под композер. */}
            <div className="ochat-examples" aria-label="Примеры вопросов">
              {historyForEmpty.slice(0, 2).map((q) => (
                <button
                  key={q}
                  type="button"
                  className="ochat-example"
                  onClick={() => send(q)}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <Message
            key={m.id}
            msg={m}
            agent={agent}
            canEditPlan={canEditPlan}
            applying={applying}
            applied={applied}
            onApply={applyAction}
            onFollowUp={(q) => send(q)}
            onRegenerate={regenerate}
            onRetry={retry}
          />
        ))}

        {loading && (
          <div className="ochat-row bot">
            <Thinking agent={agent} startedAt={startedAt} />
            <button type="button" className="ochat-cancel" onClick={stop}>Остановить</button>
          </div>
        )}
        <div ref={endRef} className="ochat-end" />
      </div>

      {showJump && (
        <button
          type="button"
          className="ochat-jump"
          onClick={() => scrollToEnd()}
          aria-label="Вниз, к последнему сообщению"
        >
          <ArrowDown size={16} />
        </button>
      )}

      {/* ввод */}
      <form
        className="ochat-composer"
        onSubmit={submit}
        style={{ transform: kbOffset ? `translateY(-${kbOffset}px)` : undefined }}
      >
        <BorderBeam
          className="ochat-beam"
          size="md"
          colorVariant="sunset"
          theme="dark"
          borderRadius={20}
          duration={beam.duration}
          strength={beam.strength}
          glowSize={beam.glowSize}
        >
          {/* Панель целиком в одном контуре: служебные чипы и поле ввода — две
              строки внутри одной рамки, а не рамка под полем и отдельная
              строка кнопок над ней. */}
          <div className={`ochat-panel ${loading ? "busy" : ""}`}>
            <div className="ochat-panel-top">
              <button
                type="button"
                className="ochat-chip"
                onClick={newChat}
                title="Новый чат"
                aria-label="Новый чат"
              >
                <Plus size={14} />
                <span>Новый</span>
              </button>
              <button
                type="button"
                className="ochat-chip"
                onClick={() => { setThreadsOpen(true); loadThreads(); }}
                title="История чатов"
                aria-label="История чатов"
              >
                <History size={14} />
                <span>История</span>
              </button>
              {input.length > 500 && (
                <span className={`ochat-count ${input.length > MAX_INPUT ? "over" : ""}`}>
                  {input.length}/{MAX_INPUT}
                </span>
              )}
            </div>

            <div className="ochat-field">
              <textarea
                ref={inputRef}
                className="ochat-input"
                value={input}
                onChange={(e) => setInput(e.target.value.slice(0, MAX_INPUT))}
                onFocus={() => setComposerFocus(true)}
                onBlur={() => setComposerFocus(false)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    submit();
                  }
                }}
                placeholder="Спроси про тренировки…"
                rows={1}
                maxLength={MAX_INPUT}
                aria-label="Вопрос агенту"
                enterKeyHint="send"
              />
              {loading ? (
                <button type="button" className="ochat-send stop" onClick={stop} aria-label="Остановить">
                  <Square size={16} />
                </button>
              ) : (
                <button
                  type="submit"
                  className="ochat-send"
                  disabled={input.trim().length < 2}
                  aria-label="Отправить"
                >
                  <Send size={17} />
                </button>
              )}
            </div>
          </div>
        </BorderBeam>
        {hasKeyboard && (
          <div className="ochat-hint">Enter — отправить · Shift+Enter — новая строка</div>
        )}
      </form>

      {/* лист выбора агента */}
      {agentsOpen && (
        <div className="ochat-sheet-wrap" role="dialog" aria-modal="true" aria-label="Выбор агента">
          <div className="ochat-sheet-backdrop" onClick={() => setAgentsOpen(false)} />
          <div className="ochat-sheet">
            <div className="ochat-sheet-head">
              <span className="ochat-sheet-title">Кто отвечает</span>
              <button className="ochat-sheet-close" onClick={() => setAgentsOpen(false)} aria-label="Закрыть">
                <X size={18} />
              </button>
            </div>
            <div className="ochat-sheet-body">
              {agents.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className={`ochat-agent-option ${a.id === agentId ? "active" : ""}`}
                  onClick={() => pickAgent(a.id)}
                >
                  <span className="ochat-agent-option-icon" style={{ color: a.accent, background: `${a.accent}1f` }}>
                    {agentIcon(a.icon, 17)}
                  </span>
                  <span className="ochat-agent-option-body">
                    <span className="ochat-agent-option-name">
                      {a.name}
                      {a.tools && <span className="ochat-badge">инструменты</span>}
                    </span>
                    <span className="ochat-agent-option-tagline">{a.tagline}</span>
                  </span>
                  {a.id === agentId && <Check size={17} className="ochat-agent-option-check" />}
                </button>
              ))}
            </div>
            <div className="ochat-sheet-note">
              Смена роли начинает новый разговор. Факты и цифры проверяются одинаково у всех.
            </div>
          </div>
        </div>
      )}

      {/* лист истории */}
      {threadsOpen && (
        <div className="ochat-sheet-wrap" role="dialog" aria-modal="true" aria-label="История чатов">
          <div className="ochat-sheet-backdrop" onClick={() => setThreadsOpen(false)} />
          <div className="ochat-sheet">
            <div className="ochat-sheet-head">
              <span className="ochat-sheet-title">История чатов</span>
              <button className="ochat-sheet-close" onClick={() => setThreadsOpen(false)} aria-label="Закрыть">
                <X size={18} />
              </button>
            </div>
            <div className="ochat-sheet-body">
              {threadsLoading && (
                <div className="ochat-sheet-loading"><Loader2 size={18} className="spin" /> Загружаю…</div>
              )}
              {!threadsLoading && threads.length === 0 && (
                <div className="ochat-sheet-empty">Здесь появятся твои прошлые разговоры</div>
              )}
              {threads.map((t) => (
                <div
                  key={t.id}
                  className={`ochat-thread ${t.id === threadId ? "active" : ""}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => openThread(t.id)}
                  onKeyDown={(e) => { if (e.key === "Enter") openThread(t.id); }}
                >
                  <span className="ochat-thread-icon"><MessageSquareText size={16} /></span>
                  <span className="ochat-thread-body">
                    <span className="ochat-thread-title">{t.title || "Чат"}</span>
                    <span className="ochat-thread-meta">
                      {relTime(t.updated_at)} · {pluralN(t.messages_count || 0, "сообщение", "сообщения", "сообщений")}
                    </span>
                  </span>
                  <button
                    className="ochat-thread-del"
                    onClick={(e) => removeThread(t.id, e)}
                    aria-label="Удалить чат"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* подтверждение мутации */}
      {confirm && (
        <div className="ochat-sheet-wrap" role="dialog" aria-modal="true" aria-label="Подтверждение">
          <div className="ochat-sheet-backdrop" onClick={() => setConfirm(null)} />
          <div className="ochat-confirm">
            <div className="ochat-confirm-icon"><PencilLine size={20} /></div>
            <div className="ochat-confirm-title">{confirm.action.title}</div>
            {confirm.action.why && <div className="ochat-confirm-why">{confirm.action.why}</div>}
            <div className="ochat-confirm-hint">
              Это изменит твои данные. Отменить можно на экране тренировки или плана.
            </div>
            <div className="ochat-confirm-actions">
              <button className="ochat-btn ghost" onClick={() => setConfirm(null)}>Отмена</button>
              <button
                className="ochat-btn primary"
                onClick={() => runAction(confirm.action, confirm.answerId)}
                disabled={!!applying}
              >
                {applying ? <Loader2 size={15} className="spin" /> : <Check size={15} />}
                Применить
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
