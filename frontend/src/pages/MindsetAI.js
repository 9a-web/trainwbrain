import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft, ArrowRight, RefreshCw, Send, Sparkles, Brain, Target, Layers,
  Activity, ShieldCheck, Check, Route, Wand2, MessageSquareText, Clock,
  FileText, Camera, PencilLine, NotebookPen, ChevronDown,
} from "@/lib/tabler-icons";
import { useBackButton } from "@/hooks/useTelegramUI";
import "./MindsetAI.css";

/* Три фазы одного цикла: модель принимает данные, обрабатывает их и отдаёт
   результат. Фаза переключается по таймеру и управляет анимацией чипа —
   подсветкой контактов, трасс и сканирующего луча. */
const PHASES = [
  { id: "input", label: "Принимает запрос", short: "Принимает", icon: ArrowRight },
  { id: "process", label: "Обрабатывает контекст", short: "Обрабатывает", icon: RefreshCw },
  { id: "output", label: "Отдаёт результат", short: "Отдаёт", icon: Send },
];
const PHASE_MS = 3400;

const CONSIDERS = [
  { icon: Target, title: "Цель и профиль", text: "Вес, опыт, рабочие веса и задача цикла." },
  { icon: Activity, title: "История тренировок", text: "Что уже делали, с каким объёмом и как давно." },
  { icon: Layers, title: "Текущий план", text: "Новая программа не спорит с действующей." },
  { icon: Clock, title: "Восстановление", text: "Частота тренировок, нагрузка и пропуски." },
  { icon: ShieldCheck, title: "Ограничения", text: "Травмы, запрещённые движения, инвентарь." },
  { icon: MessageSquareText, title: "Заметки и дневник", text: "Комментарии тренера и фактические подходы." },
];

const FEATURES = [
  { icon: Wand2, title: "Сборка программы", text: "С нуля — по цели, опыту и доступному времени." },
  { icon: Route, title: "Уточняющие вопросы", text: "Если запроса не хватает, модель спросит, а не придумает." },
  { icon: FileText, title: "Разбор текста и файлов", text: "Чужой план превращается в готовую структуру." },
  { icon: Camera, title: "Разбор фото", text: "Тренировка со скриншота или фотографии дневника." },
  { icon: PencilLine, title: "Правки программы", text: "Точечные изменения без пересборки всего цикла." },
  { icon: NotebookPen, title: "Дневник тренера", text: "Записи превращаются в упражнения и подходы." },
];

const TUNING = [
  { icon: Brain, title: "Роль", text: "Тренер-методист, а не универсальный ассистент." },
  { icon: Target, title: "Методика", text: "Периодизация, объём и интенсивность по правилам TWB." },
  { icon: MessageSquareText, title: "Терминология", text: "Упражнения и группы мышц — как в приложении." },
  { icon: Layers, title: "Структура", text: "Ответ сразу ложится в схему редактора программ." },
];

const PRINCIPLES = [
  { title: "Спрашивает, если данных мало", text: "Лучше уточнить, чем собрать программу наугад." },
  { title: "Объясняет решения", text: "К каждому блоку — короткое обоснование." },
  { title: "Не заменяет тренера", text: "Финальное слово остаётся за человеком." },
  { title: "Держится контекста проекта", text: "Тренировочные задачи и данные приложения." },
];

const FAQ = [
  {
    q: "Это обычный чат-бот?",
    a: "Нет. TWB Mindset AI настроена на методику и формат TrainWithBrain: она не пишет свободный текст «обо всём», а собирает тренировочные решения — программу, правки, разбор дневника.",
  },
  {
    q: "Нужно ли что-то настраивать?",
    a: "Нет. Модель уже подключена к приложению: откройте «ИИ-анализ» в разделе программ и опишите задачу обычными словами.",
  },
  {
    q: "Может ли она ошибиться?",
    a: "Да, как любая модель. Поэтому результат всегда можно проверить и поправить перед сохранением, а решение остаётся за тренером и спортсменом.",
  },
  {
    q: "С какими данными она работает?",
    a: "С тренировочным контекстом: профиль, текущий план, история, заметки. Этого достаточно, чтобы ответ был по делу, а не общими словами.",
  },
];

/* Контакты чипа: по пять с каждой стороны. Индекс нужен для «бегущей»
   подсветки — задержка считается в CSS через --i. */
const PIN_INDEXES = [0, 1, 2, 3, 4];

function ChipStage({ phase }) {
  return (
    <div
      className="mind-stage"
      data-phase={phase}
      data-testid="mindset-chip-stage"
      role="img"
      aria-label="Логотип TWB внутри чипа: модель принимает, обрабатывает и отдаёт информацию"
    >
      <span className="mind-stage-grid" aria-hidden="true" />
      <span className="mind-stage-halo" aria-hidden="true" />
      <span className="mind-sweep" aria-hidden="true" />

      <span className="mind-corner tl" aria-hidden="true" />
      <span className="mind-corner tr" aria-hidden="true" />
      <span className="mind-corner bl" aria-hidden="true" />
      <span className="mind-corner br" aria-hidden="true" />

      <span className="mind-traces" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <span key={`in-${i}`} className={`mind-trace in t${i}`}>
            <i className="mind-packet p1" style={{ animationDelay: `${i * 0.26}s` }} />
            <i className="mind-packet p2" style={{ animationDelay: `${i * 0.26 + 0.95}s` }} />
          </span>
        ))}
        {[0, 1, 2].map((i) => (
          <span key={`out-${i}`} className={`mind-trace out t${i}`}>
            <i className="mind-packet p1" style={{ animationDelay: `${i * 0.22}s` }} />
            <i className="mind-packet p2" style={{ animationDelay: `${i * 0.22 + 0.8}s` }} />
          </span>
        ))}
        <span className="mind-trace v top v1" />
        <span className="mind-trace v top v2" />
        <span className="mind-trace v bottom v1" />
        <span className="mind-trace v bottom v2" />
      </span>

      <span className="mind-chip" aria-hidden="true">
        <span className="mind-pins top">
          {PIN_INDEXES.map((i) => (
            <i key={i} className="mind-pin" style={{ "--i": i }} />
          ))}
        </span>
        <span className="mind-pins bottom">
          {PIN_INDEXES.map((i) => (
            <i key={i} className="mind-pin" style={{ "--i": i }} />
          ))}
        </span>
        <span className="mind-pins left">
          {PIN_INDEXES.map((i) => (
            <i key={i} className="mind-pin" style={{ "--i": i }} />
          ))}
        </span>
        <span className="mind-pins right">
          {PIN_INDEXES.map((i) => (
            <i key={i} className="mind-pin" style={{ "--i": i }} />
          ))}
        </span>
        <span className="mind-chip-body">
          <span className="mind-chip-die">
            <span className="mind-chip-glow" />
            <img className="mind-chip-logo" src="/TWBlogo.png" alt="" />
            <span className="mind-chip-scan" />
          </span>
        </span>
      </span>

      <span className="mind-orbit o1" aria-hidden="true" />
      <span className="mind-orbit o2" aria-hidden="true" />
    </div>
  );
}

export default function MindsetAI() {
  const navigate = useNavigate();
  const [phase, setPhase] = useState("input");

  useBackButton(true, () => {
    if (window.history.length > 1) navigate(-1);
    else navigate("/");
  });

  useEffect(() => {
    const t = setInterval(() => {
      setPhase((p) => {
        const i = PHASES.findIndex((x) => x.id === p);
        return PHASES[(i + 1) % PHASES.length].id;
      });
    }, PHASE_MS);
    return () => clearInterval(t);
  }, []);

  const active = PHASES.find((p) => p.id === phase) || PHASES[0];

  return (
    <div className="mind-page" data-testid="mindset-page">
      <div className="mind-ambient" aria-hidden="true" />

      <header className="mind-header">
        <button
          className="mind-back"
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/"))}
          aria-label="Назад"
          data-testid="mindset-back"
        >
          <ArrowLeft size={22} />
        </button>
        <div className="mind-header-text">
          <h1 className="mind-header-title">TWB Mindset AI</h1>
          <span className="mind-header-sub">Модель проекта TrainWithBrain</span>
        </div>
        <span className="mind-version">v1.0</span>
      </header>

      {/* ---------- Hero: чип с логотипом ---------- */}
      <section className="mind-hero" data-testid="mindset-hero">
        <span className="mind-hero-badge">
          <Sparkles size={12} /> Собственная модель проекта
        </span>

        <ChipStage phase={phase} />

        <div className="mind-phase" aria-live="polite">
          <span className="mind-phase-dot" data-phase={phase} />
          <span key={phase} className="mind-phase-text">
            {active.label}
          </span>
        </div>
        <div className="mind-phase-bar" key={`bar-${phase}`}>
          <span />
        </div>

        <div className="mind-steps">
          {PHASES.map((p) => {
            const Icon = p.icon;
            return (
              <div
                key={p.id}
                className={`mind-step ${phase === p.id ? "active" : ""}`}
                data-testid={`mindset-step-${p.id}`}
              >
                <Icon size={14} />
                <span>{p.short}</span>
              </div>
            );
          })}
        </div>

        <h2 className="mind-hero-title">TWB Mindset AI</h2>
        <p className="mind-hero-sub">
          Модель, настроенная на методику TrainWithBrain. Читает тренировочный
          контекст, сверяет его с правилами проекта и возвращает результат,
          который приложение понимает без перевода.
        </p>
        <div className="mind-hero-tags">
          <span>Свой контекст</span>
          <span>Русский язык</span>
          <span>Готовый формат</span>
        </div>
      </section>

      {/* ---------- Что это ---------- */}
      <section className="mind-section">
        <span className="mind-eyebrow">Что это</span>
        <h3 className="mind-h3">Не чат-бот, а часть приложения</h3>
        <p className="mind-p">
          TWB Mindset AI — модель, которую мы настроили под задачи проекта.
          В отличие от универсального ассистента, она с первого запроса знает,
          что такое недельный микроцикл, как связаны объём и интенсивность
          и в каком виде приложение ждёт ответ.
        </p>
        <div className="mind-triple">
          <div className="mind-mini">
            <b>Один контекст</b>
            <span>Профиль, цель, история и текущий план — в одном запросе.</span>
          </div>
          <div className="mind-mini">
            <b>Язык проекта</b>
            <span>Упражнения и термины так, как их видит спортсмен.</span>
          </div>
          <div className="mind-mini">
            <b>Формат приложения</b>
            <span>Ответ сразу ложится в структуру программы или дневника.</span>
          </div>
        </div>
      </section>

      {/* ---------- Как работает ---------- */}
      <section className="mind-section">
        <span className="mind-eyebrow">Как это работает</span>
        <h3 className="mind-h3">Три шага одного цикла</h3>
        <div className="mind-flow">
          <div className="mind-flow-item">
            <span className="mind-flow-num">01</span>
            <div>
              <b>Принимает</b>
              <p>Запрос, профиль, последние тренировки, ограничения и текущий план попадают в один контекст.</p>
            </div>
          </div>
          <div className="mind-flow-item">
            <span className="mind-flow-num">02</span>
            <div>
              <b>Обрабатывает</b>
              <p>Сверяет задачу с методикой TWB: объём, интенсивность, восстановление, порядок упражнений.</p>
            </div>
          </div>
          <div className="mind-flow-item">
            <span className="mind-flow-num">03</span>
            <div>
              <b>Отдаёт</b>
              <p>Собирает результат в структуру приложения: дни, упражнения, подходы, веса и пояснения.</p>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- Что учитывает ---------- */}
      <section className="mind-section">
        <span className="mind-eyebrow">Контекст</span>
        <h3 className="mind-h3">Что она учитывает</h3>
        <div className="mind-grid">
          {CONSIDERS.map(({ icon: Icon, title, text }) => (
            <div className="mind-card" key={title}>
              <span className="mind-card-ic"><Icon size={17} /></span>
              <b>{title}</b>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ---------- Где работает ---------- */}
      <section className="mind-section">
        <span className="mind-eyebrow">Применение</span>
        <h3 className="mind-h3">Где она уже работает</h3>
        <div className="mind-list">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <div className="mind-row" key={title}>
              <span className="mind-row-ic"><Icon size={17} /></span>
              <div className="mind-row-body">
                <b>{title}</b>
                <span>{text}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ---------- Настройка под проект ---------- */}
      <section className="mind-section">
        <span className="mind-eyebrow">Настройка</span>
        <h3 className="mind-h3">«Предобучена» под проект</h3>
        <p className="mind-p">
          Роль, методика, словарь и структура ответа заданы на уровне ядра
          модели — их не нужно повторять в каждом запросе.
        </p>
        <div className="mind-grid">
          {TUNING.map(({ icon: Icon, title, text }) => (
            <div className="mind-card" key={title}>
              <span className="mind-card-ic"><Icon size={17} /></span>
              <b>{title}</b>
              <p>{text}</p>
            </div>
          ))}
        </div>
        <p className="mind-note">
          Поэтому ответы модели одинаково устроены и в генерации программы,
          и в разборе дневника: меняется задача, а не логика.
        </p>
      </section>

      {/* ---------- Пример ---------- */}
      <section className="mind-section">
        <span className="mind-eyebrow">Пример</span>
        <h3 className="mind-h3">Как выглядит ответ</h3>
        <div className="mind-example">
          <div className="mind-bubble user">
            Нужна программа на 3 дня: присед, жим, тяга. Зал, 60 минут,
            средний уровень.
          </div>
          <div className="mind-bubble ai">
            <span className="mind-bubble-tag">
              <Sparkles size={12} /> TWB Mindset AI
            </span>
            Собрал 8-недельный цикл: день 1 — присед и жим, день 2 — тяга
            и вспомогательные, день 3 — объём и техника. Веса — от ваших
            текущих максимумов, объём растёт каждую неделю.
          </div>
        </div>
      </section>

      {/* ---------- Принципы ---------- */}
      <section className="mind-section">
        <span className="mind-eyebrow">Принципы</span>
        <h3 className="mind-h3">Как она принимает решения</h3>
        <div className="mind-principles">
          {PRINCIPLES.map((p) => (
            <div className="mind-principle" key={p.title}>
              <span className="mind-check"><Check size={13} /></span>
              <div>
                <b>{p.title}</b>
                <span>{p.text}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ---------- FAQ ---------- */}
      <section className="mind-section">
        <span className="mind-eyebrow">Вопросы</span>
        <h3 className="mind-h3">Коротко о главном</h3>
        <div className="mind-faq">
          {FAQ.map((item) => (
            <details className="mind-faq-item" key={item.q}>
              <summary>
                <span>{item.q}</span>
                <ChevronDown size={18} className="mind-faq-chev" />
              </summary>
              <p>{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      <button
        className="mind-cta"
        onClick={() => navigate("/programs/ai")}
        data-testid="mindset-open-ai"
      >
        <span>Открыть ИИ-анализ</span>
        <ArrowRight size={18} />
      </button>

      <button
        className="mind-cta mind-cta-oracle"
        onClick={() => navigate("/ai/oracle")}
        data-testid="mindset-open-oracle"
      >
        <span>ИИ-Оракул — спроси про свои тренировки</span>
        <Sparkles size={18} />
      </button>

      <footer className="mind-footer">
        <span>TWB Mindset AI · v1.0</span>
        <span>Внутренняя модель TrainWithBrain. Работает внутри приложения.</span>
      </footer>
    </div>
  );
}
