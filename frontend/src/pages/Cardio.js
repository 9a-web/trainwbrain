import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft, Activity, Camera, ImagePlus, Plus, Pencil, Trash2, Heart, Flame,
  Route, Clock, Sparkles, RefreshCw, Target,
} from "@/lib/tabler-icons";
import { toast } from "@/lib/toast";
import { useUser } from "@/context/UserContext";
import { useNavOverlay } from "@/context/NavChromeContext";
import { useBackButton } from "@/hooks/useTelegramUI";
import { useCapabilities } from "@/hooks/useCapabilities";
import {
  listCardio, getCardioStats, createCardio, patchCardio, deleteCardio,
  parseCardioPhotoBg, getAiJob,
} from "@/api";
import { addBgJob, removeBgJob } from "@/hooks/useBackgroundJobs";
import CardioForm from "@/components/CardioForm";
import { Tile, useReducedMotion, useMounted, useCountUp } from "@/components/ui/web3-bento";
import CellColumnTrend from "@/components/ui/cell-column-trend";
import "./Cardio.css";

const ACCENT = "#FF8A24";
const ACCENT_WARM = "#FF5F6D";
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

const TYPE_LABELS = {
  treadmill: "Дорожка", bike: "Велотренажёр", rower: "Гребля",
  walk: "Ходьба", elliptical: "Эллипс", other: "Другое",
};
const WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const MONTHS = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

const pluralize = (n, forms) => {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b > 1 && b < 5) return forms[1];
  if (b === 1) return forms[0];
  return forms[2];
};

const fmtMinutes = (min) => {
  const m = Math.round(min || 0);
  if (m < 60) return `${m} мин`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} ч ${r} мин` : `${h} ч`;
};

const fmtDate = (iso) => {
  if (!iso) return "";
  const d = new Date(`${iso}T00:00:00`);
  const today = new Date();
  const yest = new Date(); yest.setDate(today.getDate() - 1);
  const same = (a, b) => a.toDateString() === b.toDateString();
  if (same(d, today)) return "Сегодня";
  if (same(d, yest)) return "Вчера";
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
};

const isoDay = (d) => d.toISOString().slice(0, 10);

/* ------------------------------------------------------------------ */
/*  Kicker — маленькая надпись над заголовком блока                    */
/* ------------------------------------------------------------------ */
function Kicker({ children }) {
  return (
    <span className="text-[9.5px] font-extrabold uppercase tracking-[0.16em] text-muted-foreground">
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/*  Hero — минуты этой недели + норма + недельный стрип                */
/* ------------------------------------------------------------------ */
function HeroTile({ stats, weeklyPct, days, reduced }) {
  const mounted = useMounted();
  const weeklyMinutes = stats?.weekly_minutes ?? 0;
  const shown = useCountUp(weeklyMinutes, !reduced, 1200);
  const target = stats?.weekly_target || 0;
  const remaining = Math.max(0, target - weeklyMinutes);

  const maxDay = Math.max(1, ...days.map((d) => d.minutes));

  return (
    <Tile className="col-span-2" data-testid="cardio-hero">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <Kicker>Минуты этой недели</Kicker>
          <div className="mt-1.5 flex items-end gap-2">
            <span
              className="font-mono text-[42px] font-semibold leading-none tracking-[-0.05em] tabular-nums sm:text-[52px]"
              data-testid="cardio-week-minutes"
              style={{ color: ACCENT }}
            >
              {Math.round(shown)}
            </span>
            <span className="pb-1.5 text-[12px] text-muted-foreground">мин</span>
          </div>
        </div>

        {target ? (
          <div className="flex flex-col items-end gap-1.5" data-testid="cardio-goal">
            <span
              className="rounded-full px-2.5 py-1 font-mono text-[13px] font-bold tabular-nums"
              style={{ background: `color-mix(in oklch, ${ACCENT} 16%, transparent)`, color: ACCENT }}
            >
              {weeklyPct}%
            </span>
            <span className="text-[10px] text-muted-foreground">от цели</span>
          </div>
        ) : null}
      </div>

      {target ? (
        <div className="mt-4">
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full"
              style={{
                width: mounted ? `${weeklyPct}%` : "0%",
                background: `linear-gradient(90deg, ${ACCENT}, #FFDA24)`,
                transition: `width 1100ms ${EASE}`,
              }}
            />
          </div>
          <div className="mt-2 flex items-center justify-between font-mono text-[11px] tabular-nums text-muted-foreground">
            <span>
              {weeklyMinutes} из {target} мин
            </span>
            <span>{remaining > 0 ? `осталось ${remaining} мин` : "норма закрыта ✓"}</span>
          </div>
        </div>
      ) : null}

      {/* Недельный стрип */}
      <div className="mt-auto pt-5">
        <div className="cd-strip flex items-end gap-[3px]" style={{ height: 56 }}>
          {days.map((d, i) => {
            const h = d.minutes > 0 ? 16 + (d.minutes / maxDay) * 84 : 5;
            const isToday = i === days.length - 1;
            return (
              <span
                key={d.date}
                title={`${d.dow}, ${d.label}: ${d.minutes} мин`}
                className="flex-1 rounded-[4px]"
                style={{
                  height: mounted ? `${h}%` : "6%",
                  background: d.minutes > 0 ? (isToday ? ACCENT : `color-mix(in oklch, ${ACCENT} 45%, transparent)`) : "hsl(var(--muted))",
                  transition: `height 900ms ${EASE} ${i * 40}ms`,
                }}
              />
            );
          })}
        </div>
        <div className="mt-2 flex justify-between font-mono text-[10px] text-muted-foreground">
          {days.map((d) => (
            <span key={`l-${d.date}`} className="flex-1 text-center">
              {d.dow}
            </span>
          ))}
        </div>
      </div>
    </Tile>
  );
}

/* ------------------------------------------------------------------ */
/*  Пульс — живая ЭКГ-линия в круге                                    */
/* ------------------------------------------------------------------ */
function PulseVisual({ bpm }) {
  const beat = bpm ? Math.max(0.5, Math.min(1.4, 60 / bpm)) : 0.9;
  return (
    <div
      className="cd-pulse"
      style={{ "--beat": `${beat}s` }}
      aria-hidden="true"
    >
      <span className="cd-pulse-ring" />
      <span className="cd-pulse-ring cd-pulse-ring--2" />
      <span className="cd-pulse-glow" />
      <svg viewBox="0 0 64 64" className="cd-pulse-svg" focusable="false">
        <path
          className="cd-ecg"
          d="M2 34 H15 L20 21 L26 46 L32 30 H38 L42 34 H62"
          fill="none"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Пульс — плитка со средним bpm                                      */
/* ------------------------------------------------------------------ */
function PulseTile({ heartRate }) {
  return (
    <Tile className="col-span-2" data-testid="cardio-heart-banner">
      <div className="flex items-center gap-4">
        <PulseVisual bpm={heartRate} />

        <div className="min-w-0 flex-1">
          <Kicker>Пульс</Kicker>
          <div className="mt-1 flex items-end gap-1.5" data-testid="cardio-stat-hr">
            <Heart size={16} style={{ color: ACCENT_WARM }} className="mb-2 shrink-0" />
            <b className="font-mono text-[34px] font-semibold leading-none tracking-[-0.04em] tabular-nums text-foreground">
              {heartRate || "—"}
            </b>
            <span className="mb-1.5 text-[11px] text-muted-foreground">bpm</span>
          </div>
          <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">
            {heartRate ? "средний пульс за период" : "пульс пока не измерен"}
          </p>
        </div>
      </div>

      <div className="mt-auto grid grid-cols-3 gap-2 pt-4">
        {[
          ["Зона", heartRate ? (heartRate >= 150 ? "IV" : heartRate >= 130 ? "III" : heartRate >= 110 ? "II" : "I") : "—"],
          ["Ритм", heartRate ? `${Math.round(heartRate)} / мин` : "—"],
          ["Нагрузка", heartRate ? (heartRate >= 140 ? "высокая" : heartRate >= 120 ? "средняя" : "низкая") : "—"],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl bg-muted/25 px-2 py-2 text-center">
            <div className="font-mono text-[12px] font-semibold tabular-nums text-foreground">{value}</div>
            <div className="mt-0.5 text-[9.5px] text-muted-foreground">{label}</div>
          </div>
        ))}
      </div>
    </Tile>
  );
}

/* ------------------------------------------------------------------ */
/*  KPI плитка                                                        */
/* ------------------------------------------------------------------ */
function KpiTile({ icon: Icon, label, value, sub, testId, delay = 0, accent }) {
  const mounted = useMounted();
  return (
    <div
      className="flex flex-col justify-between rounded-[20px] border border-border bg-card p-3.5"
      data-testid={testId}
      style={{
        opacity: mounted ? 1 : 0,
        transform: mounted ? "none" : "translateY(10px)",
        transition: `opacity 450ms ease ${delay}ms, transform 450ms ${EASE} ${delay}ms`,
      }}
    >
      <Icon size={15} style={{ color: accent || "hsl(var(--muted-foreground))" }} />
      <div className="mt-2">
        <div className="font-mono text-[19px] font-semibold leading-none tabular-nums text-foreground">
          {value}
        </div>
        <div className="mt-1 text-[9.5px] uppercase tracking-[0.12em] text-muted-foreground">{label}</div>
        {sub ? <div className="mt-0.5 text-[10px] text-muted-foreground/80">{sub}</div> : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Сегментированный переключатель периода                             */
/* ------------------------------------------------------------------ */
function PeriodSwitch({ period, setPeriod }) {
  const options = [
    { key: "week", label: "7 дней", testId: "cardio-period-week" },
    { key: "month", label: "30 дней", testId: "cardio-period-month" },
  ];
  return (
    <div className="inline-flex rounded-full border border-border p-0.5" data-testid="cardio-period">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          role="radio"
          aria-checked={period === o.key}
          onClick={() => setPeriod(o.key)}
          data-testid={o.testId}
          className={`rounded-full px-2.5 py-1 font-mono text-[10.5px] font-semibold transition-colors ${
            period === o.key ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Распределение по типам — сегментированный бар                      */
/* ------------------------------------------------------------------ */
function BreakdownTile({ rows }) {
  const mounted = useMounted();
  const total = rows.reduce((s, r) => s + r.minutes, 0);
  const colors = [ACCENT, "#FFDA24", "#36C5F0", "#A78BFA", "#34D399", "#FB7185"];

  return (
    <Tile className="col-span-2" data-testid="cardio-breakdown-card">
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <Kicker>Распределение</Kicker>
          <p className="mt-1 font-mono text-[19px] font-semibold tabular-nums text-foreground">
            {Math.round(total)} <span className="text-[11px] font-normal text-muted-foreground">мин</span>
          </p>
        </div>
        <span className="text-[10px] text-muted-foreground">{rows.length} {pluralize(rows.length, ["тип", "типа", "типов"])}</span>
      </div>

      <div className="mt-3 flex h-7 gap-1">
        {rows.map((r, i) => (
          <span
            key={r.type}
            className="rounded-[7px]"
            style={{
              flexBasis: mounted ? `${(r.minutes / Math.max(1, total)) * 100}%` : `${100 / rows.length}%`,
              background: colors[i % colors.length],
              transition: `flex-basis 900ms ${EASE} ${150 + i * 70}ms`,
            }}
            aria-hidden
          />
        ))}
      </div>

      <ul className="mt-3 space-y-1.5">
        {rows.map((r, i) => (
          <li key={r.type} className="flex items-center gap-2 text-[12px]">
            <span className="size-2 shrink-0 rounded-full" style={{ background: colors[i % colors.length] }} aria-hidden />
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{r.label}</span>
            <span className="font-mono text-[11px] tabular-nums text-foreground">{Math.round(r.minutes)} мин</span>
            <span className="w-8 text-right font-mono text-[10px] tabular-nums text-muted-foreground">
              {Math.round((r.minutes / Math.max(1, total)) * 100)}%
            </span>
          </li>
        ))}
      </ul>
    </Tile>
  );
}

/* ------------------------------------------------------------------ */
/*  AI-скан консоли                                                   */
/* ------------------------------------------------------------------ */
function ScanTile({ parsing, parseProgress, parseStage, onCamera, onGallery, cameraRef, galleryRef, onPhoto }) {
  return (
    <Tile className="col-span-2 relative overflow-hidden" data-testid="cardio-ai-card">
      <div className="cd-scan-glow" aria-hidden="true" />
      <div className="relative">
        <div className="flex items-center gap-2">
          <span
            className="grid size-7 place-items-center rounded-[9px]"
            style={{ background: `color-mix(in oklch, ${ACCENT} 18%, transparent)`, color: ACCENT }}
          >
            <Sparkles size={14} />
          </span>
          <Kicker>AI-заполнение</Kicker>
        </div>

        <h3 className="mt-3 text-[17px] font-semibold leading-tight tracking-[-0.02em] text-foreground">
          {parsing ? "Считываем консоль" : "Фото консоли — черновик сам"}
        </h3>
        <p className="mt-1.5 max-w-[34ch] text-[12px] leading-relaxed text-muted-foreground">
          {parsing
            ? parseStage || "Ищем время, дистанцию и пульс"
            : "Распознаём показатели тренажёра и готовим запись за секунды."}
        </p>

        {parsing ? (
          <div className="mt-4">
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{ width: `${parseProgress}%`, background: `linear-gradient(90deg, ${ACCENT}, #FFDA24)` }}
              />
            </div>
            <span className="mt-1.5 block font-mono text-[10px] tabular-nums text-muted-foreground">
              {parseProgress}%
            </span>
          </div>
        ) : null}

        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={onCamera}
            disabled={parsing}
            data-testid="cardio-photo-btn"
            className="flex flex-1 items-center justify-center gap-2 rounded-2xl px-3 py-3 text-[12.5px] font-semibold transition-transform active:scale-[0.98] disabled:opacity-60"
            style={{ background: `linear-gradient(-34deg, ${ACCENT}, #FF6B00)`, color: "#171914" }}
          >
            {parsing ? <RefreshCw className="cd-spin" size={17} /> : <Camera size={17} />}
            {parsing ? "Сканируем" : "Сфотографировать"}
          </button>
          <button
            type="button"
            onClick={onGallery}
            disabled={parsing}
            data-testid="cardio-photo-gallery-btn"
            className="flex flex-1 items-center justify-center gap-2 rounded-2xl border border-border bg-muted/30 px-3 py-3 text-[12.5px] font-semibold text-foreground transition-colors hover:bg-muted/50 disabled:opacity-60"
          >
            <ImagePlus size={17} />
            Галерея
          </button>
        </div>
      </div>

      <input
        ref={cameraRef} type="file" accept="image/*" capture="environment"
        style={{ display: "none" }} onChange={onPhoto} data-testid="cardio-photo-camera-input"
      />
      <input
        ref={galleryRef} type="file" accept="image/*"
        style={{ display: "none" }} onChange={onPhoto} data-testid="cardio-photo-gallery-input"
      />
    </Tile>
  );
}

/* ------------------------------------------------------------------ */
/*  Журнал тренировок                                                 */
/* ------------------------------------------------------------------ */
function JournalTile({ items, loading, canLog, onAdd, onEdit, onDelete }) {
  const mounted = useMounted();
  const [expanded, setExpanded] = useState(false);
  const PREVIEW = 8;
  const visible = expanded ? items : items.slice(0, PREVIEW);
  const hidden = items.length - visible.length;

  return (
    <Tile className="col-span-2 sm:col-span-4" data-testid="cardio-list-card">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <div>
          <Kicker>Журнал</Kicker>
          <h3 className="mt-1 text-[15px] font-semibold tracking-[-0.01em] text-foreground">
            История тренировок
          </h3>
        </div>
        <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
          {items.length} {pluralize(items.length, ["запись", "записи", "записей"])}
        </span>
      </div>

      {loading && items.length === 0 ? (
        <div className="space-y-2" data-testid="cardio-loading">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[62px] animate-pulse rounded-2xl bg-muted/40" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-10 text-center" data-testid="cardio-empty">
          <span
            className="grid size-12 place-items-center rounded-2xl"
            style={{ background: `color-mix(in oklch, ${ACCENT} 14%, transparent)`, color: ACCENT }}
          >
            <Activity size={22} />
          </span>
          <p className="text-[13px] font-medium text-foreground">Пока нет кардио-записей</p>
          {canLog ? (
            <button
              type="button"
              onClick={onAdd}
              className="rounded-full px-3.5 py-1.5 text-[12px] font-semibold"
              style={{ background: ACCENT, color: "#171914" }}
            >
              Добавить первую
            </button>
          ) : null}
        </div>
      ) : (
        <ul className="-mx-1">
          {visible.map((it, i) => (
            <li
              key={it.id}
              data-testid={`cardio-row-${it.id}`}
              className="flex items-center gap-3 rounded-2xl px-1.5 py-2.5 transition-colors hover:bg-muted/40"
              style={{
                opacity: mounted ? 1 : 0,
                transform: mounted ? "none" : "translateY(8px)",
                transition: `opacity 450ms ease ${120 + i * 45}ms, transform 450ms ${EASE} ${120 + i * 45}ms`,
              }}
            >
              <span
                className="grid size-10 shrink-0 place-items-center rounded-xl"
                style={{ background: `color-mix(in oklch, ${ACCENT} 12%, transparent)`, color: ACCENT }}
                aria-hidden
              >
                <Activity size={17} />
              </span>

              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <b className="truncate text-[13px] font-semibold text-foreground">
                    {TYPE_LABELS[it.type] || "Кардио"}
                  </b>
                  <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                    {fmtDate(it.date)}
                  </span>
                  {it.coach_telegram_id ? (
                    <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-semibold text-muted-foreground">
                      тренер
                    </span>
                  ) : null}
                </div>

                <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10.5px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <Clock size={11} /> {fmtMinutes((it.duration_sec || 0) / 60)}
                  </span>
                  {it.distance_km ? (
                    <span className="inline-flex items-center gap-1">
                      <Route size={11} /> {it.distance_km} км
                    </span>
                  ) : null}
                  {it.calories ? (
                    <span className="inline-flex items-center gap-1">
                      <Flame size={11} /> {it.calories} ккал
                    </span>
                  ) : null}
                  {it.avg_hr ? (
                    <span className="inline-flex items-center gap-1">
                      <Heart size={11} /> {it.avg_hr}
                    </span>
                  ) : null}
                </div>

                {it.notes ? (
                  <div className="mt-1 truncate text-[10.5px] italic text-muted-foreground/80">
                    {it.notes}
                  </div>
                ) : null}
              </div>

              {canLog ? (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label="Изменить"
                    onClick={() => onEdit(it)}
                    data-testid={`cardio-edit-${it.id}`}
                    className="grid size-8 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label="Удалить"
                    onClick={() => onDelete(it)}
                    data-testid={`cardio-delete-${it.id}`}
                    className="grid size-8 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {items.length > PREVIEW ? (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          data-testid="cardio-list-toggle"
          className="mt-2 w-full rounded-2xl border border-border bg-muted/20 py-2.5 font-mono text-[11px] font-semibold text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
        >
          {expanded ? "Свернуть журнал" : `Показать все — ещё ${hidden}`}
        </button>
      ) : null}
    </Tile>
  );
}

/* ------------------------------------------------------------------ */
/*  Страница                                                          */
/* ------------------------------------------------------------------ */
export default function CardioPage() {
  const { user } = useUser();
  const navigate = useNavigate();
  const tg = user?.telegram_id;
  const { can, capabilities } = useCapabilities();
  useBackButton(true, () => navigate(-1));
  const reduced = useReducedMotion();

  const [items, setItems] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [period, setPeriod] = useState("week");
  const [formOpen, setFormOpen] = useState(false);
  // Модалка кардио занимает экран целиком — панель навигации под ней только
  // перекрывает кнопку сохранения формы.
  useNavOverlay(formOpen);
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parseProgress, setParseProgress] = useState(0);
  const [parseStage, setParseStage] = useState("");
  const [aiConfidence, setAiConfidence] = useState(null);
  const parseTimerRef = useRef(null);
  const cameraRef = useRef(null);
  const galleryRef = useRef(null);

  useEffect(() => () => {
    if (parseTimerRef.current) window.clearTimeout(parseTimerRef.current);
  }, []);

  const canLog = capabilities ? can("log_cardio") : false;

  const load = useCallback(async () => {
    if (!tg) return;
    setLoading(true);
    try {
      const [list, st] = await Promise.all([
        listCardio({ athlete: tg, limit: 200 }),
        getCardioStats(tg, { period }),
      ]);
      setItems(list?.items || []);
      setStats(st || null);
    } catch (e) {
      toast.error("Не удалось загрузить кардио");
      setItems([]);
      setStats(null);
    } finally {
      setLoading(false);
    }
  }, [tg, period]);

  useEffect(() => { load(); }, [load]);

  /* Посуточная статистика для графика */
  const dayStats = useMemo(() => {
    const days = period === "month" ? 30 : 7;
    const byDay = {};
    (items || []).forEach((it) => {
      if (!it.date) return;
      const acc = byDay[it.date] || (byDay[it.date] = { minutes: 0, sessions: 0, km: 0, kcal: 0 });
      acc.minutes += (it.duration_sec || 0) / 60;
      acc.sessions += 1;
      acc.km += Number(it.distance_km || 0);
      acc.kcal += Number(it.calories || 0);
    });

    const out = [];
    const now = new Date();
    for (let i = days - 1; i >= 0; i -= 1) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const iso = isoDay(d);
      const v = byDay[iso] || { minutes: 0, sessions: 0, km: 0, kcal: 0 };
      out.push({
        date: iso,
        dow: WD[(d.getDay() + 6) % 7],
        label: `${d.getDate()} ${MONTHS[d.getMonth()]}`,
        minutes: Math.round(v.minutes),
        sessions: v.sessions,
        km: Math.round(v.km * 10) / 10,
        kcal: v.kcal,
      });
    }
    return out;
  }, [items, period]);

  const totals = useMemo(
    () => dayStats.reduce(
      (a, d) => ({
        minutes: a.minutes + d.minutes,
        sessions: a.sessions + d.sessions,
        km: a.km + d.km,
        kcal: a.kcal + d.kcal,
      }),
      { minutes: 0, sessions: 0, km: 0, kcal: 0 }
    ),
    [dayStats]
  );

  /* Итоги предыдущего периода — для дельт на табах графика */
  const prevTotals = useMemo(() => {
    const days = period === "month" ? 30 : 7;
    const now = new Date();
    const from = new Date(now); from.setDate(now.getDate() - days * 2 + 1);
    const to = new Date(now); to.setDate(now.getDate() - days);
    const acc = { minutes: 0, sessions: 0, km: 0, kcal: 0 };
    (items || []).forEach((it) => {
      if (!it.date) return;
      const d = new Date(`${it.date}T00:00:00`);
      if (d >= from && d <= to) {
        acc.minutes += (it.duration_sec || 0) / 60;
        acc.sessions += 1;
        acc.km += Number(it.distance_km || 0);
        acc.kcal += Number(it.calories || 0);
      }
    });
    return acc;
  }, [items, period]);

  const delta = useCallback((cur, prev) => {
    if (!prev) return cur > 0 ? 100 : 0;
    return ((cur - prev) / prev) * 100;
  }, []);

  /* Метрики для CellColumnTrend */
  const trendMetrics = useMemo(() => {
    const round = (n) => Math.round(n * 10) / 10;
    return [
      {
        key: "minutes",
        label: "Минуты",
        values: dayStats.map((d) => d.minutes),
        summary: fmtMinutes(totals.minutes),
        delta: round(delta(totals.minutes, prevTotals.minutes)),
        format: (n) => `${Math.round(n)}`,
      },
      {
        key: "sessions",
        label: "Сессии",
        values: dayStats.map((d) => d.sessions),
        summary: `${totals.sessions}`,
        delta: round(delta(totals.sessions, prevTotals.sessions)),
        format: (n) => `${Math.round(n)}`,
      },
      {
        key: "km",
        label: "Дистанция",
        values: dayStats.map((d) => d.km),
        summary: `${totals.km.toFixed(1)} км`,
        delta: round(delta(totals.km, prevTotals.km)),
        format: (n) => `${Math.round(n * 10) / 10}`,
      },
      {
        key: "kcal",
        label: "Калории",
        values: dayStats.map((d) => d.kcal),
        summary: `${Math.round(totals.kcal)}`,
        delta: round(delta(totals.kcal, prevTotals.kcal)),
        format: (n) => `${Math.round(n)}`,
      },
    ];
  }, [dayStats, totals, prevTotals, delta]);

  const trendLabels = useMemo(() => dayStats.map((d) => d.label), [dayStats]);
  const trendTicks = useMemo(() => {
    if (period === "week") return dayStats.map((d) => d.dow);
    // 30 дней: подписи каждые 6 дней
    return dayStats.filter((_, i) => i % 6 === 0 || i === dayStats.length - 1).map((d) => String(new Date(`${d.date}T00:00:00`).getDate()));
  }, [dayStats, period]);

  const activeDays = useMemo(() => dayStats.filter((d) => d.minutes > 0).length, [dayStats]);
  const bestDay = useMemo(() => {
    const best = dayStats.reduce((top, d) => (d.minutes > (top?.minutes || 0) ? d : top), null);
    return best && best.minutes > 0 ? `${best.dow} · ${best.minutes} мин` : "нет тренировок";
  }, [dayStats]);

  const typeBreakdown = useMemo(() => {
    const byType = stats?.by_type || {};
    return Object.entries(byType)
      .map(([type, value]) => ({
        type,
        label: TYPE_LABELS[type] || "Кардио",
        minutes: Math.round(value?.minutes || 0),
      }))
      .filter((row) => row.minutes > 0)
      .sort((a, b) => b.minutes - a.minutes);
  }, [stats]);

  const weeklyPct = stats?.weekly_target
    ? Math.min(100, Math.round(((stats.weekly_minutes || 0) / stats.weekly_target) * 100))
    : null;
  const avgHr = Number(stats?.avg_hr) || 0;
  const heartRate = avgHr > 0 ? avgHr : null;

  const openManualForm = () => {
    setEditing(null);
    setDraft(null);
    setAiConfidence(null);
    setFormOpen(true);
  };

  const openEditForm = (it) => {
    setDraft(null);
    setAiConfidence(null);
    setEditing(it);
    setFormOpen(true);
  };

  const handleSave = async (body) => {
    setSaving(true);
    try {
      if (editing) {
        await patchCardio(editing.id, body);
        toast.success("Кардио обновлено");
      } else {
        await createCardio({ ...body, athlete_telegram_id: tg });
        toast.success("Кардио добавлено");
      }
      setFormOpen(false);
      setEditing(null);
      setDraft(null);
      await load();
    } catch (e) {
      toast.error(e?.response?.data?.detail || "Не удалось сохранить");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (it) => {
    if (!window.confirm(`Удалить «${TYPE_LABELS[it.type] || "кардио"}» от ${fmtDate(it.date)}?`)) return;
    try {
      await deleteCardio(it.id);
      toast.success("Удалено");
      await load();
    } catch (e) {
      toast.error(e?.response?.data?.detail || "Не удалось удалить");
    }
  };

  const handlePhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const fileName = (file.name || "").toLowerCase();
    const isImage = file.type.startsWith("image/") || /\.(jpe?g|png|webp|heic)$/i.test(fileName);
    if (!isImage) {
      toast.error("Выберите фотографию консоли");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.error("Фото слишком большое — максимум 8 МБ");
      return;
    }
    setParsing(true);
    setParseProgress(10);
    setParseStage("Подготавливаем снимок");
    try {
      const { job_id } = await parseCardioPhotoBg(file);
      setParseProgress(30);
      setParseStage("Задача запущена, распознаём…");
      addBgJob({ id: job_id, kind: "cardio_parse", preview: "Разбор фото кардио" });

      let done = false;
      const deadline = Date.now() + 120 * 1000;
      while (!done && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 1500));
        let job;
        try {
          job = await getAiJob(job_id);
        } catch {
          continue;
        }
        if (job.progress && typeof job.progress === "string" && job.progress.length > 3) {
          setParseStage(job.progress);
          setParseProgress(Math.min(90, 30 + (job.progress.length % 60)));
        }
        if (job.status === "done") {
          removeBgJob(job_id);
          const tpl = job.template;
          setDraft(tpl?.draft || {});
          setAiConfidence(tpl?.confidence || "low");
          setEditing(null);
          setParseProgress(100);
          setParseStage("Готово — проверяем цифры");
          done = true;
          toast.success(tpl?.draft && Object.keys(tpl.draft).length
            ? "AI распознал показатели — проверьте данные"
            : "Фото открыто — заполните показатели вручную");
          setFormOpen(true);
        } else if (job.status === "error") {
          removeBgJob(job_id);
          throw new Error(job.error || "Не удалось распознать фото");
        }
      }
      if (!done) {
        removeBgJob(job_id);
        throw new Error("ИИ отвечает слишком долго — попробуйте ещё раз");
      }
    } catch (err) {
      toast.error(err.message || err?.response?.data?.detail || "Не удалось распознать фото");
    } finally {
      parseTimerRef.current = window.setTimeout(() => {
        setParsing(false);
        setParseProgress(0);
        setParseStage("");
        parseTimerRef.current = null;
      }, 350);
    }
  };

  const heroDays = period === "month" ? dayStats.slice(-7) : dayStats;

  return (
    <div className="cd-page" data-testid="cardio-page">
      <div className="cd-ambient" aria-hidden="true" />

      <header className="cd-header">
        <button
          className="cd-back"
          onClick={() => navigate(-1)}
          aria-label="Назад"
          data-testid="cardio-back"
        >
          <ArrowLeft size={21} />
        </button>
        <div className="cd-head-text">
          <span className="cd-kicker">Кардио · {period === "month" ? "30 дней" : "7 дней"}</span>
          <h1 className="cd-title">Ритм</h1>
        </div>
        {canLog ? (
          <button
            className="cd-add"
            onClick={openManualForm}
            aria-label="Добавить кардио"
            data-testid="cardio-add"
          >
            <Plus size={20} />
          </button>
        ) : <span className="cd-add-spacer" />}
      </header>

      {loading && !stats ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="col-span-2 h-[190px] animate-pulse rounded-[26px] border border-border bg-card" />
          <div className="col-span-2 h-[190px] animate-pulse rounded-[26px] border border-border bg-card" />
          <div className="col-span-2 h-[320px] animate-pulse rounded-[26px] border border-border bg-card sm:col-span-4" />
        </div>
      ) : (
        <div className="cd-grid">
          <HeroTile
            stats={stats}
            weeklyPct={weeklyPct ?? 0}
            days={heroDays}
            reduced={reduced}
          />

          <PulseTile heartRate={heartRate} />

          {/* Главный график — Cell Column Trend */}
          <CellColumnTrend
            className="col-span-2 sm:col-span-4"
            title="Объём по дням"
            caption={`${activeDays} ${pluralize(activeDays, ["активный день", "активных дня", "активных дней"])} · лучший: ${bestDay}`}
            metrics={trendMetrics}
            labels={trendLabels}
            ticks={trendTicks}
            rows={6}
            accent={ACCENT}
            dark
            deltaLabel={period === "month" ? "к прошлым 30 дням" : "к прошлой неделе"}
            action={<PeriodSwitch period={period} setPeriod={setPeriod} />}
          />

          <div className="col-span-2 grid grid-cols-2 gap-2 sm:col-span-4 sm:grid-cols-4" data-testid="cardio-chart-card">
            <KpiTile
              icon={Activity}
              label="Сессии"
              value={stats?.sessions ?? totals.sessions}
              sub={period === "month" ? "за 30 дней" : "за 7 дней"}
              testId="cardio-stat-sessions"
              accent={ACCENT}
            />
            <KpiTile
              icon={Route}
              label="Дистанция"
              value={`${totals.km.toFixed(1)}`}
              sub="км"
              testId="cardio-stat-km"
              delay={60}
            />
            <KpiTile
              icon={Flame}
              label="Калории"
              value={stats?.kcal ?? totals.kcal}
              sub="ккал"
              testId="cardio-stat-kcal"
              delay={120}
            />
            <KpiTile
              icon={Target}
              label="Активных дней"
              value={`${activeDays}/${dayStats.length}`}
              sub="с кардио"
              testId="cardio-stat-active-days"
              delay={180}
            />
          </div>

          {typeBreakdown.length ? <BreakdownTile rows={typeBreakdown} /> : null}

          {canLog ? (
            <ScanTile
              parsing={parsing}
              parseProgress={parseProgress}
              parseStage={parseStage}
              onCamera={() => cameraRef.current?.click()}
              onGallery={() => galleryRef.current?.click()}
              cameraRef={cameraRef}
              galleryRef={galleryRef}
              onPhoto={handlePhoto}
            />
          ) : null}

          <JournalTile
            items={items}
            loading={loading}
            canLog={canLog}
            onAdd={openManualForm}
            onEdit={openEditForm}
            onDelete={handleDelete}
          />
        </div>
      )}

      <div className="cd-foot" />

      {formOpen ? (
        <div className="cd-modal" role="dialog" aria-modal="true" data-testid="cardio-modal">
          <div
            className="cd-modal-backdrop"
            onClick={() => { setFormOpen(false); setEditing(null); setDraft(null); }}
          />
          <div className="cd-modal-body">
            <CardioForm
              initial={editing || draft}
              aiConfidence={!editing && draft ? aiConfidence : null}
              title={editing ? "Изменить кардио" : "Новое кардио"}
              saving={saving}
              onSave={handleSave}
              onCancel={() => { setFormOpen(false); setEditing(null); setDraft(null); }}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
