import React, { useEffect, useMemo, useState, useCallback, Component, useRef } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft, Dumbbell, Flame, CalendarDays, Clock,
  Activity, Trophy, CheckCircle2, XCircle,
  PauseCircle, ShieldCheck, CalendarClock, Zap, TrendingUp,
  Sparkles, ChevronDown,
} from "@/lib/tabler-icons";
import { useUser } from "@/context/UserContext";
import { useBackButton } from "@/hooks/useTelegramUI";
import {
  getActivePlan, getCoachClientPlan, getUserById,
  getDetailedStats, getExerciseProgress,
  getCoachClientStats, getCoachClientExerciseProgress,
  getMuscleMap, getCoachClientMuscleMap,
  getCardioStats,
} from "@/api";
import { PERIODS, PERIOD_MAP, DEFAULT_PERIOD } from "@/lib/period";
import { Tile, Pills, useReducedMotion, useMounted, useCountUp } from "@/components/ui/web3-bento";
import CellColumnTrend from "@/components/ui/cell-column-trend";
// Статистика — раздел-витрина: панель навигации закреплена, прокрутка её не прячет.
import { NAV_MODES, useNavRouteMode } from "@/context/NavChromeContext";
import "./Stats.css";

const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

const PIE_COLORS = ["#FF8A24", "#FFDA24", "#36C5F0", "#A78BFA", "#34D399", "#FB7185"];
const PERIOD_LABELS = { week: "Неделя", month: "Месяц", quarter: "Квартал", year: "Год", all: "Всё время" };

const fmtTon = (kg) => {
  const n = Number(kg) || 0;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)} т`;
  return `${Math.round(n)} кг`;
};
const fmtDur = (s) => {
  const m = Math.round((Number(s) || 0) / 60);
  if (m < 1) return "—";
  if (m < 60) return `${m} мин`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} ч ${r} м` : `${h} ч`;
};
const fmtNum = (n, d = 0) => {
  const v = Number(n) || 0;
  return v.toLocaleString("ru-RU", { minimumFractionDigits: d, maximumFractionDigits: d });
};
const shortWeek = (w) => (typeof w === "string" ? w.replace(/^\d{4}-W/, "W") : w);
const avatarFallback = (name) =>
  `https://ui-avatars.com/api/?name=${encodeURIComponent(name || "U")}&background=FF6B00&color=fff&size=96&bold=true`;

const SKIP_META = {
  completed: { label: "Выполнено", color: "#34D399", Icon: CheckCircle2 },
  missed: { label: "Пропущено", color: "#FB7185", Icon: XCircle },
  skipped: { label: "Скип", color: "#FFC24B", Icon: PauseCircle },
  excused: { label: "Уважит.", color: "#36C5F0", Icon: ShieldCheck },
  rescheduled: { label: "Перенос", color: "#A78BFA", Icon: CalendarClock },
};

const DYN_TABS = [
  { key: "tonnage", label: "Тоннаж" },
  { key: "frequency", label: "Частота" },
];
const PROG_METRICS = [
  { key: "weight", label: "Вес" },
  { key: "orm", label: "1ПМ" },
  { key: "tonnage", label: "Тоннаж" },
];

/* ------------------------------------------------------------------ */
/*  PnL Strip – daily workout completion strip inspired by Web3Bento  */
/* ------------------------------------------------------------------ */
function PnLStrip({ dailyPnL, accent, accent2, reduced }) {
  const mounted = useMounted();
  const maxAbs = Math.max(...dailyPnL.map(Math.abs), 0.01);
  const [hover, setHover] = React.useState(null);

  const dayLabel = (i) => {
    const d = new Date();
    d.setDate(d.getDate() - (dailyPnL.length - 1 - i));
    return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "short" });
  };

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex flex-1 items-end gap-[3px]" style={{ minHeight: 56 }} onPointerLeave={() => setHover(null)}>
        {dailyPnL.map((d, i) => {
          const h = 12 + (Math.abs(d) / maxAbs) * 88;
          const up = d >= 0;
          return (
            <button
              key={i}
              type="button"
              onPointerEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              aria-label={`${dayLabel(i)}: ${up ? "+" : "−"}${Math.abs(d).toFixed(1)}%`}
              className="relative flex-1 rounded-[4px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              style={{
                height: mounted ? `${h}%` : "6%",
                background: up ? accent : accent2,
                opacity: hover === null ? 0.35 + (Math.abs(d) / maxAbs) * 0.65 : hover === i ? 1 : 0.25,
                transition: `height 900ms ${EASE} ${i * 18}ms, opacity 200ms ease`,
              }}
            />
          );
        })}
      </div>
      <div className="mt-2 flex items-center justify-between font-mono text-[11px] text-muted-foreground">
        <span>{dayLabel(0)}</span>
        <span className="text-foreground" aria-live="polite">
          {hover !== null
            ? `${dayLabel(hover)} · ${dailyPnL[hover] >= 0 ? "+" : "−"}${Math.abs(dailyPnL[hover]).toFixed(1)}%`
            : "Ежедневная нагрузка"}
        </span>
        <span>Сегодня</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Ring Gauge                                                         */
/* ------------------------------------------------------------------ */
function RingGauge({ value, label }) {
  const v = Math.max(0, Math.min(100, Math.round(value || 0)));
  const size = 72;
  const stroke = 6;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const gradId = `ring-${React.useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stopColor="#FF8A24" />
              <stop offset="100%" stopColor="#FFDA24" />
            </linearGradient>
          </defs>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="oklch(0.2 0 0)" strokeWidth={stroke} />
          <circle
            cx={size / 2} cy={size / 2} r={r} fill="none"
            stroke={`url(#${gradId})`} strokeWidth={stroke} strokeLinecap="round"
            strokeDasharray={`${(c * v) / 100} ${c}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            className="stats-ring-arc"
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="font-mono text-[18px] font-bold tabular-nums text-foreground">{v}<span className="text-[10px] text-muted-foreground">%</span></span>
        </div>
      </div>
      {label && <span className="text-[10px] font-medium tracking-wider text-muted-foreground uppercase">{label}</span>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Slim bar chart sparkline                                           */
/* ------------------------------------------------------------------ */
function SparkBars({ data, dataKey, color, height = 48 }) {
  const max = Math.max(...data.map((d) => d[dataKey] || 0), 1);
  return (
    <div className="flex items-end gap-[2px]" style={{ height }}>
      {data.map((d, i) => {
        const val = d[dataKey] || 0;
        const pct = (val / max) * 100;
        return (
          <span
            key={i}
            className="flex-1 rounded-[2px] transition-all duration-500"
            style={{
              height: `${Math.max(2, pct)}%`,
              background: color,
              opacity: 0.35 + (val / max) * 0.65,
            }}
          />
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Hero: greeting, net volume, daily load strip                       */
/* ------------------------------------------------------------------ */
function HeroTile({ name, avatar, subtitle, summary, tonnage, accent, accent2, reduced }) {
  const mounted = useMounted();
  const value = summary.total_tonnage || 0;
  const shown = useCountUp(value, !reduced, 1500);

  // Build daily PnL from tonnage series
  const dailyPnL = useMemo(() => {
    if (!tonnage || tonnage.length < 2) return [0, 0, 0, 0, 0, 0, 0];
    // Take last 7 data points, calculate daily change pct
    return tonnage.slice(-7).map((d, i, arr) => {
      if (i === 0) return 0;
      const prev = arr[i - 1].tonnage || 1;
      return ((d.tonnage - prev) / prev) * 100;
    });
  }, [tonnage]);

  return (
    <Tile className="sm:col-span-2 lg:col-span-2 lg:col-start-1 lg:row-start-1">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <span className="relative flex-shrink-0 rounded-full p-[2px]" style={{ background: `linear-gradient(-34deg, ${accent}, ${accent2})` }}>
            <img
              className="size-10 rounded-full border-2 border-card object-cover"
              src={avatar || avatarFallback(name)}
              alt={name}
            />
          </span>
          <div className="min-w-0">
            <p className="text-[20px] font-semibold leading-tight tracking-[-0.02em] text-foreground truncate">
              {name}
            </p>
            <p className="text-[11px] text-muted-foreground">{subtitle}</p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-[10px] tracking-wider uppercase text-muted-foreground">Общий тоннаж</p>
          <p className="font-mono text-[28px] font-semibold leading-none tracking-[-0.04em] tabular-nums sm:text-[34px]" style={{ color: accent }}>
            {fmtTon(shown)}
          </p>
        </div>
      </div>

      {/* Daily load strip */}
      <div className="mt-5">
        <PnLStrip dailyPnL={dailyPnL} accent={accent} accent2={accent2} reduced={reduced} />
      </div>
    </Tile>
  );
}

/* ------------------------------------------------------------------ */
/*  Mini KPI tiles (glassmorphic)                                      */
/* ------------------------------------------------------------------ */
function KpiRow({ summary, byMicro, accent }) {
  const mounted = useMounted();
  const streakVal = summary.workout_streak ?? summary.streak_days ?? 0;
  const items = [
    { icon: Dumbbell, label: "Тренировок", value: summary.total_workouts || 0 },
    { icon: CalendarDays, label: byMicro ? "За микроцикл" : "В неделю", value: summary.avg_per_week || 0 },
    { icon: Clock, label: "В зале", value: fmtDur(summary.total_duration_sec) },
    { icon: Flame, label: "Серия", value: streakVal, accent: streakVal > 0 ? accent : null, glow: streakVal > 0 },
  ];

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:col-span-2 lg:col-start-1 lg:row-start-2">
      {items.map((item, i) => {
        const Ic = item.icon;
        return (
          <div
            key={item.label}
            className="relative flex flex-col items-center justify-center gap-2 rounded-[18px] border border-border bg-card p-4 text-center transition-all duration-300 hover:border-muted-foreground/30"
            style={{
              opacity: mounted ? 1 : 0,
              transform: mounted ? 'none' : 'translateY(10px)',
              transition: `opacity 500ms ease ${200 + i * 80}ms, transform 500ms ${EASE} ${200 + i * 80}ms`,
            }}
          >
            <Ic size={20} style={{ color: item.glow ? accent : undefined }} className={item.glow ? "" : "text-muted-foreground"} />
            <span className="font-mono text-[20px] font-bold tabular-nums text-foreground">{item.value}</span>
            <span className="text-[10px] tracking-wider uppercase text-muted-foreground">{item.label}</span>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  ORM cards                                                          */
/* ------------------------------------------------------------------ */
function OrmCards({ orm, accent }) {
  const mounted = useMounted();
  if (!orm || !orm.length) return null;
  return (
    <Tile title="Одноповторный максимум" className="lg:col-start-3 lg:row-start-1 lg:row-span-2">
      <div className="grid grid-cols-2 gap-2">
        {orm.slice(0, 6).map((l, i) => {
          const main = l.achieved ?? l.planned;
          const ratio = l.achieved && l.planned
            ? Math.min(100, Math.round((l.achieved / l.planned) * 100))
            : null;
          return (
            <div
              key={l.lift}
              className="relative rounded-[16px] border border-border bg-muted/30 p-3 text-center transition-all duration-300 hover:border-muted-foreground/30"
              style={{
                opacity: mounted ? 1 : 0,
                transition: `opacity 500ms ease ${200 + i * 60}ms`,
              }}
            >
              <Trophy size={14} className="mx-auto mb-1" style={{ color: accent }} />
              <div className="text-[11px] text-muted-foreground truncate">{l.name}</div>
              <div className="mt-1 font-mono text-[20px] font-bold tabular-nums text-foreground">
                {main != null ? main : "—"}
                <span className="text-[10px] text-muted-foreground ml-0.5">кг</span>
              </div>
              <div className="mt-1 flex items-center justify-center gap-1 text-[10px] text-muted-foreground">
                {l.planned != null && <span>план {l.planned}</span>}
              </div>
              {ratio != null && (
                <div className="mt-2 h-1 rounded-full bg-border overflow-hidden">
                  <div className="h-full rounded-full transition-all duration-700" style={{ width: `${ratio}%`, background: accent }} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Tile>
  );
}

/* ------------------------------------------------------------------ */
/*  Tonnage / Frequency chart                                          */
/* ------------------------------------------------------------------ */
function DynamicChart({ tonnage, frequency, dynTab, setDynTab, fmt, accent }) {
  const data = dynTab === "tonnage" ? tonnage : frequency;
  const dataKey = dynTab === "tonnage" ? "tonnage" : "count";
  const max = Math.max(...(data || []).map((d) => d[dataKey] || 0), 1);

  return (
    <Tile
      title="Динамика"
      className="sm:col-span-2 lg:col-span-2 lg:col-start-1 lg:row-start-3"
      action={<Pills label="Метрика" value={dynTab} options={["tonnage", "frequency"]} onChange={setDynTab} />}
    >
      {data && data.length ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-end gap-[3px]" style={{ height: 180 }}>
            {data.map((d, i) => {
              const val = d[dataKey] || 0;
              const pct = (val / max) * 100;
              const isLast = i === data.length - 1;
              return (
                <button
                  key={i}
                  type="button"
                  className="flex-1 rounded-[4px] transition-all duration-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  style={{
                    height: `${Math.max(3, pct)}%`,
                    background: isLast ? accent : `color-mix(in oklch, ${accent} ${30 + (val / max) * 70}%, hsl(var(--muted)))`,
                    opacity: 0.6 + (val / max) * 0.4,
                    transformOrigin: "bottom",
                  }}
                  aria-label={`${d.week || d.label || ""}: ${fmtNum(val)} ${dynTab === "tonnage" ? "кг" : "трен."}`}
                />
              );
            })}
          </div>
          <div className="flex items-center justify-between font-mono text-[10px] text-muted-foreground">
            <span>{data[0]?.week || data[0]?.label || ""}</span>
            <span className="text-foreground text-[11px]">
              {fmtNum(data[data.length - 1]?.[dataKey] || 0)}
              <span className="text-muted-foreground ml-1">{dynTab === "tonnage" ? "кг" : "трен."}</span>
            </span>
            <span>{data[data.length - 1]?.week || data[data.length - 1]?.label || ""}</span>
          </div>
        </div>
      ) : (
        <p className="py-10 text-center text-[13px] text-muted-foreground">Недостаточно данных</p>
      )}
    </Tile>
  );
}

/* ------------------------------------------------------------------ */
/*  Allocation – muscle distribution as segmented bar                  */
/* ------------------------------------------------------------------ */
function AllocationTile({ muscles, accent, accent2 }) {
  const mounted = useMounted();
  const total = muscles.reduce((s, m) => s + (m.sets || 0), 0);
  if (!total) return null;
  const colors = [accent, accent2, "oklch(0.78 0.04 280)", "oklch(0.6 0.03 280)", "oklch(0.42 0.02 280)"];

  return (
    <Tile title="Распределение" className="lg:col-start-3 lg:row-start-3">
      <p className="font-mono text-[20px] font-semibold tabular-nums text-foreground">{total} подходов</p>
      <div className="mt-3 flex h-8 gap-1">
        {muscles.map((m, i) => (
          <span
            key={m.group || m.label}
            className="rounded-[8px] transition-all duration-1000"
            style={{
              flexBasis: mounted ? `${((m.sets || 0) / total) * 100}%` : `${100 / muscles.length}%`,
              background: colors[i % colors.length],
              transitionDelay: `${200 + i * 60}ms`,
            }}
            aria-hidden
          />
        ))}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5">
        {muscles.map((m, i) => (
          <li key={m.group || m.label} className="flex items-center justify-between gap-2 text-[12px]">
            <span className="flex items-center gap-2 truncate">
              <span className="size-2 shrink-0 rounded-full" style={{ background: colors[i % colors.length] }} aria-hidden />
              <span className="truncate text-muted-foreground">{m.label}</span>
            </span>
            <span className="font-mono tabular-nums text-foreground shrink-0">
              {total ? Math.round(((m.sets || 0) / total) * 100) : 0}%
            </span>
          </li>
        ))}
      </ul>
    </Tile>
  );
}

/* ------------------------------------------------------------------ */
/*  Staking-inspired Adherence card                                    */
/* ------------------------------------------------------------------ */
function AdherenceTile({ adherence, skipCounts, accent, accent2, summary }) {
  const ink = "oklch(0.24 0.06 135)";

  return (
    <section
      className="relative flex min-w-0 flex-col overflow-hidden rounded-[26px] p-5 lg:col-start-4 lg:row-span-2 lg:row-start-2"
      style={{ background: accent, color: ink }}
    >
      <header className="flex items-center justify-between">
        <h3 className="text-[13px] font-semibold opacity-75">Соответствие плану</h3>
        <span className="flex items-center gap-1.5 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold" style={{ background: "oklch(0.24 0.06 135 / 0.12)" }}>
          <span className="size-1.5 rounded-full" style={{ background: ink }} aria-hidden />
          {adherence.volume_pct != null ? `${adherence.volume_pct}%` : "—"}
        </span>
      </header>

      {/* Volume adherence */}
      <div className="mt-5">
        <div className="flex items-baseline justify-between text-[12px] font-semibold">
          <span className="opacity-70">Объём (подходы)</span>
          <span className="font-mono tabular-nums">{adherence.volume_pct != null ? `${adherence.volume_pct}%` : "—"}</span>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full" style={{ background: "oklch(0.24 0.06 135 / 0.14)" }}>
          <div className="h-full rounded-full transition-all duration-700" style={{ width: `${Math.min(100, adherence.volume_pct || 0)}%`, background: ink }} />
        </div>
      </div>

      {/* Schedule adherence */}
      {adherence.schedule_pct != null && (
        <div className="mt-4">
          <div className="flex items-baseline justify-between text-[12px] font-semibold">
            <span className="opacity-70">Расписание</span>
            <span className="font-mono tabular-nums">{adherence.schedule_pct}%</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full" style={{ background: "oklch(0.24 0.06 135 / 0.14)" }}>
            <div className="h-full rounded-full transition-all duration-700" style={{ width: `${Math.min(100, adherence.schedule_pct)}%`, background: ink }} />
          </div>
        </div>
      )}

      {/* Tonnage deviation */}
      {adherence.tonnage_dev_pct != null && (
        <div className="mt-4 rounded-2xl p-3" style={{ background: "oklch(0.24 0.06 135 / 0.1)" }}>
          <div className="flex items-baseline justify-between text-[12px] font-semibold">
            <span className="opacity-70">Отклонение по тоннажу</span>
            <span className="font-mono tabular-nums">
              {adherence.tonnage_dev_pct >= 0 ? "+" : ""}{Math.round(adherence.tonnage_dev_pct)}%
            </span>
          </div>
        </div>
      )}

      {/* Skip chips */}
      {Object.keys(skipCounts).length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {Object.entries(SKIP_META).map(([k, meta]) => {
            const cnt = skipCounts[k] || 0;
            if (!cnt) return null;
            const Ic = meta.Icon;
            return (
              <span
                key={k}
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold"
                style={{ background: "oklch(0.24 0.06 135 / 0.12)", color: ink }}
              >
                <Ic size={11} /> {meta.label} {cnt}
              </span>
            );
          })}
        </div>
      )}

      {/* Completion rate */}
      <div className="mt-auto pt-5">
        <p className="text-[12px] font-semibold opacity-70">Выполнение плана</p>
        <p className="mt-1 font-mono text-[36px] font-semibold tabular-nums tracking-[-0.04em]">
          {summary?.completion_pct != null
            ? `${Math.round(summary.completion_pct)}%`
            : "—%"}
        </p>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/*  Gas-inspired Live block stream                                     */
/* ------------------------------------------------------------------ */
function LiveStatsTile({ accent, reduced }) {
  const seed = React.useMemo(
    () => Array.from({ length: 24 }, (_, i) => 0.35 + ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1 * 0.65),
    []
  );
  const [data, setData] = React.useState(() => seed.map((f, i) => ({ n: i, fill: f })));
  const [timeLabel, setTimeLabel] = React.useState("Сейчас");

  React.useEffect(() => {
    if (reduced) return;
    const id = window.setInterval(() => {
      setData((prev) => {
        const f = 0.3 + Math.random() * 0.7;
        return [...prev.slice(1), { n: prev[prev.length - 1].n + 1, fill: f }];
      });
    }, 3000);
    return () => window.clearInterval(id);
  }, [reduced]);

  React.useEffect(() => {
    if (reduced) return;
    const labels = ["30 сек", "1 мин", "2 мин", "5 мин", "10 мин", "30 мин", "1 ч", "2 ч"];
    let idx = 0;
    const id = window.setInterval(() => {
      idx = (idx + 1) % labels.length;
      setTimeLabel(labels[idx]);
    }, 5000);
    return () => window.clearInterval(id);
  }, [reduced]);

  const last = data[data.length - 1];

  return (
    <Tile title="Активность в реальном времени" className="sm:col-span-2 lg:col-span-2 lg:col-start-1 lg:row-start-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[22px] font-semibold tabular-nums text-foreground" style={{ color: accent }}>
            {timeLabel}
          </p>
          <p className="font-mono text-[11px] text-muted-foreground">обновление</p>
        </div>
        <p className="font-mono text-[11px] text-muted-foreground">активность</p>
      </div>
      <div className="mt-3 flex flex-1 items-end gap-[3px]" style={{ minHeight: 56 }} aria-hidden>
        {data.map((d, i) => {
          const isLast = i === data.length - 1;
          return (
            <span
              key={d.n}
              className="flex-1 rounded-[3px] transition-all duration-300"
              style={{
                height: `${d.fill * 100}%`,
                background: isLast ? accent : "hsl(var(--muted-foreground))",
                opacity: isLast ? 1 : 0.15 + (i / data.length) * 0.45,
              }}
            />
          );
        })}
      </div>
      <div className="mt-3 text-center">
        <span className="inline-flex items-center gap-2 rounded-full px-3 py-1 font-mono text-[11px] font-semibold" style={{ background: `color-mix(in oklch, ${accent} 15%, transparent)`, color: accent }}>
          <span className="size-1.5 rounded-full animate-pulse" style={{ background: accent }} />
          {timeLabel !== "Сейчас" ? `Обновлено ${timeLabel} назад` : "В реальном времени"}
        </span>
      </div>
    </Tile>
  );
}

/* ------------------------------------------------------------------ */
/*  Activity tile – recent sessions                                    */
/* ------------------------------------------------------------------ */
function RecentSessionsTile({ recent, onOpenSession, accent }) {
  const mounted = useMounted();
  if (!recent || !recent.length) return null;
  return (
    <Tile title="Последние тренировки" className="sm:col-span-2 lg:col-span-2 lg:col-start-3 lg:row-start-4">
      <ul className="-mx-2 -my-1">
        {recent.slice(0, 5).map((s, i) => (
          <li
            key={s.id}
            className={`flex items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors hover:bg-muted/50 ${onOpenSession ? "cursor-pointer" : ""}`}
            style={{
              opacity: mounted ? 1 : 0,
              transform: mounted ? "none" : "translateY(6px)",
              transition: `opacity 500ms ease ${300 + i * 70}ms, transform 500ms ${EASE} ${300 + i * 70}ms`,
            }}
            role={onOpenSession ? "button" : undefined}
            tabIndex={onOpenSession ? 0 : undefined}
            onClick={onOpenSession ? () => onOpenSession(s.id) : undefined}
            onKeyDown={onOpenSession ? (e) => { if (e.key === "Enter" || e.key === " ") onOpenSession(s.id); } : undefined}
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted" style={{ color: accent }}>
              <Dumbbell size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-foreground">{s.title || "Тренировка"}</p>
              <p className="flex items-center gap-2 truncate text-[11px] text-muted-foreground">
                <span>{fmtTon(s.tonnage)}</span>
                <span>·</span>
                <span>{fmtDur(s.duration_sec)}</span>
                {s.difficulty && <><span>·</span><span>{s.difficulty}</span></>}
              </p>
            </div>
            <div className="text-right shrink-0">
              <p className="font-mono text-[12px] tabular-nums text-muted-foreground">
                {formatShortDate(s.finished_at || s.date)}
              </p>
              {s.progress_pct != null && (
                <p className="mt-0.5 font-mono text-[11px] font-semibold" style={{ color: accent }}>
                  {s.progress_pct}%
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Tile>
  );
}

/* ------------------------------------------------------------------ */
/*  Exercise progress chart (recharts-based line)                      */
/* ------------------------------------------------------------------ */
function ExerciseProgressTile({ progress, exercises, selectedSlug, setSelectedSlug, progMetric, setProgMetric, accent }) {
  const series = progress?.series || [];
  const exList = progress?.exercises || exercises || [];
  const mounted = useMounted();

  const progColor = progMetric === "weight" ? accent : progMetric === "orm" ? "#FFDA24" : "#36C5F0";
  const progKey = progMetric === "weight" ? "top_weight" : progMetric === "orm" ? "one_rm" : "tonnage";
  const progName = progMetric === "weight" ? "Рабочий вес" : progMetric === "orm" ? "1ПМ (оценка)" : "Тоннаж";

  const maxVal = Math.max(...(series.map((s) => s[progKey] || 0)), 1);

  return (
    <Tile
      title="Прогресс упражнения"
      className="lg:col-start-3 lg:row-start-3"
      action={
        exList.length ? (
          <div className="relative inline-flex items-center">
            <select
              className="appearance-none rounded-[10px] border border-border bg-muted/50 px-3 py-1.5 pr-7 text-[11px] font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
              aria-label="Упражнение"
              value={selectedSlug || ""}
              onChange={(e) => setSelectedSlug(e.target.value)}
            >
              {exList.map((ex) => (
                <option key={ex.key} value={ex.key}>{ex.name}</option>
              ))}
            </select>
            <ChevronDown size={14} className="pointer-events-none absolute right-2 text-muted-foreground" />
          </div>
        ) : null
      }
    >
      <div className="mb-3">
        <Pills label="Метрика" value={progMetric} options={["weight", "orm", "tonnage"]} onChange={setProgMetric} />
      </div>
      {series.length ? (
        <div className="flex flex-col gap-2">
          <div className="relative" style={{ height: 160 }}>
            {/* Y axis labels */}
            <div className="absolute inset-0 flex flex-col justify-between text-[10px] text-muted-foreground font-mono pointer-events-none">
              <span>{fmtNum(maxVal)}</span>
              <span>{fmtNum(maxVal / 2)}</span>
              <span>0</span>
            </div>
            {/* Chart area */}
            <div className="ml-10 h-full relative">
              {/* Grid lines */}
              <div className="absolute inset-0 flex flex-col justify-between">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="border-t border-border/50" style={{ borderTopStyle: "dashed" }} />
                ))}
              </div>
              {/* Bars */}
              <div className="absolute inset-0 flex items-end gap-[3px] pb-0">
                {series.map((s, i) => {
                  const val = s[progKey] || 0;
                  const pct = (val / maxVal) * 100;
                  const isLast = i === series.length - 1;
                  return (
                    <div
                      key={i}
                      className="flex-1 rounded-t-[4px] min-w-0 transition-all duration-500"
                      style={{
                        height: `${Math.max(2, pct)}%`,
                        background: isLast ? progColor : `color-mix(in oklch, ${progColor} ${30 + (pct / 100) * 70}%, hsl(var(--muted)))`,
                        opacity: 0.5 + (val / maxVal) * 0.5,
                      }}
                      title={`${s.label || ""}: ${fmtNum(val)} кг`}
                    />
                  );
                })}
              </div>
            </div>
          </div>
          <div className="flex justify-between font-mono text-[10px] text-muted-foreground">
            <span>{series[0]?.label || ""}</span>
            <span className="text-foreground">{series[series.length - 1]?.label || ""}</span>
          </div>
        </div>
      ) : (
        <p className="py-10 text-center text-[13px] text-muted-foreground">Нет выполненных подходов</p>
      )}
    </Tile>
  );
}

/* ------------------------------------------------------------------ */
/*  Cardio section — CellColumnTrend chart + compliance + mini KPI    */
/* ------------------------------------------------------------------ */
function CardioSection({ cardioData, accent, reduced }) {
  const mounted = useMounted();

  // Build metrics for CellColumnTrend (called before early return to satisfy React hooks ordering)
  const types = useMemo(() => {
    if (!cardioData) return [];
    return Object.entries(cardioData.by_type || {}).sort((a, b) => b[1].minutes - a[1].minutes);
  }, [cardioData]);

  const typeNames = useMemo(() => {
    const typeLabels = cardioData?.type_labels || {};
    return types.map(([key]) => typeLabels[key] || key);
  }, [types, cardioData?.type_labels]);

  const cardioMetrics = useMemo(() => {
    if (!types.length) return [];
    const buildMetric = (key, label, format, higherIsBetter = true) => {
      const values = types.map(([, v]) => {
        const raw = key === "minutes" ? (v.minutes || 0) : key === "sessions" ? (v.sessions || 0) : key === "km" ? (v.km || 0) : (v.kcal || 0);
        return Math.round(raw * 10) / 10;
      });
      const total = values.reduce((s, x) => s + x, 0);
      const first = values[0] || 1;
      const delta = ((total / values.length) / first - 1) * 100;
      return {
        key,
        label,
        values,
        summary: format(total, true),
        delta: Math.round(delta * 10) / 10,
        higherIsBetter,
        format: (n) => format(n, false),
      };
    };
    const fmtMin = (n, isSum) => (n >= 60 && isSum ? `${(n / 60).toFixed(1)} ч` : `${Math.round(n)} мин`);
    const fmtSes = (n) => `${Math.round(n)}`;
    const fmtKm = (n) => `${n.toFixed(1)} км`;
    const fmtKcal = (n) => `${Math.round(n)} ккал`;
    return [
      buildMetric("minutes", "Минуты", fmtMin),
      buildMetric("sessions", "Сессии", fmtSes),
      buildMetric("km", "Дистанция", fmtKm),
      buildMetric("kcal", "Калории", fmtKcal),
    ];
  }, [types]);

  const ticks = useMemo(() => {
    if (typeNames.length <= 4) return typeNames;
    const step = Math.max(1, Math.floor(typeNames.length / 4));
    return typeNames.filter((_, i) => i % step === 0 || i === typeNames.length - 1);
  }, [typeNames]);

  // Early return after all hooks
  if (!cardioData) return null;

  const pct = cardioData.weekly_target
    ? Math.min(100, Math.round(((cardioData.weekly_minutes || 0) / cardioData.weekly_target) * 100))
    : null;
  const typeLabels = cardioData.type_labels || {};
  const capitalise = (s) => (s || "").charAt(0).toUpperCase() + (s || "").slice(1);

  return (
    <Tile title="Кардио" className="lg:col-start-4 lg:row-start-4">
      {/* Weekly target bar */}
      {pct != null && (
        <div
          className="flex items-center justify-between rounded-2xl px-4 py-3"
          style={{ background: `color-mix(in oklch, ${accent} 10%, transparent)`, border: `1px solid color-mix(in oklch, ${accent} 25%, transparent)` }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Activity size={18} style={{ color: accent }} />
            <span className="text-[12px] text-muted-foreground">Норма недели</span>
          </div>
          <div className="flex items-center gap-3">
            <div className="h-2 w-20 overflow-hidden rounded-full bg-muted flex-shrink-0">
              <div className="h-full rounded-full transition-all duration-700" style={{ width: `${pct}%`, background: accent }} />
            </div>
            <span className="font-mono text-[13px] font-semibold tabular-nums shrink-0" style={{ color: accent }}>
              {cardioData.weekly_minutes || 0} / {cardioData.weekly_target} мин
              {pct >= 100 ? " ✓" : ""}
            </span>
          </div>
        </div>
      )}

      {/* CellColumnTrend chart */}
      {cardioMetrics.length > 0 && (
        <CellColumnTrend
          title="Кардио по типам"
          caption={`${cardioData.sessions || 0} сессий · ${cardioData.minutes || 0} мин · ${cardioData.km || 0} км`}
          metrics={cardioMetrics}
          labels={typeNames}
          ticks={typeNames}
          rows={6}
          accent={accent}
          dark={true}
        />
      )}

      {/* Mini KPI row */}
      <div className="grid grid-cols-4 gap-2">
        {[
          ["минут", cardioData.minutes || 0, "min"],
          ["сессий", cardioData.sessions || 0, "ses"],
          ["км", cardioData.km || 0, "km"],
          ["ккал", cardioData.kcal || 0, "kcal"],
        ].map(([label, value], i) => (
          <div
            key={label}
            className="flex flex-col items-center gap-1 rounded-xl bg-muted/20 p-3 text-center transition-all"
            style={{
              opacity: mounted ? 1 : 0,
              transform: mounted ? "none" : "translateY(8px)",
              transition: `opacity 400ms ease ${200 + i * 60}ms, transform 400ms ${EASE} ${200 + i * 60}ms`,
            }}
          >
            <span className="font-mono text-[18px] font-bold tabular-nums text-foreground">
              {typeof value === "number" && value >= 1000
                ? (value / 1000).toFixed(1) + "k"
                : Math.round(value)}
            </span>
            <span className="text-[10px] text-muted-foreground">{label}</span>
          </div>
        ))}
      </div>

      {/* Type breakdown chips */}
      {types.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-1">
          {types.map(([key, v]) => (
            <span
              key={key}
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[10px] font-semibold bg-muted/20 text-muted-foreground"
            >
              <span className="size-1.5 rounded-full" style={{ background: accent }} aria-hidden />
              {capitalise(typeLabels[key] || key)} {Math.round(v.minutes || 0)} мин
            </span>
          ))}
        </div>
      )}
    </Tile>
  );
}

/* ------------------------------------------------------------------ */
/*  Section error boundary                                             */
/* ------------------------------------------------------------------ */
class StatsErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <section className="rounded-[26px] border border-destructive/30 bg-card p-4" style={{ marginTop: 12 }}>
          <p className="text-[13px] text-destructive">
            Не удалось загрузить блок. {this.state.error.message}
          </p>
          <button
            className="mt-2 rounded-full bg-foreground px-3 py-1 text-[12px] font-semibold text-background"
            onClick={() => this.setState({ error: null })}
          >
            Повторить
          </button>
        </section>
      );
    }
    return this.props.children;
  }
}

/* ------------------------------------------------------------------ */
/*  Main StatsView – completely redesigned with Web3Bento aesthetic   */
/* ------------------------------------------------------------------ */
function StatsView({
  name, avatar, subtitle, onBack, onOpenSession,
  fetchPlanId, fetchDetailed, fetchProgress, fetchMuscleMap, fetchCardio,
  telegramId, coachId,
}) {
  const [scope, setScope] = useState("plan");
  const [planId, setPlanId] = useState(undefined);
  const [period, setPeriod] = useState(DEFAULT_PERIOD);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [progress, setProgress] = useState(null);
  const [selectedSlug, setSelectedSlug] = useState(null);
  const [dynTab, setDynTab] = useState("tonnage");
  const [progMetric, setProgMetric] = useState("weight");
  const [cardioData, setCardioData] = useState(null);

  // Обе страницы статистики (своя и тренерская) рисуют этот вид, а сами до
  // него успевают вернуть null — поэтому режим объявляем здесь, в начале вида.
  useNavRouteMode(NAV_MODES.ALWAYS);

  const reduced = useReducedMotion();

  const accent = "oklch(0.72 0.18 40)";
  const accent2 = "oklch(0.65 0.15 290)";

  useEffect(() => {
    let alive = true;
    fetchPlanId()
      .then((id) => alive && setPlanId(id || null))
      .catch(() => alive && setPlanId(null));
    return () => { alive = false; };
  }, [fetchPlanId]);

  const planParams = useMemo(
    () => ({ period, ...(scope === "plan" && planId ? { plan_id: planId } : {}) }),
    [period, scope, planId]
  );

  useEffect(() => {
    if (planId === undefined) return;
    let alive = true;
    setLoading(true);
    setLoadError(false);
    fetchDetailed(planParams)
      .then((d) => { if (alive) setData(d); })
      .catch(() => { if (alive) setLoadError(true); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [planId, planParams, period, fetchDetailed, retryNonce]);

  useEffect(() => {
    if (planId === undefined) return;
    let alive = true;
    const params = { ...planParams };
    if (selectedSlug) params.slug = selectedSlug;
    fetchProgress(params)
      .then((p) => {
        if (!alive) return;
        setProgress(p);
        if (!selectedSlug && p?.slug) setSelectedSlug(p.slug);
      })
      .catch(() => { if (alive) setProgress(null); });
    return () => { alive = false; };
  }, [planId, planParams, selectedSlug, period, fetchProgress]);

  // Fetch cardio separately
  useEffect(() => {
    if (!fetchCardio) return;
    let alive = true;
    fetchCardio({ period })
      .then((d) => { if (alive) setCardioData(d); })
      .catch(() => { if (alive) setCardioData(null); });
    return () => { alive = false; };
  }, [period, fetchCardio]);

  const summary = data?.summary || {};
  const empty = !loading && (!data || (summary.total_workouts || 0) === 0);
  const byMicro = scope === "plan" && !!planId;

  const tonnage = data?.granularity === "day" ? (data?.tonnage_series || []) : (data?.tonnage_by_week || []);
  const frequency = data?.granularity === "day" ? (data?.frequency_series || []) : (data?.frequency_by_week || []);
  const muscles = data?.muscle_distribution || [];
  const orm = data?.one_rep_max_est || [];
  const adherence = data?.adherence || {};
  const skipCounts = data?.skip_counts || {};
  const recent = data?.recent_sessions || [];
  const series = progress?.series || [];
  const exercises = progress?.exercises || [];

  return (
    <div className="stats-page" data-testid="stats-page">
      {/* Ambient glow */}
      <div className="stats-ambient" aria-hidden="true" style={{ background: `radial-gradient(circle, ${accent}22, transparent 70%)` }} />

      {/* Header */}
      <header className="stats-header">
        <button type="button" className="stats-back" onClick={onBack} aria-label="Назад" data-testid="stats-back">
          <ArrowLeft size={22} />
        </button>
        <div className="stats-head-id">
          <span className="stats-head-ava-ring" style={{ background: `linear-gradient(-34deg, ${accent}, ${accent2})` }}>
            <img className="stats-head-ava" src={avatar || avatarFallback(name)} alt={name} />
          </span>
          <div className="stats-head-text">
            <h1 className="stats-title">{name}</h1>
            <span className="stats-subtitle">{subtitle}</span>
          </div>
        </div>
      </header>

      {/* Scope + Period toggle */}
      <div className="flex gap-2 mb-4 flex-wrap">
        {planId ? (
          <div className="flex gap-1 rounded-full border border-border bg-card p-0.5">
            <button
              type="button"
              aria-pressed={scope === "plan"}
              className={`rounded-full px-3 py-1.5 text-[11px] font-semibold transition-all ${
                scope === "plan" ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => switchScope("plan")}
            >
              По плану
            </button>
            <button
              type="button"
              aria-pressed={scope === "all"}
              className={`rounded-full px-3 py-1.5 text-[11px] font-semibold transition-all ${
                scope === "all" ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => switchScope("all")}
            >
              Все упражнения
            </button>
          </div>
        ) : null}
        <div className="flex gap-1 rounded-full border border-border bg-card p-0.5 flex-wrap" data-testid="stats-period-switch">
          {PERIODS.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={period === p.key}
              className={`rounded-full px-2.5 py-1.5 text-[10px] font-semibold transition-all ${
                period === p.key ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => setPeriod(p.key)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {loading && !data ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-40 animate-pulse rounded-[26px] bg-card border border-border" />
          ))}
        </div>
      ) : loadError && !data ? (
        <div className="flex flex-col items-center gap-4 py-20 text-center">
          <div className="flex size-16 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <XCircle size={28} />
          </div>
          <p className="text-[16px] font-bold text-foreground">Не удалось загрузить статистику</p>
          <p className="text-[13px] text-muted-foreground">Проверь подключение и попробуй ещё раз.</p>
          <button
            className="rounded-full bg-foreground px-4 py-2 text-[13px] font-semibold text-background"
            onClick={() => setRetryNonce((n) => n + 1)}
          >
            Повторить
          </button>
        </div>
      ) : empty ? (
        <div className="flex flex-col items-center gap-4 py-20 text-center" data-testid="stats-empty">
          <div className="flex size-16 items-center justify-center rounded-full" style={{ background: `${accent}22`, color: accent }}>
            <Activity size={28} />
          </div>
          {period === "all" ? (
            <>
              <p className="text-[16px] font-bold text-foreground">Пока нет силовых тренировок</p>
              <p className="text-[13px] text-muted-foreground max-w-xs">После первой тренировки появятся тоннаж, прогресс и графики.</p>
            </>
          ) : (
            <>
              <p className="text-[16px] font-bold text-foreground">
                {scope === "plan"
                  ? "По этому плану тренировок за период нет"
                  : `За период «${PERIOD_MAP[period] || period}» тренировок нет`}
              </p>
              <p className="text-[13px] text-muted-foreground max-w-xs">
                {scope === "plan"
                  ? "Тренировки вне плана (дневник) сюда не входят. Покажи все тренировки клиента за всё время."
                  : "Возможно, тренировки были раньше. Покажи статистику за всё время."}
              </p>
              <button
                type="button"
                className="rounded-full bg-foreground px-4 py-2 text-[13px] font-semibold text-background"
                // «За всё время» должно расширять ОБА фильтра: и период, и
                // принадлежность к плану. Иначе кнопка ведёт в тупик: в режиме
                // «По плану» тренировки, сделанные вне плана (дневник), не
                // попадут в выдачу ни при каком периоде и экран останется пустым.
                onClick={() => {
                  setPeriod("all");
                  if (scope === "plan") switchScope("all");
                }}
                data-testid="stats-empty-show-all"
              >
                Показать за всё время
              </button>
            </>
          )}
        </div>
      ) : (
        <>
          {/* ===== Bento Grid Layout ===== */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 pb-8">
            {/* Hero */}
            <HeroTile
              name={name}
              avatar={avatar}
              subtitle={data?.plan_name && byMicro ? data.plan_name : subtitle}
              summary={summary}
              tonnage={tonnage}
              accent={accent}
              accent2={accent2}
              reduced={reduced}
            />

            {/* KPI row */}
            <KpiRow summary={summary} byMicro={byMicro} accent={accent} />

            {/* ORM cards */}
            <OrmCards orm={orm} accent={accent} />

            {/* Dynamic chart (tonnage/frequency) */}
            <DynamicChart
              tonnage={tonnage}
              frequency={frequency}
              dynTab={dynTab}
              setDynTab={setDynTab}
              accent={accent}
            />

            {/* Muscle allocation */}
            <AllocationTile muscles={muscles} accent={accent} accent2={accent2} />

            {/* Adherence (staking-inspired) */}
            <AdherenceTile
              adherence={adherence}
              skipCounts={skipCounts}
              accent={accent}
              accent2={accent2}
              summary={summary}
            />

            {/* Exercise progress */}
            <ExerciseProgressTile
              progress={progress}
              exercises={exercises}
              selectedSlug={selectedSlug}
              setSelectedSlug={setSelectedSlug}
              progMetric={progMetric}
              setProgMetric={setProgMetric}
              accent={accent}
            />

            {/* Live activity */}
            <LiveStatsTile accent={accent} reduced={reduced} />

            {/* Recent sessions */}
            <RecentSessionsTile recent={recent} onOpenSession={onOpenSession} accent={accent} />

            {/* Cardio */}
            {cardioData && <CardioSection cardioData={cardioData} accent={accent} reduced={reduced} />}
          </div>
        </>
      )}
    </div>
  );

  function switchScope(s) {
    if (s === scope) return;
    setScope(s);
    setSelectedSlug(null);
    setProgress(null);
  }
}

function formatShortDate(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "short" });
  } catch (e) {
    return "";
  }
}

/* ------------------------------------------------------------------ */
/*  Exports                                                            */
/* ------------------------------------------------------------------ */

export function StatsPage() {
  const { user, avatarUrl } = useUser();
  const navigate = useNavigate();
  const tg = user?.telegram_id;
  useBackButton(true, () => navigate(-1));

  const fetchPlanId = useCallback(() => getActivePlan(tg).then((p) => p?.id), [tg]);
  const fetchDetailed = useCallback((params) => getDetailedStats(tg, params), [tg]);
  const fetchProgress = useCallback((params) => getExerciseProgress(tg, params), [tg]);
  const fetchMuscleMap = useCallback((params) => getMuscleMap(tg, params), [tg]);
  const fetchCardio = useCallback((params) => getCardioStats(tg, params), [tg]);

  if (!tg) return null;
  return (
    <StatsView
      name={user?.first_name || "Моя статистика"}
      avatar={avatarUrl}
      subtitle="Моя статистика"
      onOpenSession={(id) => navigate(`/stats/session/${id}`)}
      onBack={() => navigate(-1)}
      fetchPlanId={fetchPlanId}
      fetchDetailed={fetchDetailed}
      fetchProgress={fetchProgress}
      fetchMuscleMap={fetchMuscleMap}
      fetchCardio={fetchCardio}
      telegramId={tg}
      coachId={null}
    />
  );
}

export function CoachClientStatsPage() {
  const { athleteId } = useParams();
  const aid = Number(athleteId);
  const { user } = useUser();
  const coachId = user?.telegram_id;
  const navigate = useNavigate();
  const [athlete, setAthlete] = useState(null);
  useBackButton(true, () => navigate(`/coach/${aid}`));

  useEffect(() => {
    let alive = true;
    getUserById(aid).then((u) => alive && setAthlete(u)).catch(() => {});
    return () => { alive = false; };
  }, [aid]);

  const fetchPlanId = useCallback(
    () => getCoachClientPlan(coachId, aid).then((p) => p?.id),
    [coachId, aid]
  );
  const fetchDetailed = useCallback(
    (params) => getCoachClientStats(coachId, aid, params),
    [coachId, aid]
  );
  const fetchProgress = useCallback(
    (params) => getCoachClientExerciseProgress(coachId, aid, params),
    [coachId, aid]
  );
  const fetchMuscleMap = useCallback(
    (params) => getCoachClientMuscleMap(coachId, aid, params),
    [coachId, aid]
  );
  const fetchCardio = useCallback(
    (params) => getCardioStats(aid, params),
    [aid]
  );

  if (!coachId || !aid) return null;
  return (
    <StatsView
      name={athlete?.first_name || "Подопечный"}
      avatar={athlete?.picture}
      subtitle="Статистика подопечного"
      onBack={() => navigate(`/coach/${aid}`)}
      onOpenSession={(id) => navigate(`/stats/session/${id}`)}
      fetchPlanId={fetchPlanId}
      fetchDetailed={fetchDetailed}
      fetchProgress={fetchProgress}
      fetchMuscleMap={fetchMuscleMap}
      fetchCardio={fetchCardio}
      telegramId={aid}
      coachId={coachId}
    />
  );
}

export default StatsPage;
