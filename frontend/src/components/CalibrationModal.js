import React, { useState, useCallback, useEffect } from "react";
import { X, Dumbbell, CheckCircle, ArrowRight, RotateCw, AlertCircle, BarChart3 } from "@/lib/tabler-icons";
import { toast } from "@/lib/toast";
import {
  startCalibration as apiStartCalibration,
  submitCalibrationAttempt as apiSubmitAttempt,
  getCalibrationByExercise as apiGetCalibrationByExercise,
} from "@/api";
import { haptic, hapticNotify } from "@/lib/platform";
import { apiErrorText } from "@/lib/apiError";
import { useNavOverlay } from "@/context/NavChromeContext";
import "./CalibrationModal.css";

const FEELING_OPTIONS = [
  { value: "light", label: "Легко", emoji: "😊", desc: "Ещё много сил осталось" },
  { value: "target", label: "В самый раз", emoji: "💪", desc: "Хороший рабочий подход" },
  { value: "heavy", label: "Тяжело", emoji: "😤", desc: "Еле дожал, но сделал" },
  { value: "failed", label: "Не смог", emoji: "😵", desc: "Не осилил ни одного повтора" },
];

export default function CalibrationModal({ open, onClose, exercise, athleteId }) {
  // Пока идёт калибровка, панель навигации внизу не нужна: она лежит поверх
  // кнопок шага и сбивает с толку.
  useNavOverlay(open);
  // Шаги: setup | attempt | result | done
  const [step, setStep] = useState("setup");
  const [busy, setBusy] = useState(false);
  const [pointId, setPointId] = useState(null);

  // Настройки цели
  const [targetMinReps, setTargetMinReps] = useState(6);
  const [targetMaxReps, setTargetMaxReps] = useState(8);
  const [targetRpe, setTargetRpe] = useState(7.5);
  const [startWeight, setStartWeight] = useState("");

  // Текущая попытка
  const [weight, setWeight] = useState("");
  const [reps, setReps] = useState("");
  const [rpe, setRpe] = useState(7);
  const [feeling, setFeeling] = useState(null);

  // Результаты
  const [attempts, setAttempts] = useState([]);
  const [aiResponse, setAiResponse] = useState(null);
  const [suggestedWeight, setSuggestedWeight] = useState(null);
  const [error, setError] = useState(null);

  // Сброс при открытии
  useEffect(() => {
    if (!open) return;
    setStep("setup");
    setBusy(false);
    setPointId(null);
    setAttempts([]);
    setAiResponse(null);
    setError(null);
    setTargetMinReps(6);
    setTargetMaxReps(8);
    setTargetRpe(7.5);
    setStartWeight("");
    setWeight("");
    setReps("");
    setRpe(7);
    setFeeling(null);
    setSuggestedWeight(null);

    // Если есть свежая калибровка — покажем её summary
    if (exercise?.slug) {
      apiGetCalibrationByExercise(exercise.slug)
        .then((point) => {
          if (point && point.status === "completed") {
            setSuggestedWeight(point.working_weight);
            setStep("done");
          }
        })
        .catch(() => {});
    }
  }, [open, exercise?.slug]);

  const handleStart = useCallback(async () => {
    if (!exercise?.slug) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiStartCalibration({
        exercise_slug: exercise.slug,
        target_min_reps: targetMinReps,
        target_max_reps: targetMaxReps,
        target_rpe: targetRpe,
        start_weight: startWeight ? Number(startWeight) : null,
      });
      setPointId(res.id);
      setSuggestedWeight(res.suggested_weight);
      setWeight(String(res.suggested_weight));
      setStep("attempt");
    } catch (e) {
      setError(apiErrorText(e, "Не удалось начать калибровку"));
    } finally {
      setBusy(false);
    }
  }, [exercise?.slug, targetMinReps, targetMaxReps, targetRpe, startWeight]);

  const handleSubmitAttempt = useCallback(async () => {
    if (!pointId || !weight || !reps) {
      setError("Укажите вес и количество повторов");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await apiSubmitAttempt(pointId, {
        weight: Number(weight),
        reps: Number(reps),
        rpe: rpe || null,
        feeling: feeling || null,
      });
      setAiResponse(res);
      setAttempts((prev) => [
        ...prev,
        { weight: Number(weight), reps: Number(reps), rpe, feeling, ai: res },
      ]);
      if (res.status === "found") {
        setSuggestedWeight(res.working_weight || Number(weight));
        setStep("done");
        hapticNotify("success");
      } else if (res.adjustment_kg) {
        const newW = Math.round((Number(weight) + res.adjustment_kg) / 2.5) * 2.5;
        setSuggestedWeight(Math.max(0.5, newW));
        setStep("result");
      } else {
        setStep("result");
      }
    } catch (e) {
      setError(apiErrorText(e, "Ошибка при отправке попытки"));
    } finally {
      setBusy(false);
    }
  }, [pointId, weight, reps, rpe, feeling]);

  const handleRetry = useCallback(() => {
    setWeight(String(suggestedWeight || ""));
    setReps("");
    setRpe(7);
    setFeeling(null);
    setAiResponse(null);
    setStep("attempt");
    haptic("light");
  }, [suggestedWeight]);

  const handleFinish = useCallback(() => {
    haptic("light");
    if (onClose) onClose(suggestedWeight);
  }, [suggestedWeight, onClose]);

  if (!open) return null;

  const exName = exercise?.name || exercise?.slug || "Упражнение";

  return (
    <div className="cal-modal-overlay" onClick={() => onClose?.()} data-testid="cal-modal-overlay">
      <div className="cal-modal" onClick={(e) => e.stopPropagation()} data-testid="cal-modal">
        <button className="cal-close" onClick={() => onClose?.()} aria-label="Закрыть">
          <X size={20} />
        </button>

        <div className="cal-header">
          <Dumbbell size={18} className="cal-header-icon" />
          <h2 className="cal-title">Калибровка: {exName}</h2>
        </div>

        {/* Шаг 1: Настройка */}
        {step === "setup" && (
          <div className="cal-body">
            <p className="cal-desc">
              Пошагово подберём рабочий вес для {exName}. Спортсмен выполняет подход,
              вы вводите результат, а ИИ-ассистент корректирует вес.
            </p>

            {suggestedWeight ? (
              <div className="cal-existing">
                <CheckCircle size={16} />
                <span>
                  Есть калибровка: <strong>{suggestedWeight} кг</strong>. 
                  Можно начать заново, если вес перестал подходить.
                </span>
              </div>
            ) : null}

            <div className="cal-field-group">
              <label className="cal-label">Целевой диапазон повторов</label>
              <div className="cal-range-inputs">
                <input
                  type="number" min={1} max={30}
                  className="cal-input cal-input-sm"
                  value={targetMinReps}
                  onChange={(e) => setTargetMinReps(Math.max(1, Math.min(30, Number(e.target.value))))}
                />
                <span className="cal-range-sep">—</span>
                <input
                  type="number" min={1} max={30}
                  className="cal-input cal-input-sm"
                  value={targetMaxReps}
                  onChange={(e) => setTargetMaxReps(Math.max(1, Math.min(30, Number(e.target.value))))}
                />
              </div>
            </div>

            <div className="cal-field-group">
              <label className="cal-label">Целевой RPE (1-10)</label>
              <input
                type="range" min={5} max={9.5} step={0.5}
                className="cal-slider"
                value={targetRpe}
                onChange={(e) => setTargetRpe(Number(e.target.value))}
              />
              <span className="cal-slider-label">{targetRpe}</span>
            </div>

            {error && <div className="cal-error">{error}</div>}

            <button
              className="cal-btn cal-btn-primary"
              onClick={handleStart}
              disabled={busy}
              data-testid="cal-start-btn"
            >
              {busy ? "Загрузка..." : "Начать калибровку"}
            </button>
          </div>
        )}

        {/* Шаг 2: Ввод попытки */}
        {step === "attempt" && (
          <div className="cal-body">
            <div className="cal-prompt">
              <span className="cal-prompt-icon">🏋️</span>
              <span>
                Попытка #{attempts.length + 1}: выполните подход с весом{" "}
                <strong>{suggestedWeight || "?"} кг</strong> на{" "}
                {targetMinReps}-{targetMaxReps} повторов
              </span>
            </div>

            <div className="cal-field-row">
              <div className="cal-field-group cal-field-half">
                <label className="cal-label">Вес, кг</label>
                <input
                  type="number" min={0.5} step={2.5}
                  className="cal-input"
                  value={weight}
                  onChange={(e) => setWeight(e.target.value)}
                  placeholder="65"
                />
              </div>
              <div className="cal-field-group cal-field-half">
                <label className="cal-label">Повторов</label>
                <input
                  type="number" min={1} max={100}
                  className="cal-input"
                  value={reps}
                  onChange={(e) => setReps(e.target.value)}
                  placeholder="8"
                />
              </div>
            </div>

            <div className="cal-field-group">
              <label className="cal-label">RPE (1-10)</label>
              <div className="cal-rpe-row">
                <input
                  type="range" min={1} max={10} step={0.5}
                  className="cal-slider"
                  value={rpe}
                  onChange={(e) => setRpe(Number(e.target.value))}
                />
                <span className="cal-slider-label">{rpe}</span>
              </div>
              <div className="cal-rpe-hint">
                {rpe <= 3 ? "Очень легко" : rpe <= 5 ? "Легко" : rpe <= 6.5 ? "Норма" : rpe <= 8.5 ? "Тяжело" : "Предельно"}
              </div>
            </div>

            <div className="cal-field-group">
              <label className="cal-label">Ощущения</label>
              <div className="cal-feeling-row">
                {FEELING_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`cal-feeling-btn ${feeling === opt.value ? "active" : ""}`}
                    onClick={() => { setFeeling(opt.value); haptic("light"); }}
                    data-testid={`cal-feeling-${opt.value}`}
                  >
                    <span className="cal-feeling-emoji">{opt.emoji}</span>
                    <span className="cal-feeling-label">{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {error && <div className="cal-error">{error}</div>}

            <button
              className="cal-btn cal-btn-primary"
              onClick={handleSubmitAttempt}
              disabled={busy || !weight || !reps}
              data-testid="cal-submit-attempt"
            >
              {busy ? (
                <span className="cal-spinner">⏳</span>
              ) : (
                <>
                  <ArrowRight size={16} /> Оценить подход
                </>
              )}
            </button>
          </div>
        )}

        {/* Шаг 3: Результат AI-оценки */}
        {step === "result" && aiResponse && (
          <div className="cal-body">
            <div className={`cal-status-badge cal-status-${aiResponse.status}`}>
              {aiResponse.status === "too_light" && "😊 Слишком легко"}
              {aiResponse.status === "too_heavy" && "😵 Слишком тяжело"}
              {aiResponse.status === "found" && "🎯 Рабочий вес найден!"}
              {aiResponse.status === "unknown" && "🤔 Недостаточно данных"}
            </div>

            <div className="cal-assessment">
              <BarChart3 size={14} />
              <span>{aiResponse.assessment}</span>
            </div>

            {aiResponse.explanation && (
              <div className="cal-explanation">
                <AlertCircle size={14} />
                <span>{aiResponse.explanation}</span>
              </div>
            )}

            <div className="cal-attempts-list">
              <h4>Попытки:</h4>
              {attempts.map((a, i) => (
                <div key={i} className="cal-attempt-item">
                  <span className="cal-attempt-num">#{i + 1}</span>
                  <span>
                    {a.weight} кг × {a.reps} повторов
                    {a.rpe ? `, RPE ${a.rpe}` : ""}
                  </span>
                  <span className={`cal-attempt-status cal-status-${a.ai?.status}`}>
                    {a.ai?.status === "found" ? "✓" : a.ai?.status === "too_light" ? "↑" : a.ai?.status === "too_heavy" ? "↓" : "?"}
                  </span>
                </div>
              ))}
            </div>

            {error && <div className="cal-error">{error}</div>}

            <div className="cal-actions">
              <button
                className="cal-btn cal-btn-secondary"
                onClick={handleRetry}
                data-testid="cal-retry-btn"
              >
                <RotateCw size={14} /> Повторить ({suggestedWeight ? `${suggestedWeight} кг` : "новый вес"})
              </button>
              <button
                className="cal-btn cal-btn-primary"
                onClick={handleFinish}
                data-testid="cal-finish-btn"
              >
                Завершить
              </button>
            </div>
          </div>
        )}

        {/* Шаг 4: Завершено */}
        {step === "done" && (
          <div className="cal-body">
            <div className="cal-done-icon">
              <CheckCircle size={48} />
            </div>
            <h3 className="cal-done-title">Калибровка завершена</h3>
            <div className="cal-done-result">
              <div className="cal-done-stat">
                <span className="cal-done-stat-value">{suggestedWeight}</span>
                <span className="cal-done-stat-label">рабочий вес, кг</span>
              </div>
              <div className="cal-done-stat">
                <span className="cal-done-stat-value">{targetMinReps}-{targetMaxReps}</span>
                <span className="cal-done-stat-label">повторов</span>
              </div>
              <div className="cal-done-stat">
                <span className="cal-done-stat-value">RPE {targetRpe}</span>
                <span className="cal-done-stat-label">целевая нагрузка</span>
              </div>
            </div>
            <p className="cal-done-note">
              Рабочий вес {suggestedWeight} кг будет использоваться в карточке упражнения
              и при подборе следующего плана.
            </p>
            <button
              className="cal-btn cal-btn-primary"
              onClick={handleFinish}
              data-testid="cal-done-close"
            >
              Готово
            </button>
          </div>
        )}
      </div>
    </div>
  );
}