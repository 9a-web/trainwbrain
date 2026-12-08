import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft, Sparkles, FileText, Copy, Link2, Trash2, Plus, Check, Users, UserRound,
} from "@/lib/tabler-icons";
import { toast } from "@/lib/toast";
import { useUser } from "@/context/UserContext";
import { useCapabilities } from "@/hooks/useCapabilities";
import { useBackButton } from "@/hooks/useTelegramUI";
import { haptic } from "@/lib/platform";
import {
  getCoachClients, coachNotesParse, getAiJob, updateCoachNotesDraft, applyCoachNotesDraft,
} from "@/api";
// Экран разбора заметки — поток с собственной нижней панелью действий.
import { NAV_MODES, useNavRouteMode } from "@/context/NavChromeContext";
import "./CoachNotesImport.css";

const SAMPLE = `02.11.26
Жим лёжа
36 — 1x15
45 — 1x20; 3x15; 1x25; 1x20
Тяга верхнего блока
32 — 1x20 (с помощью в конце)`;

const fmtNum = (n) => Number(n || 0).toLocaleString("ru-RU");
const fmtDate = (iso) => {
  if (!iso) return "—";
  try {
    return new Date(`${iso}T12:00:00`).toLocaleDateString("ru-RU", {
      day: "numeric", month: "long", year: "numeric",
    });
  } catch (e) {
    return iso;
  }
};

const emptyNewClient = () => ({
  first_name: "", last_name: "", phone: "", preset: "traincee", with_invite: true,
});

export default function CoachNotesImport() {
  const { user } = useUser();
  const navigate = useNavigate();
  const coachId = user?.telegram_id;
  // NB: хук отдаёт поле `loading` — его и переименовываем в capsLoading.
  // Раньше здесь стояло `{ coachMode, capsLoading }`, capsLoading был
  // undefined, и эффект ниже редиректил на «/» ещё до загрузки capabilities.
  const { coachMode, loading: capsLoading } = useCapabilities();
  useBackButton(true, () => navigate("/coach"));
  // Длинный разбор с липкой панелью снизу: панель навигации только мешает.
  useNavRouteMode(NAV_MODES.HIDDEN);

  const [text, setText] = useState("");
  const [clientHint, setClientHint] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [draft, setDraft] = useState(null);
  const [warnings, setWarnings] = useState([]);
  const [clients, setClients] = useState([]);
  const [targetMode, setTargetMode] = useState("existing");
  const [athleteId, setAthleteId] = useState("");
  const [newClient, setNewClient] = useState(emptyNewClient);
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!capsLoading && !coachMode) navigate("/", { replace: true });
  }, [capsLoading, coachMode, navigate]);

  const loadClients = useCallback(async () => {
    if (!coachId) return;
    try {
      const data = await getCoachClients(coachId);
      setClients(data.clients || []);
    } catch (e) {
      /* список клиентов не критичен для разбора заметки */
    }
  }, [coachId]);

  useEffect(() => { loadClients(); }, [loadClients]);

  const pollJob = async (jobId) => {
    const deadline = Date.now() + 5 * 60 * 1000;
    for (;;) {
      if (Date.now() > deadline) throw new Error("ИИ отвечает слишком долго — попробуйте ещё раз");
      await new Promise((r) => setTimeout(r, 1500));
      const job = await getAiJob(jobId);
      if (job.progress) setProgress(job.progress);
      if (job.status === "done") return job.template;
      if (job.status === "error") throw new Error(job.error || "Не удалось разобрать заметку");
    }
  };

  const parse = async () => {
    if (!coachId) return;
    if (text.trim().length < 10) {
      toast.error("Вставьте заметку целиком");
      return;
    }
    haptic("medium");
    setBusy(true);
    setProgress("Отправляем заметку ИИ…");
    setDraft(null);
    setResult(null);
    setWarnings([]);
    try {
      const started = await coachNotesParse(coachId, {
        text: text.trim(),
        client_name: clientHint.trim() || null,
      });
      const data = await pollJob(started.job_id);
      setDraft(data);
      setWarnings(data.warnings || []);
      if (data.client_name) setNewClient((p) => ({ ...p, first_name: data.client_name }));
      toast.success("Заметка разобрана — проверьте предпросмотр");
    } catch (e) {
      const detail = e?.response?.data?.detail || e?.message || "Не удалось разобрать заметку";
      toast.error(detail);
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  const patchDraft = async (workouts) => {
    if (!draft) return;
    try {
      const fresh = await updateCoachNotesDraft(coachId, draft.draft_id, { workouts });
      setDraft(fresh);
      setWarnings(fresh.warnings || []);
    } catch (e) {
      toast.error(e?.response?.data?.detail || "Не удалось сохранить правку");
    }
  };

  const updateWorkout = (idx, patch) => {
    const workouts = draft.workouts.map((w, i) => (i === idx ? { ...w, ...patch } : w));
    setDraft({ ...draft, workouts });
  };

  const commitWorkout = (idx) => {
    const workouts = draft.workouts.map((w, i) => (i === idx ? w : w));
    patchDraft(workouts);
  };

  const removeWorkout = (idx) => {
    const workouts = draft.workouts.filter((_, i) => i !== idx);
    if (!workouts.length) {
      toast.error("Должна остаться хотя бы одна тренировка");
      return;
    }
    patchDraft(workouts);
  };

  const removeExercise = (wIdx, eIdx) => {
    const workouts = draft.workouts.map((w, i) => {
      if (i !== wIdx) return w;
      return { ...w, exercises: w.exercises.filter((_, j) => j !== eIdx) };
    });
    if (!workouts[wIdx].exercises.length) {
      toast.error("В тренировке должно остаться хотя бы одно упражнение");
      return;
    }
    patchDraft(workouts);
  };

  const updateSet = (wIdx, eIdx, sIdx, patch) => {
    const workouts = draft.workouts.map((w, i) => {
      if (i !== wIdx) return w;
      return {
        ...w,
        exercises: w.exercises.map((e, j) => {
          if (j !== eIdx) return e;
          return {
            ...e,
            sets_scheme: e.sets_scheme.map((s, k) => (k === sIdx ? { ...s, ...patch } : s)),
          };
        }),
      };
    });
    setDraft({ ...draft, workouts });
  };

  const apply = async () => {
    if (!draft) return;
    if (targetMode === "existing" && !athleteId) {
      toast.error("Выберите клиента");
      return;
    }
    if (targetMode === "new" && !newClient.first_name.trim()) {
      toast.error("Укажите имя нового клиента");
      return;
    }
    haptic("medium");
    setApplying(true);
    try {
      const target = targetMode === "existing"
        ? { type: "existing", athlete_telegram_id: Number(athleteId) }
        : {
            type: "new",
            first_name: newClient.first_name.trim(),
            last_name: newClient.last_name.trim() || null,
            phone: newClient.phone.trim() || null,
            preset: newClient.preset,
            with_invite: newClient.with_invite,
          };
      const res = await applyCoachNotesDraft(coachId, {
        draft_id: draft.draft_id,
        target,
      });
      setResult(res);
      setDraft({ ...draft, status: "applied" });
      await loadClients();
      toast.success(`Сохранено тренировок: ${res.sessions.length}`);
    } catch (e) {
      toast.error(e?.response?.data?.detail || "Не удалось сохранить историю");
    } finally {
      setApplying(false);
    }
  };

  const copy = async (value, label) => {
    if (!value) return;
    haptic("light");
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} скопирован`);
    } catch (e) {
      toast.info(value);
    }
  };

  const totals = draft?.totals || null;
  const applied = draft?.status === "applied" || !!result;
  const existingClients = useMemo(
    () => clients.filter((c) => c.athlete && c.athlete.telegram_id),
    [clients],
  );

  return (
    <div className="cni-page" data-testid="coach-notes-page">
      <header className="cni-header">
        <button className="cni-back" onClick={() => navigate("/coach")} aria-label="Назад">
          <ArrowLeft size={22} />
        </button>
        <h1 className="cni-title">Импорт истории из заметок</h1>
      </header>

      <p className="cni-lead">
        Вставьте заметку тренера как есть — с датой, упражнениями, весами и
        комментариями. ИИ приведёт её к формату приложения, а вы проверите
        предпросмотр и прикрепите историю к клиенту.
      </p>

      <section className="cni-card">
        <label className="cni-label" htmlFor="cni-text">Заметка</label>
        <textarea
          id="cni-text"
          className="cni-textarea"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={SAMPLE}
          rows={10}
          maxLength={12000}
          data-testid="cni-text"
        />
        <div className="cni-row">
          <input
            className="cni-input"
            value={clientHint}
            onChange={(e) => setClientHint(e.target.value)}
            placeholder="Имя клиента (если его нет в заметке)"
            maxLength={120}
            data-testid="cni-client-hint"
          />
          <button
            className="cni-btn cni-btn-primary"
            onClick={parse}
            disabled={busy}
            data-testid="cni-parse"
          >
            <Sparkles size={16} /> {busy ? "Разбираем…" : "Разобрать с ИИ"}
          </button>
        </div>
        {busy && progress ? <div className="cni-progress">{progress}</div> : null}
        <button
          className="cni-link-btn"
          onClick={() => setText(SAMPLE)}
          type="button"
          data-testid="cni-sample"
        >
          <FileText size={14} /> Вставить пример
        </button>
      </section>

      {warnings.length ? (
        <section className="cni-warnings" data-testid="cni-warnings">
          {warnings.map((w, i) => (
            <div className="cni-warning" key={i}>⚠ {w}</div>
          ))}
        </section>
      ) : null}

      {draft ? (
        <>
          <section className="cni-summary" data-testid="cni-summary">
            <div className="cni-chip"><b>{totals?.workouts ?? 0}</b> тренировок</div>
            <div className="cni-chip"><b>{totals?.exercises ?? 0}</b> упражнений</div>
            <div className="cni-chip"><b>{totals?.sets ?? 0}</b> подходов</div>
            <div className="cni-chip"><b>{fmtNum(totals?.tonnage)}</b> кг тоннаж</div>
            {draft.source === "fallback" ? (
              <div className="cni-chip cni-chip-warn">без ИИ</div>
            ) : null}
          </section>

          {draft.workouts.map((w, wIdx) => (
            <section className="cni-workout" key={wIdx} data-testid={`cni-workout-${wIdx}`}>
              <div className="cni-workout-head">
                <input
                  className="cni-input cni-input-date"
                  type="date"
                  value={w.date || ""}
                  onChange={(e) => updateWorkout(wIdx, { date: e.target.value })}
                  onBlur={() => commitWorkout(wIdx)}
                  data-testid={`cni-date-${wIdx}`}
                />
                <input
                  className="cni-input cni-input-title"
                  value={w.title || ""}
                  placeholder="Название тренировки"
                  onChange={(e) => updateWorkout(wIdx, { title: e.target.value })}
                  onBlur={() => commitWorkout(wIdx)}
                />
                <button
                  className="cni-icon-btn"
                  onClick={() => removeWorkout(wIdx)}
                  aria-label="Удалить тренировку"
                  data-testid={`cni-remove-workout-${wIdx}`}
                >
                  <Trash2 size={16} />
                </button>
              </div>
              <div className="cni-workout-sub">
                {w.client_name ? <span>{w.client_name}</span> : null}
                <span>{fmtDate(w.date)}</span>
              </div>

              {w.exercises.map((e, eIdx) => (
                <div className="cni-ex" key={eIdx}>
                  <div className="cni-ex-head">
                    <span className="cni-ex-name">{e.name}</span>
                    {e.muscle_group ? <span className="cni-ex-tag">{e.muscle_group}</span> : null}
                    {/* Тренер видит в предпросмотре, что импорт склеил разные
                        написания одного упражнения — и может это отменить,
                        удалив лишнее упражнение вручную. */}
                    {(e.name_aliases || []).length ? (
                      <span
                        className="cni-ex-tag cni-tag-merge"
                        title={`Склеено с: ${(e.name_aliases || []).join(", ")}`}
                        data-testid={`cni-merged-${wIdx}-${eIdx}`}
                      >
                        +{(e.name_aliases || []).length} синоним
                      </span>
                    ) : null}
                    {e.variation_of ? (
                      <span
                        className="cni-ex-tag cni-tag-variation"
                        title={`Вариация: ${e.variation_of}`}
                        data-testid={`cni-variation-${wIdx}-${eIdx}`}
                      >
                        вар. {e.variation_label || ""}
                      </span>
                    ) : null}
                    <button
                      className="cni-icon-btn"
                      onClick={() => removeExercise(wIdx, eIdx)}
                      aria-label="Удалить упражнение"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <div className="cni-sets">
                    {(e.sets_scheme || []).map((s, sIdx) => (
                      <div className="cni-set" key={sIdx}>
                        <input
                          className="cni-input cni-input-num"
                          type="number"
                          inputMode="decimal"
                          value={s.weight ?? ""}
                          placeholder="кг"
                          onChange={(ev) => updateSet(wIdx, eIdx, sIdx, {
                            weight: ev.target.value === "" ? null : Number(ev.target.value),
                          })}
                          onBlur={() => commitWorkout(wIdx)}
                        />
                        <span className="cni-x">×</span>
                        <input
                          className="cni-input cni-input-num"
                          type="number"
                          inputMode="numeric"
                          value={s.sets ?? ""}
                          onChange={(ev) => updateSet(wIdx, eIdx, sIdx, {
                            sets: Number(ev.target.value) || 1,
                          })}
                          onBlur={() => commitWorkout(wIdx)}
                        />
                        <span className="cni-x">×</span>
                        <input
                          className="cni-input cni-input-num"
                          type="number"
                          inputMode="numeric"
                          value={s.reps ?? ""}
                          onChange={(ev) => updateSet(wIdx, eIdx, sIdx, {
                            reps: Number(ev.target.value) || 0,
                          })}
                          onBlur={() => commitWorkout(wIdx)}
                        />
                        {s.drop ? (
                          <span
                            className="cni-drop"
                            title={s.drop === 1
                              ? "Дроп-сет: здесь начинается сброс веса"
                              : "Дроп-сет: продолжение без отдыха"}
                            data-testid={`cni-drop-${wIdx}-${eIdx}-${sIdx}`}
                          >
                            {s.drop === 1 ? "дроп" : "↳"}
                          </span>
                        ) : null}
                        {s.notes ? <span className="cni-set-note">({s.notes})</span> : null}
                      </div>
                    ))}
                    {!(e.sets_scheme || []).length ? (
                      <span className="cni-set-note">без веса / не распознано</span>
                    ) : null}
                  </div>
                  {e.notes ? <div className="cni-ex-note">{e.notes}</div> : null}
                </div>
              ))}
            </section>
          ))}

          {!applied ? (
            <section className="cni-card" data-testid="cni-target">
              <h2 className="cni-h2">Куда сохранить историю</h2>
              <div className="cni-tabs">
                <button
                  className={`cni-tab ${targetMode === "existing" ? "is-active" : ""}`}
                  onClick={() => setTargetMode("existing")}
                  data-testid="cni-tab-existing"
                >
                  <Users size={15} /> Существующий клиент
                </button>
                <button
                  className={`cni-tab ${targetMode === "new" ? "is-active" : ""}`}
                  onClick={() => setTargetMode("new")}
                  data-testid="cni-tab-new"
                >
                  <UserRound size={15} /> Новый клиент
                </button>
              </div>

              {targetMode === "existing" ? (
                <div className="cni-field">
                  <label className="cni-label" htmlFor="cni-athlete">Клиент</label>
                  <select
                    id="cni-athlete"
                    className="cni-input"
                    value={athleteId}
                    onChange={(e) => setAthleteId(e.target.value)}
                    data-testid="cni-athlete-select"
                  >
                    <option value="">— выберите —</option>
                    {existingClients.map((c) => (
                      <option key={c.athlete.telegram_id} value={c.athlete.telegram_id}>
                        {[c.athlete.first_name, c.athlete.last_name].filter(Boolean).join(" ")}
                        {c.pending_activation ? " (ожидает входа)" : ""}
                      </option>
                    ))}
                  </select>
                  {!existingClients.length ? (
                    <div className="cni-hint">
                      Подопечных пока нет — создайте нового клиента на вкладке справа.
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="cni-new-client">
                  <div className="cni-field">
                    <label className="cni-label" htmlFor="cni-first">Имя *</label>
                    <input
                      id="cni-first"
                      className="cni-input"
                      value={newClient.first_name}
                      onChange={(e) => setNewClient((p) => ({ ...p, first_name: e.target.value }))}
                      maxLength={60}
                      data-testid="cni-new-first"
                    />
                  </div>
                  <div className="cni-field">
                    <label className="cni-label" htmlFor="cni-last">Фамилия</label>
                    <input
                      id="cni-last"
                      className="cni-input"
                      value={newClient.last_name}
                      onChange={(e) => setNewClient((p) => ({ ...p, last_name: e.target.value }))}
                      maxLength={60}
                    />
                  </div>
                  <div className="cni-field">
                    <label className="cni-label" htmlFor="cni-phone">Телефон</label>
                    <input
                      id="cni-phone"
                      className="cni-input"
                      value={newClient.phone}
                      onChange={(e) => setNewClient((p) => ({ ...p, phone: e.target.value }))}
                      maxLength={32}
                      placeholder="+7 …"
                    />
                  </div>
                  <div className="cni-field">
                    <label className="cni-label" htmlFor="cni-preset">Доступ клиента</label>
                    <select
                      id="cni-preset"
                      className="cni-input"
                      value={newClient.preset}
                      onChange={(e) => setNewClient((p) => ({ ...p, preset: e.target.value }))}
                      data-testid="cni-new-preset"
                    >
                      <option value="traincee">Ведёт тренер (силовые заполняет тренер)</option>
                      <option value="online_client">Онлайн-клиент (заполняет сам, план ведёт тренер)</option>
                      <option value="standalone">Самостоятельный (полный доступ)</option>
                    </select>
                  </div>
                  <label className="cni-check">
                    <input
                      type="checkbox"
                      checked={newClient.with_invite}
                      onChange={(e) => setNewClient((p) => ({ ...p, with_invite: e.target.checked }))}
                      data-testid="cni-new-invite"
                    />
                    <span>Выдать код доступа, чтобы клиент сразу увидел историю</span>
                  </label>
                </div>
              )}

              <button
                className="cni-btn cni-btn-primary cni-btn-wide"
                onClick={apply}
                disabled={applying}
                data-testid="cni-apply"
              >
                <Check size={16} />
                {applying ? "Сохраняем…" : `Сохранить ${totals?.workouts ?? 0} тренировок в историю`}
              </button>
            </section>
          ) : null}
        </>
      ) : null}

      {result ? (
        <section className="cni-result" data-testid="cni-result">
          <h2 className="cni-h2">История сохранена</h2>
          <div className="cni-result-client">
            {[result.athlete?.first_name, result.athlete?.last_name].filter(Boolean).join(" ")}
            {result.athlete?.pending_activation ? " · ожидает входа" : ""}
          </div>
          <ul className="cni-result-list">
            {result.sessions.map((s) => (
              <li key={s.session_id}>
                <span>{fmtDate(s.date)}</span>
                <span>{s.title}</span>
                <span className="cni-muted">{s.sets} подходов · {fmtNum(s.tonnage)} кг</span>
              </li>
            ))}
          </ul>

          {result.invite ? (
            <div className="cni-invite">
              <div className="cni-label">Код доступа для клиента</div>
              <div className="cni-invite-code" data-testid="cni-invite-code">
                {result.invite.code}
              </div>
              <div className="cni-row">
                <button className="cni-btn" onClick={() => copy(result.invite.code, "Код")}>
                  <Copy size={15} /> Код
                </button>
                {result.invite.deep_link ? (
                  <button className="cni-btn" onClick={() => copy(result.invite.deep_link, "Ссылка")}>
                    <Link2 size={15} /> Ссылка
                  </button>
                ) : null}
              </div>
              <p className="cni-hint">
                Клиент регистрируется и вводит код — история и программа сразу
                появятся в его аккаунте, а вы останетесь его тренером.
              </p>
            </div>
          ) : null}

          <div className="cni-row">
            <button
              className="cni-btn cni-btn-primary"
              onClick={() => navigate(`/coach/${result.athlete.telegram_id}/stats`)}
              data-testid="cni-open-client"
            >
              Открыть клиента
            </button>
            <button
              className="cni-btn"
              onClick={() => {
                setDraft(null);
                setResult(null);
                setText("");
                setWarnings([]);
              }}
            >
              <Plus size={15} /> Ещё заметка
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
