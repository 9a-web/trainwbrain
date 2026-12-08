import React from "react";
import { Scale, AlertTriangle } from "@/lib/tabler-icons";

/**
 * CalibrationIndicator — бейдж калибровки в карточке упражнения.
 *
 * Показывает:
 * - ⚖️ X кг — если есть свежая калибровка (< 4 недель)
 * - ⚠️ — если калибровка устарела (> 4 недель)
 * - ничего — если нет калибровки
 */
export default function CalibrationIndicator({ calibration, onClick }) {
  if (!calibration || calibration.status !== "completed") return null;

  const daysSince = calibration.calibrated_at
    ? Math.floor(
        (Date.now() - new Date(calibration.calibrated_at).getTime()) /
          (1000 * 60 * 60 * 24)
      )
    : null;

  const outdated = daysSince !== null && daysSince > 28;

  if (outdated) {
    return (
      <button
        type="button"
        className="cal-indicator outdated"
        onClick={onClick}
        title={`Калибровка была ${daysSince} дн. назад — пора обновить`}
        data-testid="cal-indicator-outdated"
      >
        <AlertTriangle size={12} />
        <span>Калибровка устарела</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      className="cal-indicator"
      onClick={onClick}
      title={`Рабочий вес: ${calibration.working_weight} кг, ${daysSince !== null ? `${daysSince} дн. назад` : ""}`}
      data-testid="cal-indicator"
    >
      <Scale size={12} />
      <span>{calibration.working_weight} кг</span>
      {daysSince !== null && daysSince <= 1 && (
        <span className="cal-indicator-fresh">свежая</span>
      )}
    </button>
  );
}