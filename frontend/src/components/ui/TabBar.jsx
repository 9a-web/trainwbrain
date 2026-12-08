/**
 * TabBar — нижняя навигация TrainWithBrain.
 *
 * Сделана в языке приложения, а не «стеклом» из чужой дизайн-системы:
 *  • поверхность — та же, что у плавающих карточек и уведомлений:
 *    тёмная плашка rgba(22,22,24,.94), волосяная рамка, мягкая тень;
 *  • акцент — брендовый оранжевый #FF8A24 / #FF6B00 с градиентом как у
 *    главных кнопок (linear-gradient(-20deg,#FF8A24,#FFD24A));
 *  • активный пункт — тёплая капсула с подсветкой иконки и подписи;
 *  • центральная кнопка «Тренировка» — приподнятый круг с градиентом,
 *    как primary-кнопка приложения.
 *
 * Динамика
 * --------
 * Поведением управляет NavChromeContext — он же сообщает экранам, сколько
 * места снизу им нужно оставить (CSS-переменная --twb-nav-space).
 *
 *  • уезжает вниз, когда открыт любой оверлей (модалка/шит/выбор агента);
 *  • уезжает, пока открыта экранная клавиатура;
 *  • прячется при скролле вниз (режим AUTO; экран может попросить ALWAYS);
 *  • полностью не рендерится на иммерсивных маршрутах (чат, редакторы);
 *  • на десктопе прижимается к колонке контента.
 *
 * Три состояния панели (эта задача)
 * ---------------------------------
 *   1. РАЗВЁРНУТО — обычные пять вкладок.
 *   2. СВЁРНУТО — панель СЖИМАЕТСЯ до круглой жёлтой кнопки с гирей, а не
 *      просто уезжает за экран: ширина, высота и радиус анимируются, вкладки
 *      гаснут, остаётся центральная кнопка. Так экономится место под контент,
 *      но действие всегда под большим пальцем.
 *   3. РЕЖИМЫ — тап по гире в развёрнутом состоянии выпускает над панелью
 *      две жёлтые кнопки: силовая и кардио. Пока это ТОЛЬКО визуальные
 *      кнопки, переключение режима не реализовано.
 *
 * Свёрнутое состояние НЕ равно `hidden`: `hidden` — это когда панель обязана
 * уйти (оверлей, клавиатура, прокрутка), и оттуда она возвращается сама.
 * `compact` — осознанный выбор пользователя, он живёт до тапа по кнопке.
 *
 * Анимация целиком на композиторе там, где это возможно: ширина/высота
 * морфятся CSS-переходами (иначе не получится настоящее сжатие), вкладки
 * гаснут через opacity/transform, кнопки режимов выезжают transform-ом.
 */
import * as React from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { haptic } from "@/lib/platform";
import { prefetchRoute } from "@/lib/routePrefetch";
import { Home, Globe, Dumbbell, TrendingUp, UserRound, Brain, Activity } from "@/lib/tabler-icons";
import { useNavChrome, NAV_MODES } from "@/context/NavChromeContext";
import "./TabBar.css";

export const TAB_ITEMS = [
  { label: "Главная", icon: Home, href: "/" },
  { label: "ИИ-Оракул", icon: Brain, href: "/ai/oracle" },
  /* Центральная кнопка — действие, а не раздел: в развёрнутой панели она
     раскрывает режимы тренировки, а в свёрнутой — разворачивает панель. */
  { label: "Тренировка", icon: Dumbbell, href: "/", variant: "primary" },
  { label: "Прогресс", icon: TrendingUp, href: "/stats" },
  { label: "Профиль", icon: UserRound, href: "/profile" },
];

/* Режимы тренировки. Пока это ТОЛЬКО визуальные кнопки: переключение режима
   не реализовано. Доступные имена и хаптик уже есть, чтобы позже осталось
   подставить логику и ничего не переделывать в разметке. */
export const TRAINING_MODES = [
  { label: "Силовая тренировка", icon: Dumbbell },
  { label: "Кардио", icon: Activity },
];

/* Порог свайпа вниз: обычный тап со смещением пальца на пару пикселей не
   должен читаться как жест. Плюс требуем, чтобы жест был выраженно
   вертикальным, — иначе горизонтальный свайп по ленте сворачивал бы панель. */
const SWIPE_DOWN_MIN = 26;

const isActive = (pathname, href) =>
  href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

export default function TabBar({ items = TAB_ITEMS, onChange }) {
  const location = useLocation();
  const navigate = useNavigate();
  const innerRef = React.useRef(null);
  const rootRef = React.useRef(null);
  const itemRefs = React.useRef([]);

  const nav = useNavChrome();
  const { hidden, routeMode, reportMetrics, setMounted, resetForRoute, keyboardOpen } = nav;

  /* Локальные состояния панели: сжата до кнопки и раскрыты ли режимы. */
  const [compact, setCompact] = React.useState(false);
  const [modesOpen, setModesOpen] = React.useState(false);

  /* Активный индекс считаем по URL, но пропускаем primary-кнопку: она
     действие, а не раздел, и не должна «залипать» подсветкой. */
  const activeIndex = React.useMemo(() => {
    const found = items.findIndex(
      (it) => it.variant !== "primary" && isActive(location.pathname, it.href),
    );
    return found === -1 ? 0 : found;
  }, [items, location.pathname]);

  const [capsule, setCapsule] = React.useState({ x: 0, w: 0, show: false });
  const [moving, setMoving] = React.useState(0);

  const sync = React.useCallback(() => {
    const el = itemRefs.current[activeIndex];
    if (!el) return;
    setCapsule({ x: el.offsetLeft, w: el.offsetWidth, show: true });
  }, [activeIndex]);

  React.useLayoutEffect(() => {
    sync();
  }, [sync]);

  /* Шрифт/поворот экрана/смена ширины — капсула должна попасть в пункт. */
  React.useEffect(() => {
    const inner = innerRef.current;
    if (!inner || typeof ResizeObserver !== "function") return undefined;
    const ro = new ResizeObserver(() => sync());
    ro.observe(inner);
    const onResize = () => sync();
    window.addEventListener("orientationchange", onResize);
    return () => {
      ro.disconnect();
      window.removeEventListener("orientationchange", onResize);
    };
  }, [sync]);

  /* Смена маршрута: сбрасываем «спрятано прокруткой» и возвращаем панель в
     развёрнутый вид — новый экран должен начинаться с обычной навигацией. */
  React.useEffect(() => {
    resetForRoute(location.pathname);
    setCompact(false);
    setModesOpen(false);
  }, [location.pathname, resetForRoute]);

  /* Короткое «растяжение» капсулы на смену раздела: анимация вешается на
     внутренний слой, чтобы не конфликтовать с transform самой капсулы. */
  React.useEffect(() => {
    setMoving((n) => n + 1);
  }, [activeIndex]);

  /* ---- Отдаём геометрию наверх. ----
     Панель не рендерится только в режиме HIDDEN, поэтому измеряем в двух
     состояниях: обычном и «уехала». Высоту берём у самой панели, отступ
     снизу — из её же computed-стиля, чтобы CSS оставался единственным
     источником правды о геометрии (включая safe-area).

     Свёрнутое состояние тоже меряется: панель стала кнопкой, и экран вправе
     отдать освободившиеся 6 px контенту. Переход длится 420 мс, поэтому
     ResizeObserver срабатывает несколько раз — это несколько setProperty на
     <html>, а не перерисовка React-дерева. */
  const publishGeometry = React.useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const gap = window.innerHeight - rect.bottom;
    reportMetrics({ h: rect.height, gap: Math.max(0, gap) });
  }, [reportMetrics]);

  React.useLayoutEffect(() => {
    if (routeMode === NAV_MODES.HIDDEN) {
      setMounted(false);
      return undefined;
    }
    setMounted(true);
    publishGeometry();
    return () => setMounted(false);
  }, [routeMode, setMounted, publishGeometry]);

  React.useEffect(() => {
    if (routeMode === NAV_MODES.HIDDEN) return undefined;
    const el = rootRef.current;
    if (!el || typeof ResizeObserver !== "function") return undefined;
    const ro = new ResizeObserver(() => publishGeometry());
    ro.observe(el);
    window.addEventListener("resize", publishGeometry);
    window.addEventListener("orientationchange", publishGeometry);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", publishGeometry);
      window.removeEventListener("orientationchange", publishGeometry);
    };
  }, [routeMode, publishGeometry]);

  const go = React.useCallback(
    (e, index, item) => {
      /* Пункт — настоящая ссылка (даёт middle-click / «открыть в новой
         вкладке»), но обычный левый клик должен остаться SPA-переходом:
         без preventDefault браузер перезагружал документ целиком. */
      if (e) {
        const n = e.nativeEvent || e;
        const plain =
          (n.button === undefined || n.button === 0) &&
          !n.metaKey && !n.ctrlKey && !n.shiftKey && !n.altKey;
        if (plain && e.preventDefault) e.preventDefault();
      }
      if (!item || !item.href) return;
      if (item.href === location.pathname) return;
      haptic("light");
      prefetchRoute(item.href);
      if (onChange) {
        onChange(index, item);
        return;
      }
      navigate(item.href);
    },
    [location.pathname, navigate, onChange],
  );

  /* Свайп вниз по панели — свернуть. Слушаем touch-события прямо на корне:
     preventDefault не вызываем, поэтому прокрутка контента под пальцем не
     ломается, а жест распознаём на отпускании. */
  const touchStart = React.useRef(null);
  /* После распознанного свайпа браузер всё равно пришлёт click по панели —
     палец-то отпущен над ней. Без этого флага свайп вниз сворачивал панель и
     тут же разворачивал её обратно: click попадал в кнопку-гирю. */
  const swiped = React.useRef(false);
  const swipeTimer = React.useRef(null);

  /* Один на всю панель: клик, оставшийся от свайпа, съедаем на любом
     обработчике — по кнопке-гире, по вкладке или по кнопке режима. */
  const consumeSwipe = React.useCallback(() => {
    if (!swiped.current) return false;
    swiped.current = false;
    if (swipeTimer.current) clearTimeout(swipeTimer.current);
    swipeTimer.current = null;
    return true;
  }, []);

  /* Страховка: если «хвостовой» click пришёл мимо обработчиков (например, в
     щель между вкладками), без таймера флаг остался бы взведённым и съел
     следующий нормальный тап. Таймер гарантирует, что он живёт не дольше
     одного click-цикла. */
  const armSwipeGuard = React.useCallback(() => {
    swiped.current = true;
    if (swipeTimer.current) clearTimeout(swipeTimer.current);
    swipeTimer.current = setTimeout(() => {
      swiped.current = false;
      swipeTimer.current = null;
    }, 350);
  }, []);

  React.useEffect(
    () => () => {
      if (swipeTimer.current) clearTimeout(swipeTimer.current);
    },
    [],
  );

  const onTouchStart = React.useCallback((e) => {
    const t = e.touches && e.touches[0];
    if (!t) return;
    touchStart.current = { x: t.clientX, y: t.clientY };
    swiped.current = false;
    if (swipeTimer.current) {
      clearTimeout(swipeTimer.current);
      swipeTimer.current = null;
    }
  }, []);

  const onTouchEnd = React.useCallback(
    (e) => {
      const start = touchStart.current;
      touchStart.current = null;
      const t = e.changedTouches && e.changedTouches[0];
      if (!start || !t) return;
      const dy = t.clientY - start.y;
      const dx = t.clientX - start.x;
      if (dy < SWIPE_DOWN_MIN || dy < Math.abs(dx) * 1.2) return;
      armSwipeGuard();
      haptic("light");
      /* Сначала закрываем режимы, и только следующим жестом — панель:
         иначе один свайп «съедал» бы сразу два уровня. */
      if (modesOpen) {
        setModesOpen(false);
        return;
      }
      if (!compact) setCompact(true);
    },
    [modesOpen, compact, armSwipeGuard],
  );

  /* Центральная кнопка. Внешне это по-прежнему «Тренировка», но теперь она
     двуликая: свёрнутая панель — разворачивает, развёрнутая — выпускает
     режимы. Навигации здесь больше нет, поэтому элемент — <button>, а не
     ссылка: у действия не должно быть href и семантики перехода. */
  const onPrimary = React.useCallback(() => {
    /* click, пришедший хвостом за свайпом, не должен менять состояние. */
    if (consumeSwipe()) return;
    haptic("light");
    if (compact) {
      setCompact(false);
      setModesOpen(false);
      return;
    }
    setModesOpen((v) => !v);
  }, [compact, consumeSwipe]);

  const onPointerDown = React.useCallback(
    (e) => {
      const el = e.target && e.target.closest ? e.target.closest("a[href]") : null;
      const href = el && el.getAttribute("href");
      if (href && href.charAt(0) === "/") prefetchRoute(href);
    },
    [],
  );

  /* Иммерсивный маршрут: панели на экране нет вообще, DOM не держим. */
  if (routeMode === NAV_MODES.HIDDEN) return null;

  /* Пока панель уехала или сжата, вкладки не должны ловить тапы и не должны
     читаться скринридером: визуально они скрыты, но остаются в DOM, чтобы
     переход размеров не дёргался. */
  const tabsInert = hidden || compact;

  /* Состояние — в data-атрибуты, вся геометрия и переходы в CSS: так панель
     анимируется композитором, без пересчётов в React на каждом кадре. */
  return (
    <div
      ref={rootRef}
      className="twb-tabbar"
      data-testid="bottom-nav-panel"
      data-collapsed={hidden ? "on" : "off"}
      data-compact={compact ? "on" : "off"}
      data-modes={modesOpen && !compact ? "on" : "off"}
      data-keyboard={keyboardOpen ? "on" : "off"}
      data-variant="floating"
      onPointerDownCapture={onPointerDown}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
    >
      {/* Кнопки режимов живут над панелью и выезжают из-под неё. Рендерим
          всегда, показываем состоянием — иначе не будет анимации закрытия. */}
      <div className="twb-nav-modes" aria-hidden={modesOpen ? undefined : "true"}>
        {TRAINING_MODES.map((mode, i) => {
          const ModeIcon = mode.icon;
          return (
            <button
              key={mode.label}
              type="button"
              className="twb-mode"
              style={{ "--twb-mode-i": i }}
              aria-label={mode.label}
              tabIndex={modesOpen && !compact ? undefined : -1}
              /* Режим пока не переключаем — задача была собрать кнопки.
                 Хаптик даёт понять, что нажатие принято. */
              onClick={() => {
                if (consumeSwipe()) return;
                haptic("light");
              }}
            >
              <ModeIcon size={22} strokeWidth={2} />
            </button>
          );
        })}
      </div>

      <div className="twb-tabbar-inner" ref={innerRef}>
        <span
          className="twb-tabbar-pill"
          aria-hidden="true"
          data-visible={capsule.show ? "on" : "off"}
          data-moving={moving}
          style={{
            transform: `translate3d(${capsule.x}px,0,0)`,
            width: capsule.w ? `${capsule.w}px` : undefined,
          }}
        >
          <i className="twb-tabbar-pill-fill" key={moving} />
        </span>

        {items.map((item, i) => {
          const Icon = item.icon;
          const primary = item.variant === "primary";

          /* Центральная кнопка — действие: развернуть панель или показать
             режимы. Это <button>, а не ссылка. */
          if (primary) {
            return (
              <button
                key={item.label}
                ref={(el) => {
                  itemRefs.current[i] = el;
                }}
                type="button"
                className="twb-tab twb-tab-primary"
                aria-label={item.label}
                aria-expanded={compact ? false : modesOpen}
                /* Пока панель уехала, кнопка недоступна ни тапом, ни
                   скринридером. В свёрнутом виде она, наоборот, главный
                   элемент управления. */
                tabIndex={hidden ? -1 : undefined}
                aria-hidden={hidden ? "true" : undefined}
                onClick={onPrimary}
              >
                <span className="twb-tab-ico" aria-hidden="true">
                  {Icon ? <Icon size={compact ? 24 : 26} strokeWidth={1.8} /> : null}
                </span>
              </button>
            );
          }

          const isCurrent = i === activeIndex;
          return (
            <a
              key={item.label}
              ref={(el) => {
                itemRefs.current[i] = el;
              }}
              href={item.href}
              className="twb-tab"
              aria-label={item.label}
              aria-current={isCurrent ? "page" : undefined}
              tabIndex={tabsInert ? -1 : undefined}
              aria-hidden={tabsInert ? "true" : undefined}
              onClick={(e) => {
                if (consumeSwipe()) {
                  e.preventDefault();
                  return;
                }
                go(e, i, item);
              }}
            >
              <span className="twb-tab-ico" aria-hidden="true">
                {Icon ? <Icon size={22} strokeWidth={1.8} /> : null}
              </span>
              <span className="twb-tab-label">{item.label}</span>
            </a>
          );
        })}
      </div>
    </div>
  );
}
