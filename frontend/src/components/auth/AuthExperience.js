/**
 * AuthExperience — «сцена» экранов входа, регистрации и приглашения.
 *
 * Фон — один слой: непрозрачный WebGL-«Velaris» (три слоя simplex-шума,
 * смешивание четырёх цветов, виньетка, зерно). Палитра — оранжево-жёлтая:
 * #ff8a24 / #ffda24 / #ff5e00 / #7a1a00 на чёрном. Без WebGL фон остаётся просто чёрным.
 *
 * Интро: сначала чистая типографика на чёрном, затем под ней проявляется
 * шейдер, потом выезжает карточка. Пропускается тапом по фону, уважает
 * prefers-reduced-motion, отключается в скриншот-браузерах.
 *
 * Десктоп — сплит: слева огромная типографика, справа карточка.
 * Мобильный — компактный герой + карточка.
 */
import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Brain, Dumbbell, Flame, Heart, Loader2, Sparkles, Users, Zap } from "@/lib/tabler-icons";
import VelarisField from "@/components/auth/VelarisField";
import WordFlip from "@/components/auth/WordFlip";
import MuscleFigure from "@/components/MuscleFigure";
import { AuthTransitionProvider, AuthTransitionLayer } from "@/components/auth/AuthTransition";
import "@/components/auth/AuthExperience.css";
import "@/components/auth/auth-ui.css";

export const useMediaQuery = (query) => {
  const get = () => {
    try {
      return typeof window !== "undefined" && window.matchMedia
        ? window.matchMedia(query).matches
        : false;
    } catch (e) {
      return false;
    }
  };
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    if (mql.addEventListener) mql.addEventListener("change", onChange);
    else mql.addListener(onChange);
    return () => {
      if (mql.removeEventListener) mql.removeEventListener("change", onChange);
      else mql.removeListener(onChange);
    };
  }, [query]);
  return matches;
};

/** Есть ли смысл запускать WebGL на этом устройстве. */
export const useWebglAllowed = () => {
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  return useMemo(() => {
    if (typeof window === "undefined") return false;
    if (reduced) return false;
    if (navigator.webdriver) return false; // headless/скриншоты
    try {
      if (window.localStorage.getItem("twb_disable_shaders") === "1") return false;
    } catch (e) {
      /* no-op */
    }
    const canvas = document.createElement("canvas");
    return !!(
      canvas.getContext("webgl2") ||
      canvas.getContext("webgl") ||
      canvas.getContext("experimental-webgl")
    );
  }, [reduced]);
};

/**
 * Интро-последовательность шторки:
 *  0 — шторка держит кадр (логотип + полоса загрузки),
 *  1 — шторка уезжает, под ней проявляется шейдер и выезжает карточка,
 *  2 — сцена полностью в рабочем состоянии.
 * Тап по фону переводит сразу в 2 (источник — onSkip ниже).
 */
const INTRO_HOLD_MS = 1250;
const INTRO_REVEAL_MS = 520;

const useIntroStage = () => {
  const [stage, setStage] = useState(0);
  const [skipped, setSkipped] = useState(false);
  useEffect(() => {
    let reduced = false;
    try {
      reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (e) {
      /* no-op */
    }
    if (reduced) {
      setStage(2);
      return undefined;
    }
    // В headless-браузере (скриншоты, CI) не тянем время: сцена сразу видна.
    if (navigator.webdriver) {
      setStage(2);
      return undefined;
    }
    if (skipped) {
      const s1 = window.setTimeout(() => setStage(1), 40);
      const s2 = window.setTimeout(() => setStage(2), 40 + INTRO_REVEAL_MS);
      return () => {
        clearTimeout(s1);
        clearTimeout(s2);
      };
    }
    const t1 = window.setTimeout(() => setStage(1), INTRO_HOLD_MS);
    const t2 = window.setTimeout(() => setStage(2), INTRO_HOLD_MS + INTRO_REVEAL_MS);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [skipped]);
  return [stage, () => setSkipped(true)];
};

/* ---------- Декоративная панель объёма (только десктоп) ------------------ */

/** Горизонтальная лента упражнений — вторая «жизнь» под графиком. */
const EX_TICKER = ["ПРИСЕД", "ЖИМ", "ТЯГА", "ВЫПАДЫ", "ТЯГА В НАКЛОНЕ", "ЖИМ СТОЯ", "ПЛАНКА"];

const ExTicker = () => (
  <div className="xa-ticker" aria-hidden="true">
    <div className="xa-ticker-row">
      {[...EX_TICKER, ...EX_TICKER].map((w, i) => (
        <span key={i}>
          {w} <i>·</i>
        </span>
      ))}
    </div>
  </div>
);



/** Строка «метаданных»: одинаково работает на мобильном и десктопе. */
const MetaRow = ({ variant }) => {
  const items =
    variant === "invite"
      ? [
          { icon: <Users size={11} />, text: "С ТРЕНЕРОМ ИЛИ СОЛО" },
          { icon: <Zap size={11} />, text: "ПО ПРИГЛАШЕНИЮ" },
        ]
      : [
          { icon: <Flame size={11} />, text: "СЕРИЯ 12 ДНЕЙ" },
          { icon: <Brain size={11} />, text: "ИИ-ПРОГРЕССИЯ" },
        ];
  return (
    <div className="xa-meta">
      {items.map((it, i) => (
        <span key={i} style={{ animationDelay: `${0.5 + i * 0.12}s` }}>
          {it.icon}
          {it.text}
        </span>
      ))}
    </div>
  );
};

/** Декоративная панель с анатомической моделью и анимированной статистикой. */
const MusclePanel = () => {
  return (
    <div className="xa-muscle" data-testid="auth-muscle-panel">
      <div className="xa-muscle-inner">
        <div className="xa-muscle-viz">
          <MuscleFigure />
        </div>
        <div className="xa-muscle-stats">
          <div className="xa-muscle-stat">
            <Dumbbell size={14} />
            <span>84% МЫШЦ</span>
          </div>
          <div className="xa-muscle-stat">
            <Heart size={14} />
            <span>72 BPM</span>
          </div>
          <div className="xa-muscle-stat">
            <Zap size={14} />
            <span>+18% СИЛА</span>
          </div>
        </div>
      </div>
      <div className="xa-muscle-energy" aria-hidden="true">
        {Array.from({ length: 5 }).map((_, i) => (
          <span key={i} style={{ animationDelay: `${i * 0.18}s` }} />
        ))}
      </div>
    </div>
  );
};

export default function AuthExperience({ variant = "login", children }) {
  const webgl = useWebglAllowed();
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [stage, skipIntro] = useIntroStage();
  const rootRef = useRef(null);

  const isInvite = variant === "invite";
  const isRegister = variant === "register";

  // Витрина никогда не повторяет форму: она говорит о продукте, а не о действии.
  const words = useMemo(
    () =>
      isInvite
        ? ["ТРЕНЕРА", "КОМАНДЫ", "КЛУБА"]
        : isRegister
        ? ["НА ДАННЫХ", "НА СЕРИИ", "НА СИЛЕ"]
        : ["ТЯЖЕЛЕЕ", "ТОЧНЕЕ", "БЫСТРЕЕ"],
    [isInvite, isRegister]
  );

  const headline = isInvite
    ? ["ДОСТУП", "ПО ПРИГЛАШЕНИЮ."]
    : isRegister
    ? ["КАЖДАЯ", "ТРЕНИРОВКА", "СЧИТАЕТСЯ."]
    : ["ПРОГРЕСС", "ВИДЕН", "В ЦИФРАХ."];

  // Тап по фону пропускает интро (кнопки выше по z-index и не мешают).
  const onSkip = (e) => {
    if (e.target && e.target.closest && e.target.closest("input, button, a, form, label")) return;
    if (stage < 2) skipIntro();
  };

  // Параллакс: «призрачная» надпись и витрина едва заметно следуют за курсором.
  // Пишем CSS-переменные прямо в узел — без setState и ре-рендеров.
  useEffect(() => {
    const el = rootRef.current;
    if (!el || !isDesktop) return undefined;
    let reduced = false;
    try {
      reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (e) {
      /* no-op */
    }
    if (reduced) return undefined;
    const onMove = (e) => {
      const nx = e.clientX / window.innerWidth - 0.5;
      const ny = e.clientY / window.innerHeight - 0.5;
      el.style.setProperty("--mx", nx.toFixed(3));
      el.style.setProperty("--my", ny.toFixed(3));
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, [isDesktop]);

  return (
    <AuthTransitionProvider>
      <div
        ref={rootRef}
        className={`xa-scene stage-${stage}${stage >= 1 ? " is-revealed" : ""}${stage >= 2 ? " is-ready" : ""}${isDesktop ? " is-desktop" : " is-mobile"}`}
        data-testid="auth-scene"
        data-variant={variant}
        onPointerDown={onSkip}
      >
        {/* ---------- Фон ---------- */}
        <div className="xa-bg" aria-hidden="true">
          {webgl ? (
            <VelarisField
              colors={["#ff8a24", "#ffda24", "#ff5e00", "#7a1a00"]}
              bg="#000000"
              speed={2}
              grain={0.3}
              opacity={1}
            />
          ) : null}
        </div>

        {/* ---------- Сцена ---------- */}
        <div className="xa-split">
          <aside className="xa-showcase" aria-hidden={!isDesktop}>
            {isDesktop ? (
              <AuthTransitionLayer className="xa-showcase-in">
                <div className="xa-copy">

                  <h1 className="xa-huge">
                    {headline.map((line, li) => (
                      <span key={li} className={`xa-huge-line l${li}`}>
                        {li === headline.length - 1 && !isInvite ? (
                          <WordFlip words={words} />
                        ) : (
                          line
                        )}
                      </span>
                    ))}
                  </h1>

                  <p className="xa-lede">
                    {isInvite
                      ? "Тренер даёт код — вы получаете план, цифры и обратную связь в реальном времени."
                      : "Объём, серия, восстановление и прогресс — в одном командном центре. ИИ подстраивает план, чтобы каждая неделя была тяжелее безопасно."}
                  </p>

                  <MetaRow variant={variant} />
                </div>

                <div className="xa-muscle-panels">
                  <MusclePanel />
                </div>
                <ExTicker />

                <div className="xa-foot">
                  <span>СИЛА</span>
                  <i />
                  <span>КАРДИО</span>
                  <i />
                  <span>АНАЛИТИКА</span>
                  <i />
                  <span>ТРЕНЕР ОНЛАЙН</span>
                  <i />
                  <span>ИИ-ПЛАН</span>
                </div>
              </AuthTransitionLayer>
            ) : null}
          </aside>

          <main className="xa-main" data-testid="auth-main">
            <AuthTransitionLayer className="xa-cardwrap">
              <div
                className={`xa-card${isRegister ? " is-wide" : ""}${isInvite ? " is-invite" : ""}`}
                data-testid="auth-card"
              >
                <div className="xa-card-glow" aria-hidden="true" />

                <div className="xa-mobile-hero">
                  <div className="xa-mobile-top">
                    <img src="/TWBlogo.png" alt="TrainWithBrain" />
                  </div>
                  <h2 className="xa-mobile-title">
                    {isInvite ? "ПРИГЛАШЕНИЕ" : isRegister ? "НОВЫЙ АККАУНТ" : "С ВОЗВРАЩЕНИЕМ"}
                  </h2>
                  <MetaRow variant={variant} />
                </div>

                <div className="xa-card-body">{children}</div>
              </div>

              <p className="xa-legal">
                Продолжая, вы принимаете условия использования и политику конфиденциальности TrainWithBrain.
              </p>
            </AuthTransitionLayer>
          </main>
        </div>

        {/* Интро-шторка: держит кадр, пока поднимаются шейдеры, затем уходит. */}
        <div className={`xa-intro${stage >= 2 ? " is-done" : ""}`} aria-hidden="true">
          <div className="xa-intro-in">
            <img src="/TWBlogo.png" alt="" className="xa-intro-logo" />
            <div className="xa-intro-words">
              <span>TRAIN</span>
              <span>WITH</span>
              <span>BRAIN</span>
            </div>
            <div className="xa-intro-bar">
              <i />
            </div>
            <span className="xa-intro-note">ЗАГРУЗКА СИСТЕМЫ</span>
          </div>
        </div>
      </div>
    </AuthTransitionProvider>
  );
}