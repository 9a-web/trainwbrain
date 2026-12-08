import React, { useCallback, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Eye, Loader2, LogOut } from "@/lib/tabler-icons";
import { useAuth } from "@/context/AuthContext";
import { useCapabilities } from "@/hooks/useCapabilities";
import { useBackButton } from "@/hooks/useTelegramUI";
import HomeScreen from "@/components/HomeScreen";
import "./ClientDashboard.css";

/**
 * Главный экран в режиме «Клиент».
 *
 * Это ровно тот же главный экран, что видит тренер (HomeScreen): приветствие,
 * тренировочная серия, кардио за неделю и недельный план с тренировками.
 * Отличие — read-only по праву log_strength: офлайн-клиент (силовые заполняет
 * тренер) видит режим просмотра, онлайн-клиент логирует тренировки сам.
 */
export default function ClientDashboard() {
  const { switchMode } = useAuth();
  const { capabilities, can } = useCapabilities();
  const navigate = useNavigate();
  const [leavingPreview, setLeavingPreview] = useState(false);

  // Пока capabilities не загрузились, считаем экран клиентским (без прав на
  // редактирование), чтобы кнопка «Начать» не мелькала до ответа бэкенда.
  // Read-only определяется ФАКТИЧЕСКИМ правом log_strength, а не уровнем
  // доступа: у онлайн-клиента (coach_managed + выданный log_strength) свои
  // тренировки логирует он сам, а офлайн-клиент (traincee, log_strength=false)
  // остаётся read-only — за него силовые заполняет тренер.
  const clientPreview = capabilities?.active_mode === "client";
  const readOnly = !capabilities || clientPreview || !can("log_strength");

  const exitPreview = useCallback(async () => {
    if (leavingPreview) return;
    setLeavingPreview(true);
    try {
      let previous = "athlete";
      try {
        previous = window.localStorage.getItem("twb:preview_return_mode") || "athlete";
        window.localStorage.removeItem("twb:preview_return_mode");
      } catch (e) {
        /* no-op */
      }
      if (previous === "client") previous = "athlete";
      await switchMode(previous);
      navigate("/", { replace: true });
    } catch (e) {
      setLeavingPreview(false);
    }
  }, [leavingPreview, switchMode, navigate]);

  useBackButton(clientPreview, exitPreview);

  const previewBar = clientPreview ? (
    <section className="client-preview-bar" data-testid="client-preview-bar">
      <div>
        <Eye size={16} />
        <span>
          <b>Предпросмотр клиента</b> — так интерфейс видит ваш клиент. Показаны
          данные вашего аккаунта.
        </span>
      </div>
      <button
        type="button"
        onClick={exitPreview}
        disabled={leavingPreview}
        data-testid="exit-client-preview"
      >
        {leavingPreview ? <Loader2 size={14} className="twb-spin" /> : <LogOut size={14} />} Выйти
      </button>
    </section>
  ) : null;

  return (
    <HomeScreen
      readOnly={readOnly}
      showPlan={can("view_strength")}
      notice={previewBar}
    />
  );
}
