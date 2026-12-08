/**
 * OracleAnswer — карточка одного ответа Оракула.
 *
 * Используется в чате (одно сообщение = один ответ). Показывает:
 *  • что агент проверил (шаги) — чтобы «долгое ожидание» было понятным;
 *  • вывод и обоснование;
 *  • KPI-плитки, раскладку, график;
 *  • источники — человеческим языком, а не «F1/F2»;
 *  • кнопки-действия с подтверждением опасных изменений;
 *  • уточняющие вопросы, чтобы не придумывать формулировку самому.
 *
 * Компонент НЕ ходит в сеть: все действия приходят колбэками, поэтому его
 * одинаково легко переиспользовать в кабинете и в чате.
 */
import React, { useMemo, useState } from "react";
import {
  Sparkles, ChevronDown, ChevronRight, Check, CheckCircle2, AlertTriangle,
  Clock, FileText, Dumbbell, ArrowRight, Loader2, History, BarChart3,
  Layers, PencilLine, Plus, Pause, Copy, RotateCw, Send, Target,
} from "@/lib/tabler-icons";
import {
  AnswerText, Highlights, ProgressChart, WorkoutCards, BalanceBar, SuggestPanel,
} from "./blocks";
import { pluralN } from "./format";
import "./OracleAnswer.css";

const ACTION_ICONS = {
  open_exercise_history: History,
  open_stats: BarChart3,
  open_plan: Layers,
  session_set: Check,
  session_mark_set_done: CheckCircle2,
  session_scheme: PencilLine,
  session_add_exercise: Plus,
  session_finish: CheckCircle2,
  session_pause: Pause,
  diary_start_session: Plus,
  plan_exercise_update: PencilLine,
  plan_add_exercise: Plus,
};

const DECISION_LABEL = {
  yes: { text: "Да, можно", cls: "yes" },
  no: { text: "Пока рано", cls: "no" },
  unknown: { text: "Нет данных", cls: "unknown" },
  plan: { text: "По плану", cls: "plan" },
};

/* Человеческие названия источников вместо служебных F-идентификаторов. */
const FACT_LABELS = {
  profile: "Профиль",
  summary: "Сводка",
  live: "Живая тренировка",
  clients: "Клиенты",
  plan: "План",
  record: "Рекорд",
  record_second: "Второй результат",
  record_alt: "Другой вариант",
  prs: "Рекорды",
  last: "Последний раз",
  trend: "Динамика",
  recovery: "Восстановление",
  volume: "Объём",
  weeks: "По неделям",
  tonnage_trend: "Тоннаж",
  lifts: "Базовые движения",
  stalls: "Застой",
  stall: "Застой",
  advice: "Рекомендация по весу",
  proposal: "Раскладка на рекорд",
  attempt: "Попытка рекорда",
  assist: "Подсказка в зале",
  suggest: "Собранная тренировка",
  session: "Тренировка",
  history: "История упражнения",
  search: "Поиск",
  records: "Рекорды",
  progress: "Прогресс",
};

export function factLabel(kind) {
  return FACT_LABELS[kind] || "Факт";
}

/* Короткая подпись источника: что именно и за какую дату. */
function factBrief(fact) {
  const text = (fact.text || "").replace(/\s+/g, " ").trim();
  const dateMatch = text.match(/\b(\d{2}\.\d{2}\.\d{4})\b/);
  const label = factLabel(fact.kind);
  return { label, date: dateMatch ? dateMatch[1] : "", text };
}

function AgentSteps({ steps = [] }) {
  const [open, setOpen] = useState(false);
  if (!steps.length) return null;
  const okCount = steps.filter((s) => s.ok).length;
  return (
    <div className="oans-steps">
      <button
        type="button"
        className="oans-steps-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className={`oans-steps-icon ${okCount ? "" : "warn"}`}>
          {okCount ? <Check size={13} /> : <AlertTriangle size={13} />}
        </span>
        <span className="oans-steps-title">
          {okCount
            ? `Проверил ${pluralN(okCount, "источник", "источника", "источников")}`
            : "Данных для проверки нет"}
        </span>
        {/* Названия проверок — списком в строку. Раньше всё склеивалось в
            одну длинную фразу и обрезалось на «Восстановление ....»; теперь
            показываем первые два и остаток числом, полный список — в раскрытии. */}
        <span className="oans-steps-tools">
          {steps.slice(0, 2).map((s) => s.label).join(" · ")}
          {steps.length > 2 ? ` +${steps.length - 2}` : ""}
        </span>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </button>
      {open && (
        <ul className="oans-steps-list">
          {steps.map((s, i) => (
            <li key={i} className={s.ok ? "ok" : "skip"}>
              <span className="oans-step-dot" />
              <span className="oans-step-label">{s.label}</span>
              <span className="oans-step-detail">{s.detail || (s.ok ? "есть данные" : "нет данных")}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Facts({ facts = [], cited = [], citeIndex = {} }) {
  const [open, setOpen] = useState(false);
  if (!facts.length) return null;
  return (
    <div className="oans-facts">
      <button
        type="button"
        className="oans-facts-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        {/* «Источники · 8 фактов из приложения» — канцелярит: пользователю
            важно, что ответ проверен по его же данным, а не число строк. */}
        <span>Данные из приложения: {pluralN(facts.length, "факт", "факта", "фактов")}</span>
      </button>
      {open && (
        <ul className="oans-facts-list">
          {facts.map((f) => {
            const brief = factBrief(f);
            const num = citeIndex[f.id];
            return (
              <li key={f.id}>
                {num ? <span className="oans-fact-num">{num}</span> : null}
                <span className="oans-fact-kind">{brief.label}</span>
                <span className="oans-fact-text">
                  {brief.text}
                  {cited.includes(f.id) && <span className="oans-fact-ref">цитируется</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ActionRow({ action, index, applied, applying, onApply }) {
  const Icon = ACTION_ICONS[action.kind] || ArrowRight;
  const isApplied = applied;
  const danger = action.kind.startsWith("plan_") || action.kind === "session_finish"
    || action.kind === "diary_start_session";
  return (
    <button
      type="button"
      className={`oans-action ${isApplied ? "applied" : ""} ${danger ? "danger" : ""}`}
      onClick={() => onApply(action)}
      disabled={!!applying || isApplied}
    >
      <span className="oans-action-icon"><Icon size={17} /></span>
      <span className="oans-action-body">
        <span className="oans-action-title">{action.title}</span>
        {action.why && <span className="oans-action-why">{action.why}</span>}
      </span>
      {isApplied
        ? <Check size={16} />
        : applying === action.kind
          ? <Loader2 size={16} className="spin" />
          : <ChevronRight size={16} />}
    </button>
  );
}

export default function OracleAnswer({
  answer,
  answerId,
  appliedKinds = [],
  applying = null,
  onApply,
  onFollowUp,
  onRegenerate,
  canEditPlan = true,
  compact = false,
}) {
  const decision = DECISION_LABEL[answer?.decision] || null;
  // Стабильная ссылка на массив: иначе useMemo ниже пересобирается на каждый
  // рендер (eslint react-hooks/exhaustive-deps это и подсвечивает).
  const facts = useMemo(() => answer?.facts || [], [answer]);
  // Единая нумерация «факт ↔ ссылка в тексте»: сноска в ответе и бейдж в
  // списке источников — это один и тот же номер.
  const citeIndex = useMemo(() => {
    const order = answer?.cited || [];
    return Object.fromEntries(order.map((id, i) => [id, i + 1]));
  }, [answer]);
  const recovery = answer?.focus?.recovery;
  const followUps = (answer?.follow_ups || []).filter(Boolean);
  const agentName = answer?.agent?.name;
  const [copied, setCopied] = useState(false);

  const plainText = useMemo(() => {
    const parts = [];
    if (answer?.answer) parts.push(answer.answer);
    if (answer?.reason) parts.push(answer.reason);
    if (facts.length) parts.push(facts.map((f) => `• ${f.text}`).join("\n"));
    return parts.join("\n\n");
  }, [answer, facts]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(plainText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch (e) {
      /* clipboard может быть недоступен в WebView — молча игнорируем */
    }
  };

  if (!answer) return null;

  return (
    <article className={`oans ${compact ? "compact" : ""}`} data-testid="oracle-answer">
      <header className="oans-head">
        <span className="oans-avatar"><Sparkles size={16} /></span>
        <span className="oans-title">
          {agentName ? `Агент «${agentName}»` : "Оракул"}
        </span>
        {decision && <span className={`oans-decision ${decision.cls}`}>{decision.text}</span>}
        <span className="oans-head-actions">
          <button
            type="button"
            className="oans-icon-btn"
            onClick={copy}
            aria-label="Скопировать ответ"
            title="Скопировать"
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
          </button>
          {onRegenerate && (
            <button
              type="button"
              className="oans-icon-btn"
              onClick={onRegenerate}
              aria-label="Ответить заново"
              title="Ответить заново"
            >
              <RotateCw size={15} />
            </button>
          )}
        </span>
      </header>

      <AgentSteps steps={answer.steps || []} />

      {answer.reason && <div className="oans-reason">{answer.reason}</div>}

      {answer.highlights?.length > 0 && <Highlights items={answer.highlights} />}

      <AnswerText text={answer.answer} cited={answer.cited} citeIndex={citeIndex} />

      {answer.workout_cards?.length > 0 && (
        <div className="oans-section">
          <div className="oans-section-title"><Dumbbell size={15} /> Раскладка по тренировке</div>
          <WorkoutCards cards={answer.workout_cards} />
        </div>
      )}

      {answer.progress_chart?.length >= 2 && (
        <ProgressChart points={answer.progress_chart} />
      )}

      {answer.suggest?.exercises?.length > 0 && (
        <SuggestPanel
          suggestion={answer.suggest}
          applying={applying}
          canEditPlan={canEditPlan}
          onApplyToDiary={onApply ? () => onApply({
            kind: "diary_start_session",
            title: answer.suggest.title || "Тренировка",
            why: answer.suggest.why || "",
            params: {
              title: answer.suggest.title || "Тренировка",
              exercises: (answer.suggest.exercises || []).map((e) => ({
                exercise_name: e.exercise_name,
                muscle_group: e.muscle_group,
                sets_scheme: e.sets_scheme,
              })),
            },
          }) : null}
          onApplyToPlan={onApply ? () => {
            const plan = answer.context?.plan || {};
            const done = (answer.suggest.exercises || []).map((e) => ({
              kind: "plan_add_exercise",
              title: e.exercise_name,
              why: e.reason || "",
              params: {
                week: plan.current_week || 1,
                day: plan.day || 1,
                exercise_name: e.exercise_name,
                sets_scheme: e.sets_scheme,
              },
            }));
            if (done.length) onApply(done, { multiple: true });
          } : null}
        />
      )}

      {answer.balance?.length > 0 && (
        <div className="oans-section">
          <div className="oans-section-title"><BarChart3 size={15} /> Объём по группам</div>
          <BalanceBar rows={answer.balance} />
        </div>
      )}

      {answer.followup && (
        <div className="oans-followup">
          <AlertTriangle size={14} /> {answer.followup}
        </div>
      )}

      {/* Честная причина: либо модель недоступна, либо её ответ не прошёл
          проверку чисел. Раньше оба случая показывались как «без модели». */}
      {(answer.ai_unavailable || answer.ungrounded) && (
        <div className="oans-fallback">
          <FileText size={14} />
          <span>
            {answer.ungrounded
              ? "Модель ответила не по данным приложения — показываю проверенные факты."
              : "Модель сейчас недоступна — ответ собран по фактам, все цифры из приложения."}
          </span>
        </div>
      )}

      {recovery && (
        <div className="oans-recovery">
          <span className="oans-recovery-label"><Clock size={14} /> Восстановление</span>
          <span className={`oans-recovery-verdict ${recovery.verdict}`}>
            {recovery.label}
            {typeof recovery.days_since_exercise === "number" &&
              ` · ${recovery.days_since_exercise} дн. назад`}
          </span>
        </div>
      )}

      {answer.actions?.length > 0 && (
        <div className="oans-actions">
          <div className="oans-actions-title">
            {answer.actions.some((a) => ["plan_exercise_update", "plan_add_exercise", "session_finish", "diary_start_session"].includes(a.kind))
              ? "Можно сделать (с подтверждением)"
              : "Можно сделать"}
          </div>
          {answer.actions.map((action, i) => (
            <ActionRow
              key={`${action.kind}-${i}`}
              action={action}
              applied={appliedKinds.includes(action.kind)}
              applying={applying}
              onApply={() => onApply && onApply(action)}
            />
          ))}
        </div>
      )}

      <Facts facts={facts} cited={answer.cited || []} citeIndex={citeIndex} />

      {followUps.length > 0 && onFollowUp && (
        <div className="oans-followups">
          <span className="oans-followups-title"><Send size={12} /> Спросить дальше</span>
          <div className="oans-followups-row">
            {followUps.slice(0, 3).map((q) => (
              <button
                key={q}
                type="button"
                className="oans-chip"
                onClick={() => onFollowUp(q)}
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      )}

      {!compact && answer.answer_id && (
        <div className="oans-foot">
          <Target size={12} />
          {/* Дата ответа никому не нужна (время сообщения уже в ленте), а
              «29.11» без года читалось как служебная метка. */}
          <span>Собрано по данным приложения</span>
        </div>
      )}
    </article>
  );
}
