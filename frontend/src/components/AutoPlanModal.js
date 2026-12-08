import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  X, Wand2, Sparkles, ChevronDown, Dumbbell, TrendingUp, AlertTriangle,
  CheckCircle2, RefreshCw, Save, Rocket, Brain, Target,
} from "@/lib/tabler-icons";
import { toast } from "@/lib/toast";
import Portal from "@/components/Portal";
import { coachAutoPlanPreview, coachAutoPlanApply, athleteAutoPlanPreview, athleteAutoPlanApply } from "@/api";
import { haptic, hapticNotify } from "@/lib/platform";
import { useNavOverlay } from "@/context/NavChromeContext";
import "./AutoPlanModal.css";

const GOALS = [
  ["hypertrophy", "Масса"],
  ["strength", "Сила"],
  ["powerlifting", "Пауэрлифтинг"],
  ["general", "ОФП"],
];
const PERIODS = [
  ["linear", "Линейная"],
  ["undulating", "Волнообразная"],
  ["block", "Блочная"],
];
const WEEKS = [4, 6, 8, 12];
const DAYS = [2, 3, 4, 5, 6];

const fmtW = (w) => (w === null || w === undefined ? "—" : `${w} кг`);

/**
 * AutoPlanModal — автоматический подбор плана по прошлым занятиям.
 * Показывает: что уже освоено, какие новые упражнения добавлены, отстающие
 * группы, прогрессию весов и недельную периодизацию. План можно назначить
 * черновиком или сразу опубликовать.
 */
export default function AutoPlanModal({ open, onClose, coachId, athlete, onApplied = null }) {
  // Нижняя навигация уезжает, пока открыт лист: иначе она перекрывает футер
  // с кнопками «Сохранить» и «Опубликовать».
  useNavOverlay(open);
  const [goal, setGoal] = useState("hypertrophy");
  const [weeks, setWeeks] = useState(6);
  const [days, setDays] = useState(3);
  const [periodization, setPeriodization] = useState("linear");
  const [includeNew, setIncludeNew] = useState(true);
  const [newPerWeek, setNewPerWeek] = useState(2);
  const [deloadEvery, setDeloadEvery] = useState(4);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [showWeeks, setShowWeeks] = useState(false);
  const reqRef = useRef(0);

  const athleteId = athlete?.telegram_id || null;

  const payload = useMemo(() => ({
    goal,
    weeks,
    days_per_week: days,
    periodization,
    include_new_exercises: includeNew,
    new_exercises_per_week: newPerWeek,
    deload_every: deloadEvery,
    use_plan_training_days: true,
  }), [goal, weeks, days, periodization, includeNew, newPerWeek, deloadEvery]);

  const loadPreview = useCallback(async (opts = {}) => {
    if (!athleteId) return;
    const seq = ++reqRef.current;
    setLoading(true);
    setError("");
    try {
      const res = coachId
        ? await coachAutoPlanPreview(coachId, athleteId, payload)
        : await athleteAutoPlanPreview(payload);
      if (seq !== reqRef.current) return;
      setData(res);
      setDirty(false);
      if (opts.toast) toast.success("План пересчитан");
    } catch (e) {
      if (seq !== reqRef.current) return;
      setError(e?.response?.data?.detail || "Не удалось рассчитать план");
    } finally {
      if (seq === reqRef.current) setLoading(false);
    }
  }, [coachId, athleteId, payload]);

  useEffect(() => {
    if (open) {
      setData(null);
      setDirty(false);
      loadPreview();
    }
    // Пересчёт по кнопке: иначе каждый клик по настройке дёргал бы API.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, athleteId, coachId]);

  const apply = async (publish) => {
    if (!athleteId || !data) return;
    setApplying(true);
    try {
      if (coachId) {
        await coachAutoPlanApply(coachId, athleteId, { ...payload, publish });
      } else {
        await athleteAutoPlanApply(payload);
      }
      hapticNotify("success");
      toast.success(publish || !coachId ? "План опубликован спортсмену" : "План сохранён черновиком");
      if (onApplied) onApplied();
      onClose();
    } catch (e) {
      hapticNotify("error");
      toast.error(e?.response?.data?.detail || "Не удалось назначить план");
    } finally {
      setApplying(false);
    }
  };

  if (!open) return null;

  const markDirty = (setter) => (v) => { setter(v); setDirty(true); haptic("light"); };

  return (
    <Portal>
      <div className="ap-overlay" onClick={onClose} data-testid="auto-plan-modal">
        <div className="ap-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Автоматический подбор плана">
          <div className="ap-grabber" />
          <div className="ap-head">
            <div className="ap-head-ico"><Wand2 size={20} /></div>
            <div>
              <h3>Автоподбор плана</h3>
              <p>{athlete?.first_name || "Подопечный"} · по прошлым занятиям и новым упражнениям</p>
            </div>
            <button type="button" className="ap-close" onClick={onClose} aria-label="Закрыть">
              <X size={18} />
            </button>
          </div>

          <div className="ap-body">
            <div className="ap-field">
              <span className="ap-label">Цель</span>
              <div className="ap-chips">
                {GOALS.map(([k, label]) => (
                  <button key={k} type="button" className={`ap-chip ${goal === k ? "active" : ""}`}
                    onClick={() => markDirty(setGoal)(k)}>{label}</button>
                ))}
              </div>
            </div>

            <div className="ap-field">
              <span className="ap-label">Периодизация</span>
              <div className="ap-chips">
                {PERIODS.map(([k, label]) => (
                  <button key={k} type="button" className={`ap-chip ${periodization === k ? "active" : ""}`}
                    onClick={() => markDirty(setPeriodization)(k)}>{label}</button>
                ))}
              </div>
            </div>

            <div className="ap-row">
              <div className="ap-field">
                <span className="ap-label">Недель</span>
                <div className="ap-chips">
                  {WEEKS.map((n) => (
                    <button key={n} type="button" className={`ap-chip small ${weeks === n ? "active" : ""}`}
                      onClick={() => markDirty(setWeeks)(n)}>{n}</button>
                  ))}
                </div>
              </div>
              <div className="ap-field">
                <span className="ap-label">Тренировок в неделю</span>
                <div className="ap-chips">
                  {DAYS.map((n) => (
                    <button key={n} type="button" className={`ap-chip small ${days === n ? "active" : ""}`}
                      onClick={() => markDirty(setDays)(n)}>{n}</button>
                  ))}
                </div>
              </div>
            </div>

            <div className="ap-row">
              <div className="ap-field">
                <span className="ap-label">Новые упражнения</span>
                <button type="button" className={`ap-toggle ${includeNew ? "on" : ""}`}
                  onClick={() => markDirty(setIncludeNew)(!includeNew)}>
                  <span className="ap-toggle-track"><i /></span>
                  {includeNew ? "Добавлять" : "Не добавлять"}
                </button>
              </div>
              {includeNew ? (
                <div className="ap-field">
                  <span className="ap-label">Сколько новых в неделю</span>
                  <div className="ap-chips">
                    {[1, 2, 3].map((n) => (
                      <button key={n} type="button" className={`ap-chip small ${newPerWeek === n ? "active" : ""}`}
                        onClick={() => markDirty(setNewPerWeek)(n)}>{n}</button>
                    ))}
                  </div>
                </div>
              ) : null}
              <div className="ap-field">
                <span className="ap-label">Разгрузка каждые, нед.</span>
                <div className="ap-chips">
                  {[0, 3, 4, 6].map((n) => (
                    <button key={n} type="button" className={`ap-chip small ${deloadEvery === n ? "active" : ""}`}
                      onClick={() => markDirty(setDeloadEvery)(n)}>{n === 0 ? "нет" : n}</button>
                  ))}
                </div>
              </div>
            </div>

            <button type="button" className="ap-recalc" onClick={() => loadPreview({ toast: true })} disabled={loading}>
              <RefreshCw size={15} className={loading ? "spin" : ""} />
              {loading ? "Считаю…" : dirty ? "Пересчитать план" : "Обновить расчёт"}
            </button>

            {error ? (
              <div className="ap-error"><AlertTriangle size={16} />{error}</div>
            ) : null}

            {data ? (
              <>
                <div className="ap-summary">
                  <Brain size={17} />
                  <div>
                    <b>{data.summary_text}</b>
                    <div className="ap-summary-sub">
                      На основе {data.learned_exercises?.length || 0} освоенных упражнений
                      {data.new_exercises?.length ? ` и ${data.new_exercises.length} новых` : ""}
                    </div>
                  </div>
                </div>

                {/* Отстающие группы / объём */}
                <div className="ap-section">
                  <div className="ap-section-title"><Target size={14} /> Объём по группам (за 14 дней)</div>
                  <div className="ap-balance">
                    {(data.volume_balance || []).map((b) => {
                      const pct = Math.min(100, Math.round((b.weekly_sets / (b.target_sets || 1)) * 100));
                      return (
                        <div className="ap-balance-row" key={b.group}>
                          <span className="ap-balance-label">{b.label}</span>
                          <span className="ap-balance-track"><i className={pct < 80 ? "low" : ""} style={{ width: `${pct}%` }} /></span>
                          <span className={`ap-balance-num ${pct < 80 ? "low" : ""}`}>
                            {b.weekly_sets}/{b.target_sets}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  {data.lagging_groups?.length ? (
                    <div className="ap-tags">
                      {data.lagging_groups.map((g) => (
                        <span className="ap-tag warn" key={g.group}>{g.label}</span>
                      ))}
                    </div>
                  ) : null}
                </div>

                {/* Освоено */}
                {data.learned_exercises?.length ? (
                  <div className="ap-section">
                    <div className="ap-section-title"><CheckCircle2 size={14} /> Освоенные упражнения</div>
                    <div className="ap-learned">
                      {data.learned_exercises.map((x) => (
                        <div className="ap-learned-item" key={x.name}>
                          <span className="ap-learned-name">{x.name}</span>
                          <span className="ap-learned-meta">{x.sessions}× · {fmtW(x.last_weight)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Новые */}
                {data.new_exercises?.length ? (
                  <div className="ap-section">
                    <div className="ap-section-title"><Sparkles size={14} /> Новые упражнения (ещё не освоены)</div>
                    <div className="ap-new-list">
                      {data.new_exercises.map((x) => (
                        <div className="ap-new-item" key={x.name}>
                          <Dumbbell size={13} />
                          <span className="ap-new-name">{x.name}</span>
                          <span className="ap-new-reason">{x.reason}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Прогрессия */}
                {data.progression?.length ? (
                  <div className="ap-section">
                    <div className="ap-section-title"><TrendingUp size={14} /> Прогрессия весов</div>
                    <div className="ap-prog">
                      {data.progression.slice(0, 6).map((p) => (
                        <div className="ap-prog-row" key={p.exercise}>
                          <span className="ap-prog-name">{p.exercise}</span>
                          <span className="ap-prog-val">{fmtW(p.from)} → <b>{fmtW(p.to)}</b></span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Недели */}
                <div className="ap-section">
                  <button type="button" className="ap-weeks-toggle" onClick={() => setShowWeeks((v) => !v)}>
                    <span>Недельная периодизация</span>
                    <span className="ap-weeks-count">{data.weeks_count} нед.</span>
                    <ChevronDown size={15} className={showWeeks ? "rot" : ""} />
                  </button>
                  <div className="ap-week-chips">
                    {(data.week_specs || []).map((s) => (
                      <span key={s.week} className={`ap-week-chip ${s.is_deload ? "deload" : ""}`}>
                        Н{s.week} · {s.sets}×{s.reps}{s.is_deload ? " · разгрузка" : ""}
                      </span>
                    ))}
                  </div>
                  {showWeeks ? (
                    <div className="ap-week-details">
                      {(data.weeks || []).map((w) => (
                        <div className="ap-week-row" key={w.week_index}>
                          <b>Неделя {w.week_index}</b>
                          <span>{(w.days || []).map((d) => `${d.title}: ${(d.exercises || []).length} упр.`).join(" · ")}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="ap-insights">
                  {(data.insights || []).map((t, i) => <div key={i}>· {t}</div>)}
                </div>
              </>
            ) : loading ? (
              <div className="ap-loading"><RefreshCw size={18} className="spin" /> Подбираю план по истории…</div>
            ) : null}
          </div>

          <div className="ap-footer">
            <button type="button" className="ap-btn ghost" onClick={onClose} disabled={applying}>Отмена</button>
            {coachId ? (
              <button type="button" className="ap-btn draft" onClick={() => apply(false)} disabled={applying || !data || dirty}>
                <Save size={15} /> {applying ? "Сохраняю…" : "Черновик"}
              </button>
            ) : null}
            <button type="button" className="ap-btn primary" onClick={() => apply(true)} disabled={applying || !data || dirty}>
              <Rocket size={15} /> {applying ? "Назначаю…" : coachId ? "Опубликовать" : "Назначить себе"}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
