/**
 * BgJobFloater — нижний оранжевый кружок, центр статуса фоновых задач.
 *
 * Свёрнуто: круглая кнопка 48 px над нижней навигацией. Внутри — кольцо
 * прогресса (conic-gradient, без анимации width), иконка типа задачи или
 * счётчик, красная точка при ошибке.
 *
 * Раскрыто: карточка со списком ВСЕХ задач, у каждой свой статус, тон и
 * действие. Вся логика статусов живёт в @/lib/bgJobTypes (фазы, проценты,
 * видимость, маршруты), здесь только разметка и события — так экраны и
 * кружок не разъезжаются в трактовке одного и того же job.
 *
 * Позиционирование (var(--twb-nav-space) и --twb-job-lift для иммерсивных
 * экранов) выверено с NavChromeContext и осталось прежним.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Brain,
  CalendarDays,
  Camera,
  Check,
  FileText,
  NotebookPen,
  Pencil,
  Sparkles,
  Wand2,
  X,
} from "@/lib/tabler-icons";
import useBackgroundJobs from "@/hooks/useBackgroundJobs";
import {
  jobActionLabel,
  jobMeta,
  jobPhaseWord,
  jobRoute,
  jobSummary,
  pluralRu,
} from "@/lib/bgJobTypes";
import "@/components/BgJobFloater.css";

/** Как долго карточка открыта сама после старта новой задачи. */
const AUTO_OPEN_MS = 3500;

/** Иконки типов задач: строки из jobMeta(icon) → компоненты Tabler. */
const TYPE_ICONS = {
  wand: Wand2,
  pencil: Pencil,
  file: FileText,
  camera: Camera,
  activity: Activity,
  notebook: NotebookPen,
  brain: Brain,
  chart: BarChart3,
  calendar: CalendarDays,
  notes: FileText,
  sparkles: Sparkles,
};

function JobIcon({ name, size = 16 }) {
  const Component = TYPE_ICONS[name] || Sparkles;
  return <Component size={size} aria-hidden="true" />;
}

/**
 * Словесный aria-label для кружка. Пример из спеки:
 * «Фоновые задачи: 1 выполняется, 43 %». Считаем по фазам, а не по вёрстке,
 * чтобы диктор получал смысл, а не «1 из 3».
 */
function orbAriaLabel(summary, open) {
  const bits = [];
  const active = summary.active.length;
  if (active) {
    bits.push(
      `${active} ${pluralRu(active, "выполняется", "выполняются", "выполняются")}`,
    );
  }
  if (summary.errors) {
    bits.push(
      `${summary.errors} ${pluralRu(summary.errors, "с ошибкой", "с ошибками", "с ошибками")}`,
    );
  }
  if (summary.stale) {
    bits.push(`${summary.stale} без связи`);
  }
  // done и canceled озвучиваем разными словами: summary.finished склеивает
  // их для футера «Скрыть готовые», но назвать отменённую задачу завершённой
  // диктору нельзя — пользователь услышит ложь о результате.
  if (summary.done > 0) {
    bits.push(
      `${summary.done} ${pluralRu(summary.done, "завершена", "завершены", "завершено")}`,
    );
  }
  const canceled = summary.finished - summary.done;
  if (canceled > 0) {
    bits.push(
      `${canceled} ${pluralRu(canceled, "отменена", "отменены", "отменено")}`,
    );
  }
  const pct =
    summary.aggregatePct != null && active ? `, ${summary.aggregatePct} %` : "";
  const action = open ? "Свернуть список задач" : "Показать список задач";
  return `Фоновые задачи: ${bits.join(", ")}${pct}. ${action}`;
}

export default function BgJobFloater() {
  const navigate = useNavigate();
  const location = useLocation();
  const { jobs, clearDone, remove } = useBackgroundJobs();

  // На экране чата Оракула ответ появляется прямо в ленте диалога, поэтому
  // карточку задач там не раскрываем сами: она выезжает снизу ровно в момент,
  // когда человек начал читать ответ, и накрывает его хвост вместе с блоком
  // «Что можно сделать». Кружок остаётся — по нему карточку открывают руками.
  //
  // Смотрим на смонтированный чат, а не на URL: вкладки Оракула живут в
  // состоянии страницы и таб в адрес не попадает, поэтому по pathname нельзя
  // отличить «Кабинет» от «Вопроса». Обе проверки дешёвые и выполняются только
  // в момент авто-раскрытия.
  const answerShownInline = useCallback(
    () =>
      (location?.pathname || "").startsWith("/ai/oracle") &&
      typeof document !== "undefined" &&
      !!document.querySelector('[data-testid="oracle-chat"]'),
    [location],
  );
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const rootRef = useRef(null);
  const autoCloseRef = useRef(null);
  const seenIdsRef = useRef(null);
  const prevActiveRef = useRef(0);
  const listRef = useRef(null);
  // Есть ли под нижним краем списка ещё строки. Маску-затухание включаем только
  // тогда: иначе докрученная до конца последняя строка («ИИ-Оракул · Ответ
  // готов») навсегда оставалась в градиенте и читалась как неактивная.
  const [moreBelow, setMoreBelow] = useState(false);

  const summary = useMemo(() => jobSummary(jobs, now), [jobs, now]);
  const hasRows = summary.total > 0;

  // Секунды в подписях («думает 14 с») должны идти сами, но с разной частотой:
  // у активной задачи они меняются каждую секунду, у завершённой — «2 мин
  // назад» вполне хватает обновлять раз в 10 секунд. Пустой кружок таймера
  // не держит вообще (компонент вернёт null). Интервал всегда снимается при
  // размонтировании — «вечных» setInterval быть не должно.
  const hasActiveTask = jobs.some(
    (job) => job.status === "running" || job.status === "pending",
  );
  useEffect(() => {
    if (!hasRows) return undefined;
    const id = window.setInterval(
      () => setNow(Date.now()),
      hasActiveTask ? 1000 : 10000,
    );
    return () => window.clearInterval(id);
  }, [hasRows, hasActiveTask]);

  const idsKey = summary.rows.map((row) => row.job.id).join("|");
  const activeLength = summary.active.length;

  // Авто-раскрытие: новая задача открывает карточку на 3.5 с (показать старт),
  // завершение активной работы раскрывает её и оставляет открытой — результат
  // не должен потеряться. Первый рендер ничего не раскрывает: задачи,
  // пережившие перезагрузку, не должны выскакивать сами.
  //
  // open в зависимостях намеренно: эффект срабатывает и на закрытие карточки,
  // но там он ничего не делает (prevActiveRef.current уже 0), зато читает
  // актуальное состояние без ref-костылей.
  useEffect(() => {
    const ids = idsKey ? idsKey.split("|") : [];
    if (seenIdsRef.current === null) {
      seenIdsRef.current = idsKey;
      prevActiveRef.current = activeLength;
      return;
    }
    const prev = new Set(
      seenIdsRef.current ? seenIdsRef.current.split("|") : [],
    );
    const added = ids.some((id) => !prev.has(id));
    if (idsKey !== seenIdsRef.current) seenIdsRef.current = idsKey;

    if (added && !open && !answerShownInline()) {
      setOpen(true);
      if (autoCloseRef.current) window.clearTimeout(autoCloseRef.current);
      autoCloseRef.current = window.setTimeout(() => {
        autoCloseRef.current = null;
        setOpen(false);
      }, AUTO_OPEN_MS);
    }

    if (prevActiveRef.current > 0 && activeLength === 0 && !answerShownInline()) {
      // Была активная — стала завершённой. Открываем и НЕ сворачиваем сами.
      // Кроме чата Оракула: там результат только что прочитан в диалоге
      // (см. answerShownInline выше).
      setOpen(true);
      if (autoCloseRef.current) {
        window.clearTimeout(autoCloseRef.current);
        autoCloseRef.current = null;
      }
    }
    prevActiveRef.current = activeLength;
  }, [activeLength, answerShownInline, idsKey, open]);

  // Убираем таймер при размонтировании (иначе setState после размонтирования).
  useEffect(
    () => () => {
      if (autoCloseRef.current) window.clearTimeout(autoCloseRef.current);
    },
    [],
  );

  // Пересчитываем «есть ли что прокручивать» на открытии, при изменении набора
  // строк и на скролле списка. Строки разной высоты (у live/error две строки
  // текста), поэтому одного измерения при открытии мало — оно устаревает.
  useEffect(() => {
    if (!open) {
      setMoreBelow(false);
      return undefined;
    }
    const el = listRef.current;
    if (!el) return undefined;
    const measure = () => {
      setMoreBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    // ResizeObserver — чтобы поймать смену высоты строки (например, ошибка
    // стала двухстрочной) без ручного setInterval.
    let observer = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(measure);
      observer.observe(el);
    }
    return () => {
      el.removeEventListener("scroll", measure);
      if (observer) observer.disconnect();
    };
  }, [open, idsKey]);

  // Сообщаем странице, что на ней есть кружок. Экраны с собственным скроллом
  // (лента чата Оракула) добавляют себе нижний отступ по этому атрибуту: без
  // него последний абзац ответа уезжал ровно под кружок, и дочитать его можно
  // было только руками. Атрибут на <html>, а не класс на body: так его не
  // перебьют стили страниц, а снимать при размонтировании обязательно — иначе
  // зарезервированный отступ останется навсегда.
  useEffect(() => {
    const root = document.documentElement;
    if (!hasRows) return undefined;
    root.setAttribute("data-jobs-orb", "on");
    return () => root.removeAttribute("data-jobs-orb");
  }, [hasRows]);

  // Escape и тап вне карточки закрывают её.
  //
  // Слушаем документ, а не полноэкранный scrim: прозрачный слой поверх
  // страницы съедал бы прокрутку и тапы по навигации. Слушатель закрывает
  // только карточку и ничего не блокирует, поэтому страница скроллится как
  // обычно. Сам scrim в разметке остаётся (pointer-events: none) — он не
  // перехватывает события, но держит затемнение под карточкой.
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onPointerDown = (e) => {
      const root = rootRef.current;
      if (root && e.target instanceof Node && root.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open]);

  // Показывать нечего — компонента нет вообще (никаких прозрачных кругов).
  if (!hasRows) return null;

  const primary = summary.rows[0];

  // Состояние кружка. Считаем от фаз, а не от флагов компонента:
  //   * есть активные задачи → кольцо/дуга и число или иконка типа;
  //   * всё завершено успешно → галочка и полное кольцо;
  //   * остались только ошибки → предупреждение и красная точка;
  //   * только отменённые/потерянные → иконка первой задачи (звать некуда).
  const hasActive = summary.active.length > 0;
  // Задача в очереди ещё не начала считать: по спеке у неё «пульсирующее
  // кольцо», а не бегущая дуга (дуга врёт, будто работа уже идёт).
  const allQueued =
    hasActive && summary.active.every((row) => row.info.phase === "queued");
  const doneAll = summary.total > 0 && summary.done === summary.total;
  const onlyFinished = !hasActive;
  const showCheck = doneAll;
  const showErrorOnly = !hasActive && !doneAll && summary.errors > 0;
  const hasPct = summary.aggregatePct != null;

  // Кольцо рисуется либо по среднему проценту, либо полным у полностью
  // готового набора задач. Без активных задач и без завершения кольца нет:
  // у отменённых/потерянных процента не существует, а пустое серое кольцо
  // читалось бы как «0 % выполнено».
  const hasRing = hasPct || doneAll;
  const ringStyle = hasPct
    ? { "--twb-job-ring": `${summary.aggregatePct * 3.6}deg` }
    : doneAll
      ? { "--twb-job-ring": "360deg" }
      : undefined;

  // Строка задачи: тап по действию открывает результат/повтор/скрытие.
  const handleRowAction = (row) => {
    const { job, info } = row;
    if (info.action === "hide") {
      remove(job.id);
      return;
    }
    // Завершённую задачу пользователь увидел — строку убираем.
    // Ошибку тоже убираем: «Повторить» отправляет на экран-источник, а старый
    // отказ там уже не нужен.
    if (
      info.action === "retry" ||
      info.phase === "done" ||
      info.phase === "canceled"
    ) {
      remove(job.id);
    }
    setOpen(false);
    navigate(jobRoute(job));
  };

  const rowIcon = (job) => jobMeta(job).icon;

  // Раскрытие/сворачивание по тапу. Логика в одном месте: кнопка-кружок и
  // клик по пустой области якоря ведут себя одинаково, а клик по карточке
  // (по её строкам и кнопкам) состояние не переключает — иначе «Повторить»
  // закрывал бы список раньше, чем откроется экран.
  const toggleOpen = () => {
    // Ручное открытие/закрытие отменяет авто-сворачивание: пользователь сам
    // решает, когда закрыть карточку.
    if (autoCloseRef.current) {
      window.clearTimeout(autoCloseRef.current);
      autoCloseRef.current = null;
    }
    setOpen((value) => !value);
  };

  return (
    <>
      {/* Scrim вынесен из .twb-job намеренно. У .twb-job есть transform
          (центрирование translateX), а transform делает элемент containing
          block'ом для position: fixed потомков — внутри него scrim растянулся
          бы на 48 px кружка вместо всего экрана. Соседний элемент размером
          с вьюпорт работает как надо и при этом ничего не перехватывает
          (pointer-events: none). */}
      {open && <span className="twb-job-scrim" aria-hidden="true" />}

      <div
        ref={rootRef}
        className={"twb-job" + (open ? " is-open" : "")}
        data-testid="bg-floater"
        data-open={open ? "1" : "0"}
        data-count={summary.total}
        data-active={summary.active.length}
        onClick={(e) => {
          // Кнопка-кружок обрабатывает свой клик сама; карточка — отдельная
          // зона. Сюда приходят только клики по «пустому» якорю (полезно,
          // когда палец промахнулся мимо круга на пару пикселей).
          if (e.target.closest(".twb-job-toggle, .twb-job-card")) return;
          toggleOpen();
        }}
      >
        {/* Кнопка-кружок. aria-expanded описывает состояние карточки,
          aria-label — словами, что происходит (пример — в спеке). */}
        <button
          type="button"
          className={
            "twb-job-toggle" +
            (onlyFinished ? " is-idle" : "") +
            (summary.errors ? " has-error" : "")
          }
          onClick={toggleOpen}
          aria-expanded={open}
          /* aria-controls только когда карточка реально в DOM: ссылка на
             несуществующий id — невалидная разметка и шум для диктора. */
          aria-controls={open ? "twb-job-card" : undefined}
          aria-label={orbAriaLabel(summary, open)}
        >
          {/* Кольцо прогресса: conic-gradient по переменной --twb-job-ring.
            Ширина/высота не анимируются вообще — только transform. */}
          <span
            className={
              "twb-job-orb" +
              (hasRing ? " has-ring" : "") +
              (allQueued
                ? " is-pulsing"
                : hasActive && !hasPct
                  ? " is-spinning"
                  : "")
            }
            style={ringStyle}
            aria-hidden="true"
          >
            {showCheck ? (
              <Check size={summary.total === 1 ? 17 : 15} />
            ) : showErrorOnly ? (
              <AlertTriangle size={summary.total === 1 ? 16 : 14} />
            ) : summary.total === 1 ? (
              <JobIcon name={rowIcon(primary.job)} size={17} />
            ) : (
              <span className="twb-job-count">
                {summary.active.length || summary.total}
              </span>
            )}
            {/* «+N» — сколько задач помимо показанных в числе (например,
              2 выполняются + 1 готова → «2» и «+1»). */}
            {summary.total > 1 &&
              !showCheck &&
              summary.total - (summary.active.length || summary.total) > 0 && (
                <span className="twb-job-rest" aria-hidden="true">
                  +{summary.total - (summary.active.length || summary.total)}
                </span>
              )}
            {summary.errors > 0 && <span className="twb-job-dot" />}
          </span>
        </button>

        {/* aria-live="polite" из спеки — ВНЕ кнопки и вне aria-hidden-кружка:
            живые регионы внутри <button> и внутри aria-hidden дикторами
            игнорируются, счётчик тогда не озвучивался бы вообще. */}
        <span className="twb-job-sr" aria-live="polite" aria-atomic="true">
          {summary.active.length
            ? `Активных задач: ${summary.active.length}`
            : `Задач: ${summary.total}`}
          {summary.aggregatePct != null && summary.active.length
            ? `, ${summary.aggregatePct} %`
            : ""}
        </span>

        {open && (
          <>
            <div
              className="twb-job-card"
              id="twb-job-card"
              role="dialog"
              aria-modal="false"
              aria-label={`Фоновые задачи: ${summary.total}`}
            >
              <div className="twb-job-head">
                <span className="twb-job-head-title">
                  Фоновые задачи · {summary.total}
                </span>
                <button
                  type="button"
                  className="twb-job-head-close"
                  onClick={() => setOpen(false)}
                  aria-label="Свернуть список задач"
                >
                  <X size={14} />
                </button>
              </div>

              <ul
                className={"twb-job-list" + (moreBelow ? " has-more-below" : "")}
                ref={listRef}
              >
                {summary.rows.map((row) => {
                  const meta = jobMeta(row.job);
                  const info = row.info;
                  // Бегущий сегмент — только там, где работа реально идёт без
                  // числа: live (модель рассуждает) и indeterminate. Очередь
                  // (queued) не должна мигать движением: движение читается как
                  // «уже выполняется», хотя сервер ещё не взял задачу.
                  const moving =
                    info.phase === "live" || info.phase === "indeterminate";
                  return (
                    <li
                      key={row.job.id}
                      className="twb-job-row"
                      // data-атрибуты — контракт для QA и для стилей тонов.
                      data-job-row="1"
                      data-job-kind={row.job.kind || ""}
                      data-job-phase={info.phase}
                      data-tone={info.tone}
                    >
                      <span className="twb-job-row-icon" aria-hidden="true">
                        <JobIcon name={meta.icon} size={15} />
                      </span>

                      <span className="twb-job-row-copy">
                        <span className="twb-job-row-title">{meta.title}</span>
                        <span
                          className={
                            "twb-job-row-label" +
                            (info.phase === "live" || info.phase === "error"
                              ? " is-long"
                              : "")
                          }
                        >
                          {info.label}
                        </span>
                        <span className="twb-job-row-detail">
                          {info.detail}
                        </span>
                      </span>

                      <button
                        type="button"
                        className="twb-job-row-action"
                        onClick={() => handleRowAction(row)}
                        // Слово фазы в подписи: диктор слышит не только
                        // «Повторить», но и что именно не удалось.
                        aria-label={`${jobActionLabel(info.action)}: ${meta.title}, ${jobPhaseWord(info.phase)}`}
                      >
                        {jobActionLabel(info.action)}
                      </button>

                      {info.pct != null && (
                        <span
                          className="twb-job-row-bar"
                          aria-hidden="true"
                          data-indeterminate="0"
                        >
                          {/* scaleX вместо width: анимация только transform. */}
                          <i
                            style={{ transform: `scaleX(${info.pct / 100})` }}
                          />
                        </span>
                      )}
                      {info.pct == null && moving && (
                        <span
                          className="twb-job-row-bar is-moving"
                          aria-hidden="true"
                          data-indeterminate="1"
                        >
                          <i />
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>

              {summary.finished > 0 && (
                <button
                  type="button"
                  className="twb-job-foot"
                  onClick={clearDone}
                >
                  Скрыть готовые
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}
