import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft, Sparkles, Activity, Target, ChevronDown, ChevronRight,
  AlertTriangle, Loader2, BarChart3, Trophy, Users, Dumbbell, TrendingUp,
  RefreshCw, Eye, PieChart, CalendarDays, Layers, UserRound,
} from "@/lib/tabler-icons";
import { useBackButton } from "@/hooks/useTelegramUI";
import {
  askOracle, applyOracleAction, getOracleContext, getOracleDashboard,
  getOracleBrief, suggestOracleWorkout,
} from "@/api";
import {
  fmtNum, fmtWeight, fmtDay, fmtShort, agoText, plural, pluralN, fmtTonnage, LETTER_COLOR,
} from "@/components/oracle/format";
import {
  StatTile, AnswerText, Highlights, ProgressChart, WorkoutCards, BalanceBar,
  WeekBars, LivePanel, SuggestPanel,
} from "@/components/oracle/blocks";
import OracleChat from "@/components/oracle/OracleChat";
import ExerciseHistoryModal from "@/components/ExerciseHistoryModal";
// Нижняя навигация: в режиме чата она отбирала место у композера, поэтому там
// прячется совсем; на витринах кабинета — закреплена.
import { NAV_MODES, useNavRouteMode } from "@/context/NavChromeContext";
// Переиспользуем стили карточек упражнений с главного экрана — чтобы раскладка
// Оракула выглядела точно так же (ex-card / ex-plan-row).
import "@/components/WorkoutView.css";
import toast from "@/lib/toast";
import { haptic, hapticSelection, hapticNotify } from "@/lib/platform";
import { addBgJob, updateBgJob, removeBgJob } from "@/hooks/useBackgroundJobs";
import "./AiOracle.css";

export { WorkoutCards };


const MUTATING = new Set([
  "session_set", "session_mark_set_done", "session_scheme", "session_add_exercise",
  "session_finish", "session_pause",
  "diary_start_session", "plan_exercise_update", "plan_add_exercise",
]);

const TABS = [
  { id: "coach", label: "Кабинет", icon: LayoutIcon },
  { id: "chat", label: "Вопрос", icon: Sparkles },
  { id: "client", label: "Клиенту", icon: Eye },
];

function LayoutIcon(props) {
  return <Layers {...props} />;
}


function Wand2Icon() {
  return <Sparkles size={15} />;
}

/* ---------- кабинет тренера ---------- */

function CoachDashboard({ data, loading, onRefresh, onAsk, onApply, applying, answerId,
                         onApplyDiary, onApplyPlan }) {
  if (loading && !data) {
    return (
      <div className="orc-loading">
        <Loader2 size={22} className="spin" />
        <span>Собираю данные тренировок…</span>
      </div>
    );
  }
  if (!data) return null;
  const s = data.summary || {};
  const lifts = data.lifts || {};
  const liftRows = ["Н", "Г", "С"].map((l) => ({ letter: l, info: lifts[l] })).filter((x) => x.info);

  return (
    <div className="orc-dash" data-testid="oracle-dashboard">
      {data.alerts?.length > 0 && (
        <div className="orc-alerts">
          {data.alerts.map((a, i) => (
            <div className={`orc-alert ${a.level}`} key={i}>
              <AlertTriangle size={14} />
              <span>{a.text}</span>
            </div>
          ))}
        </div>
      )}

      <div className="orc-tiles">
        <StatTile
          label="за 7 дней"
          value={`${s.sessions_7d ?? 0}/${s.weekly_target_days ?? 3}`}
          hint="из целевых 3 тренировок за 7 дней"
          accent
        />
        <StatTile label="всего" value={s.total_workouts ?? 0} hint="тренировок" />
        <StatTile
          label="последняя"
          value={s.days_since_last === null || s.days_since_last === undefined
            ? "—"
            : `${pluralN(s.days_since_last, "день", "дня", "дней")}`}
          hint={s.days_since_last === 0 ? "сегодня" : fmtDay(s.last_workout_date)}
        />
        <StatTile
          label="тоннаж · 28 дн."
          value={fmtTonnage((data.tonnage_28d || {}).tonnage)}
          hint={(data.tonnage_28d || {}).delta_pct !== null
            && (data.tonnage_28d || {}).delta_pct !== undefined
            ? `${data.tonnage_28d.delta_pct > 0 ? "+" : ""}${fmtNum(data.tonnage_28d.delta_pct)} % к прошлому периоду`
            : "нет сравнения"}
        />
      </div>

      <LivePanel live={data.live} answerId={answerId} onApply={onApply} applying={applying} />

      {liftRows.length > 0 && (
        <section className="orc-section">
          <div className="orc-section-head">
            <Target size={15} /> Базовые движения
          </div>
          <div className="orc-lifts">
            {liftRows.map(({ letter, info }) => {
              const delta = info.delta_kg || 0;
              return (
                <button
                  key={letter}
                  className="orc-lift"
                  onClick={() => onAsk(`Какой рекорд в ${info.exercise.toLowerCase()} и какой прогресс?`)}
                >
                  <span className="orc-lift-letter" style={{ color: LETTER_COLOR[letter] }}>{letter}</span>
                  <span className="orc-lift-body">
                    <span className="orc-lift-name">{info.exercise}</span>
                    <span className="orc-lift-sub">
                      {info.last_weight
                        ? `последний ${fmtWeight(info.last_weight)} × ${info.last_reps}`
                        : "вес в последнем подходе не указан"}
                      {info.last_date ? ` · ${fmtShort(info.last_date)}` : ""}
                    </span>
                  </span>
                  <span className="orc-lift-right">
                    <span className="orc-lift-1rm">{fmtWeight(info.best_1rm)}</span>
                    <span className={`orc-lift-trend ${info.trend}`}>
                      {info.trend === "up" ? <TrendingUp size={12} /> : null}
                      {delta ? `${delta > 0 ? "+" : ""}${fmtNum(delta)} кг` : "без динамики"}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <section className="orc-section">
        <div className="orc-section-head">
          <PieChart size={15} /> Объём за 7 дней
          <button className="orc-section-link" onClick={() => onAsk("Есть ли перекос по группам мышц?")}>
            спросить
          </button>
        </div>
        <BalanceBar rows={data.balance || []} />
      </section>

      <section className="orc-section">
        <div className="orc-section-head">
          <BarChart3 size={15} /> По неделям
        </div>
        <WeekBars weeks={data.week_series || []} />
      </section>

      <SuggestPanel
        suggestion={data.suggest}
        applying={applying}
        onApplyToDiary={onApplyDiary}
        onApplyToPlan={onApplyPlan}
        canEditPlan={!!data.can_edit_plan}
      />

      {data.records?.length > 0 && (
        <section className="orc-section">
          <div className="orc-section-head">
            <Trophy size={15} /> Рекорды
            <button className="orc-section-link" onClick={() => onAsk("Покажи все рекорды")}>
              все
            </button>
          </div>
          <div className="orc-records">
            {data.records.slice(0, 5).map((r, i) => (
              <button
                key={i}
                className="orc-record"
                onClick={() => onAsk(`Какой рекорд в ${r.exercise.toLowerCase()}?`)}
              >
                <span className="orc-record-body">
                  <span className="orc-record-name">{r.exercise}</span>
                  <span className="orc-record-date">{fmtDay(r.date)}</span>
                </span>
                <span className="orc-record-weight">{fmtWeight(r.weight)}</span>
                <span className="orc-record-reps">× {r.reps}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {data.stagnation?.length > 0 && (
        <section className="orc-section">
          <div className="orc-section-head">
            <AlertTriangle size={15} /> Без роста
          </div>
          <div className="orc-stalls">
            {data.stagnation.map((st, i) => (
              <button
                key={i}
                className="orc-stall"
                onClick={() => onAsk(`Почему не растёт ${st.exercise.toLowerCase()} и что делать?`)}
              >
                <span className="orc-stall-name">{st.exercise}</span>
                <span className="orc-stall-meta">
                  {pluralN(st.count, "выполнение", "выполнения", "выполнений")}
                  {st.last_weight ? ` · ${fmtWeight(st.last_weight)} × ${st.last_reps}` : ""}
                </span>
                <ChevronRight size={15} />
              </button>
            ))}
          </div>
        </section>
      )}

      {data.recent?.length > 0 && (
        <section className="orc-section">
          <div className="orc-section-head">
            <CalendarDays size={15} /> Последние тренировки
            <button className="orc-section-link" onClick={() => onAsk("Когда последняя тренировка?")}>
              история
            </button>
          </div>
          <div className="orc-recent">
            {data.recent.slice(0, 5).map((r) => (
              <div className="orc-recent-row" key={r.id}>
                <span className="orc-recent-date">{r.label}</span>
                <span className="orc-recent-title">{r.title}</span>
                <span className="orc-recent-sets">
                  {r.sets ? pluralN(r.sets, "подход", "подхода", "подходов") : "нет подходов"}
                </span>
                <span className="orc-recent-ton">{fmtTonnage(r.tonnage)}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <button className="orc-refresh" onClick={onRefresh} disabled={loading}>
        <RefreshCw size={14} className={loading ? "spin" : ""} /> Обновить данные
      </button>
    </div>
  );
}

/* ---------- режим «показать клиенту» ---------- */

function ClientBrief({ brief, loading }) {
  if (loading && !brief) {
    return (
      <div className="orc-loading">
        <Loader2 size={22} className="spin" />
        <span>Готовлю выжимку…</span>
      </div>
    );
  }
  if (!brief) return null;
  const s = brief.summary || {};
  const lifts = brief.lifts || {};
  const chartEx = brief.chart_exercise;
  const liftRows = ["Н", "Г", "С"].map((l) => ({ letter: l, info: lifts[l] })).filter((x) => x.info);

  return (
    <div className="orc-brief" data-testid="oracle-client-brief">
      <div className="orc-brief-hero">
        <div className="orc-brief-hero-label">Твой прогресс</div>
        <div className="orc-brief-hero-value">{brief.headline}</div>
        <div className="orc-brief-hero-sub">
          {s.sessions_28d ?? 0} тренировок за месяц · {fmtTonnage((brief.tonnage_28d || {}).tonnage)} тоннажа
        </div>
      </div>

      {liftRows.length > 0 && (
        <div className="orc-brief-lifts">
          {liftRows.map(({ letter, info }) => (
            <div className="orc-brief-lift" key={letter}>
              <div className="orc-brief-lift-letter" style={{ color: LETTER_COLOR[letter] }}>
                {letter}
              </div>
              <div className="orc-brief-lift-name">{info.exercise}</div>
              <div className="orc-brief-lift-val">{fmtWeight(info.best_weight)}</div>
              <div className="orc-brief-lift-sub">
                × {info.best_reps} · 1ПМ ≈ {fmtWeight(info.best_1rm)}
              </div>
            </div>
          ))}
        </div>
      )}

      {chartEx && brief.chart?.length >= 2 && (
        <section className="orc-section">
          <div className="orc-section-head">
            <TrendingUp size={15} /> {chartEx}
          </div>
          <ProgressChart points={brief.chart} compact />
        </section>
      )}

      {brief.prs_28d?.length > 0 && (
        <section className="orc-section">
          <div className="orc-section-head"><Trophy size={15} /> Рекорды месяца</div>
          <div className="orc-records">
            {brief.prs_28d.map((r, i) => (
              <div className="orc-record" key={i}>
                <span className="orc-record-body">
                  <span className="orc-record-name">{r.exercise}</span>
                  <span className="orc-record-date">{fmtDay(r.date)}</span>
                </span>
                <span className="orc-record-weight">{fmtWeight(r.weight)}</span>
                <span className="orc-record-reps">× {r.reps}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="orc-section">
        <div className="orc-section-head"><PieChart size={15} /> Работа по группам</div>
        <BalanceBar rows={brief.balance || []} />
      </section>

      {brief.next_workout?.exercises?.length > 0 && (
        <SuggestPanel
          suggestion={brief.next_workout}
          applying={null}
          onApplyToDiary={null}
          onApplyToPlan={null}
          canEditPlan={false}
        />
      )}
    </div>
  );
}

/* ---------- основной экран ---------- */

export default function AiOracle() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [tab, setTab] = useState(params.get("tab") || "coach");
  // Вопрос, который нужно передать чату «снаружи» (кнопка в кабинете или
  // ссылка ?question=…). Чат сам его отправит и сообщит, что забрал.
  const [pendingQuestion, setPendingQuestion] = useState(
    (params.get("question") || "").length > 2 ? params.get("question") : "",
  );
  const [applying, setApplying] = useState(null);
  const [oracleCtx, setOracleCtx] = useState(null);
  const [athleteId, setAthleteId] = useState(params.get("athlete") || "");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [historyModal, setHistoryModal] = useState(null);
  const [dashboard, setDashboard] = useState(null);
  const [dashLoading, setDashLoading] = useState(false);
  const [brief, setBrief] = useState(null);
  const [briefLoading, setBriefLoading] = useState(false);
  const sessionId = params.get("session") || "";
  const planId = params.get("plan") || "";
  // Панель нужна только на витринах («кабинет», «клиенту»): в режиме чата
  // композер занимает низ экрана, и навигация его перекрывает.
  const navMode = tab === "chat" ? NAV_MODES.HIDDEN : NAV_MODES.ALWAYS;
  useNavRouteMode(navMode);
  // Контекст последнего ответа нужен только для переходов (slug упражнения,
  // атлет). Храним его отдельно, чтобы не тащить в страницу весь ответ.
  const [lastAnswer, setLastAnswer] = useState(null);
  // Пока в чате открыт лист (агенты, история, подтверждение), «назад» должен
  // закрывать лист, а не уводить со страницы: чат сообщает нам об этом.
  const overlayRef = useRef(false);
  useBackButton(true, () => {
    if (overlayRef.current) return;
    navigate(-1);
  });

  const ctx = lastAnswer?.context || {};
  const selectedId = athleteId ? Number(athleteId) : undefined;

  /* Загрузка кабинета (детерминированно, без ИИ — быстро) */
  const loadDashboard = useCallback(async () => {
    setDashLoading(true);
    try {
      const d = await getOracleDashboard(selectedId);
      setDashboard(d);
    } catch (e) {
      toast.error(e?.response?.data?.detail || "Не удалось загрузить кабинет");
    } finally {
      setDashLoading(false);
    }
  }, [selectedId]);

  /* Загрузка выжимки «клиенту» */
  const loadBrief = useCallback(async () => {
    setBriefLoading(true);
    try {
      const b = await getOracleBrief(selectedId);
      setBrief(b);
    } catch (e) {
      toast.error(e?.response?.data?.detail || "Не удалось загрузить выжимку");
    } finally {
      setBriefLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    let alive = true;
    getOracleContext()
      .then((c) => { if (alive) setOracleCtx(c); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  // Кабинет и выжимка перезагружаются при смене атлета
  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (tab === "client") loadBrief();
  }, [tab, loadBrief]);

  /* Вопрос из кабинета/ссылки: передаём в чат и переключаем вкладку */
  const askFromPanel = useCallback((q) => {
    const text = String(q || "").trim();
    if (text.length < 2) return;
    hapticSelection();
    setPendingQuestion(text);
    setTab("chat");
  }, []);

  // Ссылка ?question=… из другого экрана: сразу открываем чат.
  const autoRanRef = useRef(false);
  useEffect(() => {
    const q = params.get("question") || "";
    if (autoRanRef.current || q.length < 3) return;
    autoRanRef.current = true;
    setTab("chat");
  }, [params]);

  const applyAction = useCallback(async (action, answerIdOverride) => {
    const answerId = answerIdOverride || lastAnswer?.answer_id;
    if (!answerId) {
      toast.info("Сначала задай вопрос — действие берётся из ответа");
      return;
    }
    if (action.kind.startsWith("plan_")) {
      if (!window.confirm(`Внести изменение в план: «${action.title}»?`)) return;
    }
    hapticSelection();
    setApplying(action.kind);
    try {
      const res = await applyOracleAction({ action, answer_id: answerId });
      if (res.navigate) {
        if (action.kind === "open_stats") navigate("/stats");
        else if (action.kind === "open_plan") navigate("/");
        else if (action.kind === "open_exercise_history") {
          const name = action.params?.exercise || lastAnswer?.focus?.exercise || "";
          const slug = lastAnswer?.exercise_slug
            || name.trim().toLowerCase().replace(/[ёe]/g, "e")
              .replace(/[^a-z0-9а-я]+/gi, "-").replace(/^-|-$/g, "");
          const athlete = Number(athleteId || ctx.athlete?.telegram_id);
          setHistoryModal({ slug, athlete, name });
        } else toast.info("Раздел открыт");
      } else {
        toast.success("Готово — изменения внесены");
        hapticNotify("success");
        loadDashboard();
      }
    } catch (e) {
      const msg = e?.response?.data?.detail || e?.message || "Не удалось применить действие";
      toast.error(msg);
      hapticNotify("error");
    } finally {
      setApplying(null);
    }
  }, [lastAnswer, navigate, athleteId, ctx.athlete?.telegram_id, loadDashboard]);

  const applySuggestion = useCallback(async (target) => {
    const sug = dashboard?.suggest || brief?.next_workout;
    const answerId = dashboard?.answer_id || sug?.answer_id;
    if (!sug || !answerId) return;
    if (target === "diary") {
      setApplying("diary");
      try {
        await applyOracleAction({
          answer_id: answerId,
          action: {
            kind: "diary_start_session",
            title: sug.title || "Тренировка",
            why: sug.why || "",
            params: {
              title: sug.title || "Тренировка",
              exercises: (sug.exercises || []).map((e) => ({
                exercise_name: e.exercise_name,
                muscle_group: e.muscle_group,
                sets_scheme: e.sets_scheme,
              })),
            },
          },
        });
        toast.success("Записано в дневник");
        hapticNotify("success");
        loadDashboard();
      } catch (e) {
        toast.error(e?.response?.data?.detail || "Не удалось записать");
        hapticNotify("error");
      } finally {
        setApplying(null);
      }
    } else {
      setApplying("plan");
      try {
        const plan = sug.plan || dashboard?.plan;
        if (!plan) {
          toast.error("Активного плана нет");
          return;
        }
        const day = sug.plan_day || { week: plan.week || 1, day: 1 };
        for (const ex of sug.exercises || []) {
          await applyOracleAction({
            answer_id: answerId,
            action: {
              kind: "plan_add_exercise",
              title: ex.exercise_name,
              why: ex.reason,
              params: {
                week: day.week,
                day: day.day,
                exercise_name: ex.exercise_name,
                sets_scheme: ex.sets_scheme,
              },
            },
          });
        }
        toast.success("Добавлено в план");
        hapticNotify("success");
      } catch (e) {
        toast.error(e?.response?.data?.detail || "Не удалось добавить в план");
        hapticNotify("error");
      } finally {
        setApplying(null);
      }
    }
  }, [dashboard, brief, loadDashboard]);

  const live = ctx.live || oracleCtx?.live;
  const clients = oracleCtx?.clients || [];
  const selected = athleteId
    ? clients.find((c) => String(c.telegram_id) === String(athleteId))
    : null;
  const athleteLabel = selected?.name
    || (ctx.athlete?.name && ctx.viewer_is_coach ? ctx.athlete.name : null)
    || oracleCtx?.me?.name || "Я";
  const activeLive = selected?.live || live;

  return (
    // В режиме чата страница — flex-колонка во весь экран: иначе композер
    // уезжает за таб-бар или оставляет под собой пустоту.
    <div className={`orc-page ${tab === "chat" ? "chat-mode" : ""}`}>
      <header className="orc-header">
        <button className="orc-back" onClick={() => navigate(-1)} aria-label="Назад">
          <ArrowLeft size={20} />
        </button>
        <div className="orc-title-wrap">
          <div className="orc-title"><Sparkles size={18} /> ИИ-Оракул</div>
          <div className="orc-subtitle">Только по твоим тренировкам</div>
        </div>
        {oracleCtx?.is_coach && clients.length > 0 && (
          <button
            className="orc-who-compact"
            onClick={() => setPickerOpen((v) => !v)}
            aria-label="Выбрать атлета"
          >
            <UserRound size={16} />
          </button>
        )}
      </header>

      <div className="orc-tabs" role="tablist">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={`orc-tab ${tab === id ? "active" : ""}`}
            onClick={() => { hapticSelection(); setTab(id); }}
          >
            <Icon size={15} /> {label}
          </button>
        ))}
      </div>

      <div className="orc-who">
        <button className="orc-who-btn" onClick={() => setPickerOpen((v) => !v)}>
          <Users size={15} />
          <span>{athleteLabel}</span>
          {activeLive && (
            <span className={`orc-live-dot ${activeLive.status === "in_progress" ? "on" : ""}`} />
          )}
          <ChevronDown size={15} />
        </button>
        {activeLive && (
          <span className={`orc-chip ${activeLive.status === "in_progress" ? "live" : ""}`}>
            <Activity size={13} />
            {activeLive.mode === "diary" ? "Дневник" : "План"} · {activeLive.title || "тренировка"}
          </span>
        )}
        {pickerOpen && (
          <div className="orc-picker">
            <button
              className={`orc-picker-item ${!athleteId ? "active" : ""}`}
              onClick={() => { setAthleteId(""); setPickerOpen(false); setDashboard(null); setBrief(null); }}
            >
              <Dumbbell size={15} /> Я ({oracleCtx?.me?.name || "свои данные"})
            </button>
            {clients.map((c) => (
              <button
                key={c.telegram_id}
                className={`orc-picker-item ${String(c.telegram_id) === String(athleteId) ? "active" : ""}`}
                onClick={() => { setAthleteId(String(c.telegram_id)); setPickerOpen(false); setDashboard(null); setBrief(null); }}
              >
                <Users size={15} /> {c.name}
                {c.live && <span className="orc-live-tag">тренируется</span>}
              </button>
            ))}
            {clients.length === 0 && <div className="orc-picker-empty">Свои данные</div>}
          </div>
        )}
      </div>

      {tab === "coach" && (
        <CoachDashboard
          data={dashboard}
          loading={dashLoading}
          onRefresh={loadDashboard}
          onAsk={askFromPanel}
          onApply={(a) => applyAction(a, dashboard?.answer_id)}
          applying={applying}
          answerId={dashboard?.answer_id}
          onApplyDiary={() => applySuggestion("diary")}
          onApplyPlan={dashboard?.can_edit_plan ? () => applySuggestion("plan") : null}
        />
      )}

      {tab === "client" && <ClientBrief brief={brief} loading={briefLoading} />}

      {tab === "chat" && (
        <OracleChat
          athleteId={athleteId || undefined}
          sessionId={sessionId}
          planId={planId}
          canEditPlan={dashboard?.can_edit_plan !== false}
          agentsData={oracleCtx?.agents}
          initialQuestion={pendingQuestion}
          onQuestionConsumed={() => setPendingQuestion("")}
          onApply={applyAction}
          onAnswer={setLastAnswer}
          onOverlayChange={(open) => { overlayRef.current = open; }}
        />
      )}

      {historyModal && (
        <ExerciseHistoryModal
          slug={historyModal.slug}
          athleteId={historyModal.athlete}
          athleteName={oracleCtx?.me?.name || "Атлет"}
          onClose={() => setHistoryModal(null)}
          onSelectWeight={() => setHistoryModal(null)}
        />
      )}
    </div>
  );
}