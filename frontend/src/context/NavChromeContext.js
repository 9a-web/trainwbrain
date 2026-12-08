/**
 * NavChromeContext — единственный источник правды о том, где и как должна
 * вести себя нижняя навигация (TabBar).
 *
 * Зачем это нужно
 * ---------------
 * Панель навигации была `position: fixed` с z-index 9000 и висела поверх
 * всего: модальных окон (их z-index 50–1200), композера чата ИИ-Оракула,
 * нижних липких футеров, индикатора фоновых задач. Плюс каждый экран держал
 * собственную «магическую» цифру запаса снизу (96px, 60px, 48px…), которая
 * не совпадала с реальной высотой панели на разных устройствах — отсюда и
 * «перекрывает элементы», и мёртвое пустое место на других экранах.
 *
 * Контекст собирает четыре независимых потока состояния и сводит их в два
 * результата: (1) должна ли панель быть видна сейчас, (2) какой именно
 * отступ снизу нужен контенту. Наружу отдаются CSS-переменные на <html>,
 * поэтому любой экран адаптируется без JS:
 *
 *   --twb-nav-h        измеренная высота самой панели (px)
 *   --twb-nav-gap      отступ от низа экрана до панели БЕЗ safe-area (px)
 *   --twb-nav-space    ПОЛНЫЙ запас для контента, ВКЛЮЧАЯ safe-area (px).
 *                      Это то, что должны использовать страницы вместо своих
 *                      магических 96px/60px/48px — одна переменная, без
 *                      сложения с чем-либо:
 *                          padding-bottom: var(--twb-nav-space,
 *                                             calc(86px + env(safe-area-inset-bottom, 0px)));
 *                      Значение измеряется по фактическому положению панели,
 *                      поэтому safe-area в нём уже учтена (панель стоит на
 *                      `inset + safe-area`, и `gap` в TabBar считается как
 *                      `innerHeight - rect.bottom`). НЕ прибавляйте к нему
 *                      --twb-nav-safe: получите двойной отступ ~34px на iOS.
 *   --twb-nav-safe     сырой измеренный safe-area-inner (px). Нужен только
 *                      самой панели для её собственного `bottom` — экранам
 *                      его складывать не с чем.
 *   --twb-nav-bottom   полная нижняя координата панели (px, с safe-area)
 *   --twb-viewport-h   реальная видимая высота (visualViewport, px)
 *   --twb-keyboard-h   высота экранной клавиатуры (px)
 *
 * Потоки:
 *  • режим маршрута (`routeMode`) — экран сам говорит, нужна ли ему панель:
 *    `auto` (по умолчанию), `always`, `hidden`;
 *  • оверлеи (`registerOverlay`) — модалки/шиты объявляют себя, а для
 *    легаси-модалок есть авто-детект по DOM (MutationObserver);
 *  • клавиатура (`visualViewport`) — пока она открыта, панель не нужна:
 *    она отбирает место у композера;
 *  • прокрутка — панель прячется при скролле вниз и возвращается при скролле
 *    вверх, у краёв страницы и при смене маршрута.
 */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export const NAV_MODES = {
  /* обычное поведение: видна, но уезжает при прокрутке вниз */
  AUTO: "auto",
  /* всегда на месте, прокрутка не прячет (главный экран, разделы-витрины) */
  ALWAYS: "always",
  /* на экране нет панели: контенту не нужен нижний запас */
  HIDDEN: "hidden",
};

/**
 * Селекторы легаси-оверлеев. Перечислены явно, потому что не все модалки
 * помечены role="dialog"/aria-modal — исторический код рисует их обычными
 * div'ами с fixed-оверлеем. Список держим коротким и по классам-«обёрткам»,
 * чтобы не ловить вложенные элементы.
 */
const OVERLAY_SELECTOR = [
  '[role="dialog"][aria-modal="true"]',
  ".twb-portal > *",
  ".modal-overlay",
  ".ap-overlay",
  ".ep-overlay",
  ".ec-overlay",
  ".cal-modal-overlay",
  ".pb-overlay",
  ".cfg-overlay",
  ".cd-modal",
  ".diary-modal-backdrop",
  ".app-modal",
  ".ochat-sheet-wrap",
  ".confirm-overlay",
  ".edit-overlay",
  ".orc-picker",
  /* Контейнеры, которые встречаются и без своей «-overlay» обёртки (история
     упражнения перерисовывается в нескольких состояниях, редактор плана
     тренера открывает .cfg-modal в варианте .ed-modal). Страховка должна
     ловить разметку, до которой явная регистрация не дошла. */
  ".history-modal",
  ".session-info-modal",
  ".ed-modal",
].join(",");

/** Порог, после которого считаем, что открыта экранная клавиатура. */
const KEYBOARD_MIN = 120;
/** Минимальный сдвиг прокрутки, который трактуем как намерение пользователя. */
const SCROLL_DELTA = 6;
/** У самого верха страницы панель всегда на месте. */
const SCROLL_TOP_ZONE = 64;

const NavChromeContext = createContext(null);

const readSafeArea = () => {
  if (typeof window === "undefined") return 0;
  /* env() читается только из CSS — заводим одноразовый пробник. */
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;bottom:0;height:env(safe-area-inset-bottom,0px);width:0;visibility:hidden;pointer-events:none";
  document.body.appendChild(probe);
  const value = probe.getBoundingClientRect().height || 0;
  probe.remove();
  return value;
};

const readViewportHeight = () => {
  if (typeof window === "undefined") return 0;
  const vv = window.visualViewport;
  return Math.round(vv ? vv.height : window.innerHeight);
};

const sameMetrics = (a, b) =>
  !!a && !!b && Math.abs(a.h - b.h) < 0.5 && Math.abs(a.gap - b.gap) < 0.5;

export function NavChromeProvider({ children }) {
  /* ---- геометрия панели (её сообщает сам TabBar) ---- */
  const [metrics, setMetrics] = useState({ h: 0, gap: 0 });
  /* ---- режимы, запрошенные экранами ----
     Это СТЕК, а не одно значение: экраны вкладываются друг в друга
     (HomeScreen → DiaryHome → DiaryChat, AiOracle → OracleChat), и если
     каждый просто перезаписывает режим, при размонтировании внутреннего
     внешний остаётся в чужом состоянии. Побеждает самый строгий режим:
     HIDDEN > AUTO > ALWAYS — панель не должна появиться там, где её скрыл
     внутренний экран, и наоборот. */
  const [modeStack, setModeStack] = useState([]);
  /* ---- открытые оверлеи: и явные, и найденные в DOM ---- */
  const [overlayIds, setOverlayIds] = useState(() => new Set());
  const [domOverlay, setDomOverlay] = useState(false);
  /* ---- клавиатура ---- */
  const [keyboard, setKeyboard] = useState(0);
  const [viewportH, setViewportH] = useState(readViewportHeight);
  /* ---- прокрутка ---- */
  const [scrollHidden, setScrollHidden] = useState(false);
  /* ---- панель смонтирована на странице? ---- */
  const [mounted, setMounted] = useState(false);

  const safeArea = useMemo(readSafeArea, []);

  /* Самый строгий запрос побеждает. Пустой стек = обычное поведение. */
  const routeMode = useMemo(() => {
    let strictest = NAV_MODES.AUTO;
    for (let i = 0; i < modeStack.length; i += 1) {
      const m = modeStack[i].mode;
      if (m === NAV_MODES.HIDDEN) return NAV_MODES.HIDDEN;
      if (m === NAV_MODES.ALWAYS) strictest = NAV_MODES.ALWAYS;
    }
    return strictest;
  }, [modeStack]);

  /* ================= оверлеи: явная регистрация ================= */
  const registerOverlay = useCallback((active, id) => {
    setOverlayIds((prev) => {
      const key = String(id);
      const has = prev.has(key);
      if (active === has) return prev;
      const next = new Set(prev);
      if (active) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  /* ============ оверлеи: авто-детект легаси-модалок ============ */
  useEffect(() => {
    if (typeof window === "undefined" || !document.body) return undefined;

    let frame = 0;
    const measure = () => {
      frame = 0;
      const found = !!document.querySelector(OVERLAY_SELECTOR);
      setDomOverlay((prev) => (prev === found ? prev : found));
    };
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(measure);
    };

    measure();

    const mo = new MutationObserver((records) => {
      for (let i = 0; i < records.length; i += 1) {
        const r = records[i];
        /* Атрибутные правки важны: модалка может уже висеть в DOM, а
           открываться классом/атрибутом (vaul, radix открывают так). */
        if (r.type === "attributes" || r.addedNodes.length || r.removedNodes.length) {
          schedule();
          return;
        }
      }
    });
    mo.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style", "role", "aria-modal", "data-state", "hidden"],
    });
    return () => {
      mo.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  /* ===================== клавиатура ===================== */
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const vv = window.visualViewport;

    const apply = () => {
      const visible = readViewportHeight();
      setViewportH(visible);
      const gap = Math.max(0, Math.round(window.innerHeight - visible));
      setKeyboard(gap > KEYBOARD_MIN ? gap : 0);
    };

    apply();
    if (vv) {
      vv.addEventListener("resize", apply);
      vv.addEventListener("scroll", apply);
    }
    window.addEventListener("resize", apply);
    window.addEventListener("orientationchange", apply);
    return () => {
      if (vv) {
        vv.removeEventListener("resize", apply);
        vv.removeEventListener("scroll", apply);
      }
      window.removeEventListener("resize", apply);
      window.removeEventListener("orientationchange", apply);
    };
  }, []);

  /* ===================== прокрутка ===================== */
  const lastYRef = useRef(0);
  const modeRef = useRef(routeMode);
  useEffect(() => {
    modeRef.current = routeMode;
  }, [routeMode]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    lastYRef.current = window.scrollY || 0;
    let frame = 0;

    const evaluate = () => {
      frame = 0;
      const y = window.scrollY || 0;
      /* В режиме ALWAYS и HIDDEN прокрутка ничего не решает — не тратим
         кадры и не дёргаем состояние. Но базовую отметку всё равно
         обновляем: иначе при возврате в AUTO первое же событие дало бы
         накопленную «дельту» с прошлого режима и панель прыгнула бы
         не туда. */
      if (modeRef.current !== NAV_MODES.AUTO) {
        lastYRef.current = y;
        setScrollHidden((prev) => (prev ? false : prev));
        return;
      }
      const delta = y - lastYRef.current;
      if (Math.abs(delta) < SCROLL_DELTA) return;
      lastYRef.current = y;

      const doc = document.documentElement;
      const atBottom = y + window.innerHeight >= (doc.scrollHeight || 0) - 48;
      if (y <= SCROLL_TOP_ZONE || atBottom) {
        setScrollHidden((prev) => (prev ? false : prev));
        return;
      }
      setScrollHidden((prev) => {
        const next = delta > 0;
        return prev === next ? prev : next;
      });
    };

    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(evaluate);
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  /* ================== TabBar сообщает геометрию ================== */
  const reportMetrics = useCallback((next) => {
    setMetrics((prev) => (sameMetrics(prev, next) ? prev : next));
  }, []);

  /* ================ смена маршрута — сброс состояния ================ */
  const lastRouteRef = useRef(null);
  const resetForRoute = useCallback((key) => {
    if (key === lastRouteRef.current) return;
    lastRouteRef.current = key;
    lastYRef.current = typeof window === "undefined" ? 0 : window.scrollY || 0;
    setScrollHidden((prev) => (prev ? false : prev));
  }, []);

  /* Экран объявляет свой режим и получает функцию отзыва. Отзыв снимает
     ИМЕННО свою запись (по токену), а не «сбрасывает всё в AUTO»: иначе
     размонтирование вложенного экрана затирало бы режим внешнего. */
  const pushRouteMode = useCallback((mode) => {
    const token = { mode };
    setModeStack((prev) => [...prev, token]);
    return () => {
      setModeStack((prev) => {
        const idx = prev.indexOf(token);
        if (idx === -1) return prev;
        const next = prev.slice();
        next.splice(idx, 1);
        return next;
      });
    };
  }, []);

  /* Совместимость: императивная установка режима поверх стека. */
  const setRouteModeRef = useRef(null);
  const setRouteMode = useCallback((mode) => {
    /* Снимаем предыдущую императивную установку, если она была. */
    if (setRouteModeRef.current) {
      setRouteModeRef.current();
      setRouteModeRef.current = null;
    }
    if (!mode || mode === NAV_MODES.AUTO) return;
    setRouteModeRef.current = pushRouteMode(mode);
  }, [pushRouteMode]);

  /* ==================== производные значения ==================== */
  const overlayOpen = domOverlay || overlayIds.size > 0;
  const keyboardOpen = keyboard > 0;

  const hiddenReasons = useMemo(() => {
    const list = [];
    if (routeMode === NAV_MODES.HIDDEN) list.push("route");
    if (overlayOpen) list.push("overlay");
    if (keyboardOpen) list.push("keyboard");
    if (routeMode === NAV_MODES.AUTO && scrollHidden) list.push("scroll");
    return list;
  }, [routeMode, overlayOpen, keyboardOpen, scrollHidden]);

  const hidden = hiddenReasons.length > 0;

  /* Запас для контента: в «скрытом» режиме экран занимает всё сам. Открытая
     модалка и клавиатура двигать контент НЕ должны — иначе страница под
     оверлеем дёргалась бы на каждый тап.
     `metrics.gap` — это расстояние от низа панели до низа окна, а панель
     стоит на `inset + safe-area`. Поэтому safe-area входит в space АВТОМАТИЧЕСКИ,
     и страницам не нужно (и нельзя) прибавлять --twb-nav-safe: это дало бы
     двойной отступ на iPhone. */
  const space = routeMode === NAV_MODES.HIDDEN || !mounted
    ? 0
    : Math.round(metrics.h + metrics.gap + 10);

  /* ==================== публикация CSS-переменных ==================== */
  useLayoutEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const s = root.style;
    if (mounted) {
      s.setProperty("--twb-nav-h", `${Math.round(metrics.h)}px`);
      s.setProperty("--twb-nav-gap", `${Math.round(metrics.gap)}px`);
      s.setProperty("--twb-nav-bottom", `${Math.round(metrics.h + metrics.gap + safeArea)}px`);
      s.setProperty("--twb-nav-space", `${space}px`);
    } else {
      /* Панели на этом маршруте нет: запас обнуляем ЯВНО, а не через
         removeProperty. Иначе экран откатился бы на фолбэк в собственном
         правиле (var(--twb-nav-space, 96px)) и оставил бы под собой мёртвую
         полосу в 96 px — ровно та проблема, из-за которой иммерсивные экраны
         выглядели обрезанными снизу. */
      s.setProperty("--twb-nav-h", "0px");
      s.setProperty("--twb-nav-gap", "0px");
      s.setProperty("--twb-nav-bottom", "0px");
      s.setProperty("--twb-nav-space", "0px");
    }
    s.setProperty("--twb-nav-safe", `${Math.round(safeArea)}px`);
    s.setProperty("--twb-viewport-h", `${viewportH}px`);
    s.setProperty("--twb-keyboard-h", `${keyboard}px`);

    root.dataset.navHidden = hidden ? "on" : "off";
    root.dataset.navMode = routeMode;
    if (hiddenReasons.length) root.dataset.navWhy = hiddenReasons.join(",");
    else delete root.dataset.navWhy;

    return undefined;
  }, [
    mounted,
    metrics.h,
    metrics.gap,
    space,
    safeArea,
    viewportH,
    keyboard,
    hidden,
    routeMode,
    hiddenReasons,
  ]);

  const value = useMemo(
    () => ({
      /* видимость */
      hidden,
      hiddenReasons,
      overlayOpen,
      keyboardOpen,
      keyboardHeight: keyboard,
      scrollHidden,
      routeMode,
      /* геометрия */
      navHeight: Math.round(metrics.h),
      navGap: Math.round(metrics.gap),
      space,
      safeArea,
      viewportHeight: viewportH,
      /* управление */
      setRouteMode,
      pushRouteMode,
      registerOverlay,
      reportMetrics,
      setMounted,
      resetForRoute,
    }),
    [
      hidden,
      hiddenReasons,
      overlayOpen,
      keyboardOpen,
      keyboard,
      scrollHidden,
      routeMode,
      metrics.h,
      metrics.gap,
      space,
      safeArea,
      viewportH,
      setRouteMode,
      pushRouteMode,
      registerOverlay,
      reportMetrics,
      resetForRoute,
    ],
  );

  return <NavChromeContext.Provider value={value}>{children}</NavChromeContext.Provider>;
}

/* Состояние «панели нет» — для компонентов, отрендеренных вне провайдера
   (изолированные тесты, публичные страницы). Объявлено до первого
   использования: ссылка на FALLBACK внутри useNavChrome исполняется уже
   после инициализации модуля, но порядок объявлений всё равно держим
   читаемым. */
const FALLBACK = {
  hidden: false,
  hiddenReasons: [],
  overlayOpen: false,
  keyboardOpen: false,
  keyboardHeight: 0,
  scrollHidden: false,
  routeMode: NAV_MODES.AUTO,
  navHeight: 0,
  navGap: 0,
  space: 0,
  safeArea: 0,
  viewportHeight: 0,
  setRouteMode: () => {},
  pushRouteMode: () => () => {},
  registerOverlay: () => {},
  reportMetrics: () => {},
  setMounted: () => {},
  resetForRoute: () => {},
};

/** Полный доступ к состоянию навигации. Вне провайдера — безопасный «нет панели». */
export function useNavChrome() {
  const ctx = useContext(NavChromeContext);
  return ctx || FALLBACK;
}

/**
 * Экран объявляет предпочтительный режим панели на время своего монтирования.
 *
 *   useNavRouteMode(NAV_MODES.HIDDEN)  — позади модалки/иммерсивный экран
 *   useNavRouteMode(NAV_MODES.ALWAYS)  — панель не прячется при прокрутке
 */
export function useNavRouteMode(mode) {
  const { pushRouteMode } = useNavChrome();
  useEffect(() => {
    /* AUTO — это и есть поведение по умолчанию: держать в стеке «ничего не
       просящую» запись незачем. */
    if (!mode || mode === NAV_MODES.AUTO) return undefined;
    return pushRouteMode(mode);
  }, [mode, pushRouteMode]);
}

/**
 * Модалка/шит объявляет себя открытым — панель на это время уезжает.
 * Возвращает функции, которые удобно отдавать в useEffect.
 *
 *   useNavOverlay(open);            // простой случай
 *   useNavOverlay(open, "my-id");   // когда открыто несколько оверлеев
 */
export function useNavOverlay(active, id) {
  const { registerOverlay } = useNavChrome();
  const key = useRef(id || `ov-${Math.random().toString(36).slice(2)}`);

  useEffect(() => {
    registerOverlay(!!active, key.current);
    return () => registerOverlay(false, key.current);
  }, [active, registerOverlay]);
}

export default NavChromeContext;
