/**
 * ИИ-Оракул — блоки ответа и панели, которые показываются И в чате, И в
 * кабинете тренера. Один компонент — одно место правки.
 */
import React, { useState } from "react";
import {
  Sparkles, TrendingUp, ChevronDown, CheckCircle2, Pause, Play, Zap,
  Radio, Clock, Check, Plus, Layers, Loader2, Wand2,
} from "@/lib/tabler-icons";
import {
  fmtNum, fmtWeight, fmtDay, fmtShort, agoText, plural, pluralN, fmtTonnage, LETTER_COLOR,
} from "./format";

/* ---------- ответ Оракула: текст с привязкой фактов ---------- */
export function AnswerText({ text, cited = [], citeIndex }) {
  if (!text) return null;
  const citedSet = new Set(cited);
  // Служебные метки улик (F1, F2) пользователю ничего не говорят, поэтому
  // рисуем аккуратный надстрочный номер, который сходится с нумерацией в
  // списке источников («Источники · 5 фактов»).
  const idx = citeIndex || Object.fromEntries(cited.map((id, i) => [id, i + 1]));
  // Режем на предложения, но НЕ внутри чисел и дат: «03.11.2026» и «167,5»
  // иначе распадались на отдельные абзацы («03.», «11.», «2026»).
  const chunks = text.split(/(?<=[.!?])\s+(?=[А-ЯЁA-Z«"(\d])|\n+/) || [text];
  return (
    <div className="orc-answer-text">
      {chunks.map((chunk, i) => {
        const refs = [...new Set((chunk.match(/\bF\d+\b/g) || []).filter((r) => citedSet.has(r)))];
        const clean = chunk.replace(/\bF\d+\b/g, "").replace(/\s{2,}/g, " ").trim();
        if (!clean) return null;
        return (
          <p key={i}>
            {clean}
            {refs.length > 0 && (
              <span className="orc-refs">
                {refs.map((r) => (
                  <sup key={r} className="orc-ref" title={`Источник ${idx[r] || ""}`}>
                    {idx[r] || ""}
                  </sup>
                ))}
              </span>
            )}
          </p>
        );
      })}
    </div>
  );
}

/* ---------- KPI-плитки ---------- */

export function StatTile({ label, value, hint, accent }) {
  return (
    <div className={`orc-tile ${accent ? "accent" : ""}`}>
      <div className="orc-tile-value">{value}</div>
      <div className="orc-tile-label">{label}</div>
      {hint ? <div className="orc-tile-hint">{hint}</div> : null}
    </div>
  );
}

export function Highlights({ items = [] }) {
  if (!items.length) return null;
  return (
    <div className="orc-highlights">
      {items.map((h, i) => (
        <StatTile key={i} label={h.label} value={h.value} hint={h.hint} />
      ))}
    </div>
  );
}

/* ---------- график прогресса ---------- */

export function ProgressChart({ points = [], compact = false }) {
  const [expanded, setExpanded] = React.useState(!compact);
  if (!points || points.length < 2) return null;

  const W = 300, H = 132, PAD = { t: 18, r: 12, b: 22, l: 40 };
  const iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b;

  const all1RM = points.map((p) => p.one_rm || p.weight);
  const allW = points.map((p) => p.weight);
  const lo = Math.min(...all1RM, ...allW) * 0.92;
  const hi = Math.max(...all1RM, ...allW) * 1.06;
  const span = hi - lo || 1;

  const yPos = (v) => PAD.t + ih - ((v - lo) / span) * ih;
  const xPos = (i) => PAD.l + (i / (points.length - 1)) * iw;

  const lineW = points.map((p, i) => `${xPos(i)},${yPos(p.weight)}`).join(" ");
  const line1 = points.map((p, i) => `${xPos(i)},${yPos(p.one_rm || p.weight)}`).join(" ");
  const area1 = `${PAD.l},${H - PAD.b} ${line1} ${xPos(points.length - 1)},${H - PAD.b} Z`;

  const maxIdx = all1RM.reduce((b, v, i, a) => (v > a[b] ? i : b), 0);

  const ticks = [];
  const step = Math.max(1, Math.round((hi - lo) / 4));
  for (let v = Math.ceil(lo / step) * step; v <= hi + 0.01; v += step) {
    ticks.push(Math.round(v));
  }

  const first = points[0];
  const last = points[points.length - 1];
  const delta = (last.weight || 0) - (first.weight || 0);

  return (
    <div className="orc-chart-wrap" data-testid="oracle-progress-chart">
      <button
        type="button"
        className="orc-chart-toggle"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <TrendingUp size={14} />
        <span className="orc-chart-toggle-label">
          {first.label}–{last.label}
        </span>
        <span className={`orc-chart-delta ${delta > 0 ? "up" : delta < 0 ? "down" : ""}`}>
          {delta > 0 ? "+" : ""}{fmtNum(delta)} кг
        </span>
        <ChevronDown size={14} className={`orc-chart-chevron ${expanded ? "open" : ""}`} />
      </button>

      {expanded && (
        <div className="orc-chart-body">
          <svg viewBox={`0 0 ${W} ${H}`} className="orc-chart-svg" role="img"
               aria-label={`Прогресс: от ${first.weight} кг до ${last.weight} кг`}>
            <defs>
              <linearGradient id="orc-1rm-grad" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#FF8A24" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#FF8A24" stopOpacity="0" />
              </linearGradient>
            </defs>

            {ticks.map((v) => (
              <g key={v}>
                <line x1={PAD.l} x2={W - PAD.r} y1={yPos(v)} y2={yPos(v)}
                      stroke="rgba(255,255,255,0.06)" strokeWidth={1} />
                <text x={PAD.l - 6} y={yPos(v) + 3.5} textAnchor="end"
                      fill="#8a8a8a" fontSize={9} fontFamily="monospace">
                  {v}
                </text>
              </g>
            ))}

            {[0, maxIdx, points.length - 1].filter((v, i, a) => a.indexOf(v) === i).map((i) => (
              <text key={i} x={xPos(i)} y={H - 5} textAnchor="middle"
                    fill="#6b6b6b" fontSize={9} fontFamily="monospace">
                {points[i].label}
              </text>
            ))}

            <path d={area1} fill="url(#orc-1rm-grad)" />
            <polyline points={line1} fill="none" stroke="#FF8A24" strokeWidth={1.8}
                      strokeLinecap="round" strokeLinejoin="round" opacity={0.85} />
            <polyline points={lineW} fill="none" stroke="#4FC3F7" strokeWidth={2.2}
                      strokeLinecap="round" strokeLinejoin="round" />

            {points.map((p, i) => (
              <circle key={i} cx={xPos(i)} cy={yPos(p.weight)} r={i === points.length - 1 ? 3.4 : 2.4}
                      fill={i === maxIdx ? "#FF8A24" : "#4FC3F7"}
                      stroke="#1c1c1c" strokeWidth={1.2} />
            ))}

            {maxIdx >= 0 && (
              <text x={xPos(maxIdx)} y={yPos(points[maxIdx].one_rm || points[maxIdx].weight) - 8}
                    textAnchor="middle" fontSize={11} fill="#FFD24A">★</text>
            )}
          </svg>

          <div className="orc-chart-legend">
            <span className="orc-chart-legend-item">
              <i className="orc-chart-line orc-chart-line-w" /> рабочий вес
            </span>
            <span className="orc-chart-legend-item">
              <i className="orc-chart-line orc-chart-line-1rm" /> оценка 1ПМ
            </span>
      </div>
        </div>
      )}
    </div>
  );
}

/* ---------- карточки раскладки ---------- */

export function WorkoutCards({ cards = [] }) {
  // Раскрываем только первую карточку: в ответе про текущую тренировку их
  // бывает 6, и все раскрытыми превращались в простыню на три экрана.
  const [open, setOpen] = useState(() => cards.map((_, i) => i === 0));
  if (!cards.length) return null;
  return (
    <div className="orc-workout-cards" data-testid="oracle-workout-cards">
      {cards.map((card, i) => {
        const isOpen = open[i] !== false;
        const statusMeta = card.status === "done" ? { color: "#3BD16F", label: "Выполнено" }
          : card.status === "skipped" ? { color: "#FF5A5A", label: "Пропущено" }
          : card.status === "in_progress" ? { color: "#FFB020", label: "В процессе" }
          : card.status === "record_attempt" ? { color: "#FF8A24", label: "Попытка рекорда" }
          : card.status === "proposal" ? { color: "#6ccb96", label: "Раскладка" }
          : { color: "#FFC83F", label: "Запланировано" };
        return (
          <div className={`ex-card ${isOpen ? "ex-card-active" : ""}`} key={i}
               data-testid={`oracle-workout-card-${i}`}>
            <button type="button" className="ex-head" onClick={() => {
              // Раскрываем одну карточку за раз: иначе в списке из 6 позиций
              // экран уходил на 3–4 прокрутки.
              setOpen((p) => p.map((v, idx) => (idx === i ? !v : false)));
            }}
              aria-expanded={isOpen}>
              <span className="ex-head-left">
                <span className="ex-name">{card.title}</span>
                <span className="ex-status-line">
                  <span className="ex-status" style={{ color: statusMeta.color }}>● {statusMeta.label}</span>
                  {card.subtitle ? <span className="ex-status-plan">{card.subtitle}</span> : null}
                </span>
              </span>
              <ChevronDown size={22} className={`ex-chevron ${isOpen ? "open" : ""}`} />
            </button>
            {isOpen ? (
              <div className="ex-body">
                <div className="ex-plan">
                  <div className="ex-plan-label">План:</div>
                  {(card.sets_scheme || []).map((row, j) => (
                    <div className="ex-plan-row" key={j}>
                      {/* Пробел перед «кг» обязателен: «70кг» и «102,5кг»
                          в узкой строке сливались с тире и читались как
                          машинная склейка. */}
                      {row.weight !== null && row.weight !== undefined ? (
                        <span className="ex-plan-weight">{fmtNum(row.weight)} кг</span>
                      ) : (
                        <span className="ex-plan-weight ex-plan-tbd">—</span>
                      )}
                      {/* Порядок «подходы × повторы» — как во всём
                          приложении. Разделитель «·» вместо тире: раньше
                          строка «70 кг — 1×5» читалась как вычитание. */}
                      <span className="ex-plan-dash">·</span>
                      <span className="ex-plan-scheme">{row.sets} × {row.reps}</span>
                      {row.percent_1rm !== null && row.percent_1rm !== undefined ? (
                        <span className="ex-plan-pctwrap">
                          <span className="ex-plan-bar" />
                          <span className="ex-plan-pct">{row.percent_1rm}%</span>
                        </span>
                      ) : null}
                      {row.note ? <span className="orc-card-note">— {row.note}</span> : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/* ---------- баланс групп мышц ---------- */

export function BalanceBar({ rows = [] }) {
  const active = rows.filter((r) => r.sets > 0 || r.status !== "ok");
  if (!active.length) return null;
  // Шкала растянута до 150% цели: иначе перегруз упирается в 100% и
  // «18/14» с «21/12» выглядят одинаково. Засечка — сам ориентир.
  const SCALE = 1.5;
  const targetLeft = (1 / SCALE) * 100;
  return (
    <div className="orc-balance" data-testid="oracle-balance">
      {rows.map((r) => {
        const ratio = r.ratio != null ? r.ratio : (r.target ? r.per_week / r.target : 0);
        const pct = r.target ? Math.round((r.per_week / r.target) * 100) : 0;
        const w = Math.max(r.sets ? 3 : 0, Math.min(100, (ratio / SCALE) * 100));
        return (
          <div className="orc-balance-row" key={r.letter}>
            {/* Однобуквенные группы (Н/Г/С) без расшифровки — шифр для
                новичка. В карточке ответа места хватает на полное название. */}
            <span
              className="orc-balance-letter"
              title={`${r.name}: ${fmtNum(r.per_week)} из ${r.target} подходов в неделю`}
            >
              <i className="orc-balance-dot" style={{ background: LETTER_COLOR[r.letter] }} />
              {r.name || r.letter}
            </span>
            <div
              className="orc-balance-track"
              style={{
                // Ориентир рисуем фоном дорожки: он не клипается overflow'ом
                // и виден даже на пустой полосе (0 подходов).
                background: `linear-gradient(to right, transparent ${targetLeft - 0.6}%,`
                  + ` rgba(255,255,255,0.65) ${targetLeft - 0.6}%,`
                  + ` rgba(255,255,255,0.65) ${targetLeft + 0.6}%,`
                  + ` transparent ${targetLeft + 0.6}%), rgba(255,255,255,0.07)`,
              }}
            >
              <div
                className={`orc-balance-fill ${r.status}`}
                style={{
                  width: `${w}%`,
                  background: r.status === "low" ? "#FFB020"
                    : r.status === "high" ? "#FF6B6B" : LETTER_COLOR[r.letter],
                }}
              />
              {/* Засечка поверх заливки: иначе на заполненных дорожках
                  ориентир не виден и «129%» не с чем сравнить. */}
              <span className="orc-balance-tick" style={{ left: `${targetLeft}%` }} />
            </div>
            <span className="orc-balance-num">{fmtNum(r.per_week)}</span>
            <span className="orc-balance-target">из {r.target}</span>
            <span className={`orc-balance-pct ${r.status}`}>{pct}%</span>
          </div>
        );
      })}
      {/* Легенда со свотчами: словами «жёлтый/красный» на тёмном фоне
          пользоваться невозможно, а цвет полосы объяснялся только ими. */}
      <div className="orc-balance-legend">
        <span className="orc-balance-key">
          <i className="orc-balance-key-dot ok" /> цель
        </span>
        <span className="orc-balance-key">
          <i className="orc-balance-key-dot low" /> недобор
        </span>
        <span className="orc-balance-key">
          <i className="orc-balance-key-dot high" /> перебор
        </span>
        <span className="orc-balance-key">
          <i className="orc-balance-key-tick" /> недельный ориентир
        </span>
      </div>
    </div>
  );
}

/* ---------- недельный график ---------- */

export function WeekBars({ weeks = [] }) {
  if (!weeks.length) return null;
  const max = Math.max(1, ...weeks.map((w) => w.sets));
  const total = weeks.reduce((a, w) => a + (w.sets || 0), 0);
  if (!total) {
    return <div className="orc-empty-note">За последние 6 недель подходов не было.</div>;
  }
  return (
    <>
      <div className="orc-weeks" data-testid="oracle-weeks">
        {weeks.map((w, i) => (
          <div className="orc-week" key={w.start || i}>
            <div className="orc-week-bar-wrap">
              <div
                className={`orc-week-bar ${w.current ? "current" : ""} ${w.sets === 0 ? "empty" : ""}`}
                style={{ height: `${w.sets ? Math.max(6, (w.sets / max) * 100) : 3}%` }}
                title={`${pluralN(w.sets, "подход", "подхода", "подходов")} · ${fmtTonnage(w.tonnage)}`}
              />
            </div>
            <span className="orc-week-label">{w.label}</span>
            <span className="orc-week-sets">{w.sets || "—"}</span>
          </div>
        ))}
      </div>
      <div className="orc-balance-legend">
        подходы за неделю · текущая неделя — оранжевая
      </div>
    </>
  );
}

/* ---------- строка живой тренировки ---------- */

export function LivePanel({ live, answerId, onApply, applying }) {
  if (!live) return null;
  const pct = Math.min(100, Math.max(0, live.progress || 0));
  const next = live.next;
  return (
    <section className={`orc-live ${live.paused ? "paused" : ""}`} data-testid="oracle-live-panel">
      <div className="orc-live-head">
        <span className="orc-live-badge">
          <Radio size={13} /> {live.paused ? "Пауза" : "Идёт тренировка"}
        </span>
        <span className="orc-live-title">{live.title}</span>
        {live.elapsed_min !== null && live.elapsed_min !== undefined && (
          <span className="orc-live-timer">
            <Clock size={13} /> {live.elapsed_min} мин
          </span>
        )}
      </div>

      <div className="orc-live-progress">
        <div className="orc-live-progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="orc-live-meta">
        <span>{live.sets_done} / {live.sets_planned} {plural(live.sets_planned, "подход", "подхода", "подходов")}</span>
        <span>{fmtTonnage(live.tonnage)}</span>
        <span>{live.remaining_exercises} упр. осталось</span>
        {live.estimated_remaining_min !== null && live.estimated_remaining_min !== undefined && (
          <span className="orc-live-rest">≈{live.estimated_remaining_min} мин</span>
        )}
      </div>

      {next && (
        <div className="orc-live-next">
          <div className="orc-live-next-label">
            <Zap size={14} /> Следующий подход
          </div>
          <div className="orc-live-next-main">
            <span className="orc-live-next-ex">{next.name}</span>
            {next.set_number && <span className="orc-live-next-n">#{next.set_number}</span>}
          </div>
          <div className="orc-live-next-weight">
            {next.weight ? fmtWeight(next.weight) : "—"}
            {next.reps ? <span className="orc-live-next-reps">× {next.reps}</span> : null}
            {next.percent_1rm ? <span className="orc-live-next-pct">{fmtNum(next.percent_1rm)}%</span> : null}
          </div>
          <div className="orc-live-next-src">
            источник: {next.source}
            {next.rest_seconds ? ` · отдых ${next.rest_seconds} с` : ""}
            {next.prev ? ` · прошлый раз ${fmtWeight(next.prev.weight)} × ${next.prev.reps}` : ""}
          </div>
          <div className="orc-live-next-actions">
            <button
              className="orc-btn primary"
              disabled={!!applying || !answerId || next.set_index === null || next.set_index === undefined}
              onClick={() => onApply({
                kind: "session_mark_set_done",
                title: `Отметить подход ${next.set_number || ""}`,
                why: `${next.name}`,
                params: { order: next.order, set_index: next.set_index },
              })}
            >
              {applying === "session_mark_set_done"
                ? <Loader2 size={15} className="spin" />
                : <CheckCircle2 size={15} />}
              Отметить выполненным
            </button>
            <button
              className="orc-btn"
              disabled={!!applying || !answerId}
              onClick={() => onApply({
                kind: "session_pause",
                title: live.paused ? "Продолжить тренировку" : "Поставить на паузу",
                why: live.paused ? "Вернуться к тренировке" : "Короткий перерыв",
                params: {},
              })}
            >
              {live.paused ? <Play size={15} /> : <Pause size={15} />}
              {live.paused ? "Продолжить" : "Пауза"}
            </button>
          </div>
        </div>
      )}

      <div className="orc-live-exs">
        {live.exercises.map((ex, i) => (
          <div className={`orc-live-ex ${ex.status}`} key={i}>
            <span className="orc-live-ex-letter" style={{ color: LETTER_COLOR[ex.letter] || "#888" }}>
              {ex.letter || "·"}
            </span>
            <span className="orc-live-ex-name">{ex.name}</span>
            <span className="orc-live-ex-count">{ex.done}/{ex.planned}</span>
            <div className="orc-live-ex-track">
              <div className="orc-live-ex-fill" style={{ width: `${Math.min(100, ex.percent)}%` }} />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ---------- предложение тренировки ---------- */

export function SuggestPanel({ suggestion, applying, onApplyToDiary, onApplyToPlan, canEditPlan }) {
  if (!suggestion || !suggestion.exercises?.length) return null;
  const letters = suggestion.letters || [];
  return (
    <section className="orc-suggest" data-testid="oracle-suggest">
      <div className="orc-suggest-head">
        <div className="orc-suggest-title">
          <Wand2 size={14} aria-hidden /> Следующая тренировка
        </div>
        <div className="orc-suggest-meta">
          {pluralN(suggestion.sets_total, "подход", "подхода", "подходов")} · ≈{suggestion.duration_estimate_min} мин
        </div>
      </div>
      <div className="orc-suggest-letters">
        {letters.map((l) => (
          <span key={l} className="orc-letter-chip" style={{ color: LETTER_COLOR[l], borderColor: LETTER_COLOR[l] }}>
            {l}
          </span>
        ))}
        <span className="orc-suggest-why">{suggestion.why}</span>
      </div>

      <div className="orc-suggest-list">
        {(suggestion.exercises || []).map((ex, i) => {
          const scheme = ex.sets_scheme?.[0] || {};
          return (
            <div className="orc-suggest-row" key={i}>
              <span className="orc-suggest-letter" style={{ color: LETTER_COLOR[ex.muscle_letter] || "#888" }}>
                {ex.muscle_letter || "·"}
              </span>
              <div className="orc-suggest-body">
                <div className="orc-suggest-name">{ex.exercise_name}</div>
                <div className="orc-suggest-scheme">
                  <b>{fmtWeight(scheme.weight)}</b>
                  {scheme.sets > 1 ? ` · ${scheme.sets} × ${scheme.reps}` : ` · ${scheme.reps} повт.`}
                  {ex.prev?.weight ? (
                    <span className="orc-suggest-prev">
                      {" · "}было {fmtWeight(ex.prev.weight)} × {ex.prev.reps}
                      {ex.prev.date ? ` · ${fmtShort(ex.prev.date)}` : ""}
                    </span>
                  ) : null}
                </div>
                <div className="orc-suggest-reason">{ex.reason}</div>
              </div>
            </div>
          );
        })}
      </div>

      {(onApplyToDiary || onApplyToPlan) && (
        <div className="orc-suggest-actions">
          {onApplyToDiary && (
            <button className="orc-btn primary" disabled={!!applying} onClick={onApplyToDiary}>
              {applying === "diary" ? <Loader2 size={15} className="spin" /> : <Plus size={15} />}
              Записать в дневник
            </button>
          )}
          {canEditPlan && onApplyToPlan && (
            <button className="orc-btn" disabled={!!applying} onClick={onApplyToPlan}>
              {applying === "plan" ? <Loader2 size={15} className="spin" /> : <Layers size={15} />}
              В план
            </button>
          )}
        </div>
      )}
    </section>
  );
}