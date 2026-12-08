import React, { useState, useEffect, useCallback } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "@/lib/toast";
import { ArrowLeft, Users, Wand2 } from "@/lib/tabler-icons";
import { useUser } from "@/context/UserContext";
import { getUserById, getCoachClients } from "@/api";
import { useCapabilities } from "@/hooks/useCapabilities";
import { useBackButton } from "@/hooks/useTelegramUI";
import DateSelector from "@/components/DateSelector";
import AutoPlanModal from "@/components/AutoPlanModal";
import { haptic } from "@/lib/platform";
// Внизу — липкая панель записи: фиксированная навигация её перекрывала.
import { NAV_MODES, useNavRouteMode } from "@/context/NavChromeContext";
import "./Coach.css";
import "./CoachDiary.css";

const avatarFor = (a) => {
  if (a?.picture) return a.picture;
  const name = encodeURIComponent(a?.first_name || "U");
  return `https://ui-avatars.com/api/?name=${name}&background=FF6B00&color=fff&size=80&bold=true`;
};

/**
 * CoachDiary — «Дневник тренера».
 *
 * Страница-обёртка: выбор подопечного + живая доска записи (CoachDiaryBoard).
 * Тот же компонент используется на главном экране тренера, поэтому дизайн
 * карточек упражнений полностью совпадает с главным экраном.
 */
export default function CoachDiary() {
  const { athleteId } = useParams();
  const [searchParams] = useSearchParams();
  const urlAid = athleteId ? Number(athleteId) : (searchParams.get("athlete") ? Number(searchParams.get("athlete")) : null);
  const { user } = useUser();
  const coachId = user?.telegram_id;
  const navigate = useNavigate();
  // Экран ведёт запись вживую — нижняя панель тут только мешает.
  useNavRouteMode(NAV_MODES.HIDDEN);

  // Страховка: тренерские экраны доступны только в режиме тренера.
  const { loading: capsLoading, coachMode } = useCapabilities();
  useEffect(() => {
    if (!capsLoading && !coachMode) navigate("/", { replace: true });
  }, [capsLoading, coachMode, navigate]);

  const [clients, setClients] = useState([]);
  const [clientsLoading, setClientsLoading] = useState(true);
  const [selectedAid, setSelectedAid] = useState(urlAid);
  const [athlete, setAthlete] = useState(null);
  const [autoPlanOpen, setAutoPlanOpen] = useState(false);

  useBackButton(true, () => navigate(selectedAid ? `/coach/${selectedAid}` : "/coach"));

  // Список подопечных
  useEffect(() => {
    if (!coachId) return;
    setClientsLoading(true);
    getCoachClients(coachId)
      .then((data) => {
        const list = data.clients || [];
        setClients(list);
        if (urlAid && list.some((c) => c.athlete?.telegram_id === urlAid)) {
          setSelectedAid(urlAid);
        } else if (!urlAid && list.length === 1) {
          setSelectedAid(list[0].athlete?.telegram_id || null);
        }
      })
      .catch(() => toast.error("Не удалось загрузить подопечных"))
      .finally(() => setClientsLoading(false));
  }, [coachId, urlAid]);

  // Профиль выбранного подопечного
  useEffect(() => {
    if (!selectedAid) { setAthlete(null); return undefined; }
    let alive = true;
    const fromList = clients.find((c) => c.athlete?.telegram_id === selectedAid)?.athlete || null;
    setAthlete(fromList);
    getUserById(selectedAid)
      .then((a) => { if (alive && a) setAthlete(a); })
      .catch(() => {});
    return () => { alive = false; };
  }, [selectedAid, clients]);

  const selectClient = useCallback((a) => {
    haptic("light");
    setSelectedAid(a.telegram_id);
  }, []);

  return (
    <div className="coach-diary-page" data-testid="coach-diary-page">
      <header className="cd-header">
        <button className="cd-back" onClick={() => navigate(selectedAid ? `/coach/${selectedAid}` : "/coach")} aria-label="Назад">
          <ArrowLeft size={22} />
        </button>
        <h1 className="cd-title">Дневник тренера</h1>
        <span className="cd-header-date">в реальном времени</span>
      </header>

      {/* Выбор подопечного */}
      <div className="cd-client-select">
        <div className="cd-client-select-label"><Users size={14} /> Подопечный</div>
        {clientsLoading ? (
          <div className="cd-client-select-empty">Загружаю…</div>
        ) : clients.length === 0 ? (
          <div className="cd-client-select-empty">
            Пока нет подопечных — пригласите спортсмена в кабинете тренера.
          </div>
        ) : (
          <div className="cd-avatar-scroll">
            {clients.map((c) => {
              const a = c.athlete || {};
              const active = a.telegram_id === selectedAid;
              return (
                <button
                  key={a.telegram_id}
                  type="button"
                  className={`cd-avatar-card ${active ? "active" : ""}`}
                  onClick={() => selectClient(a)}
                  data-testid={`cd-client-${a.telegram_id}`}
                >
                  <span className="cd-avatar-ring">
                    <img className="cd-avatar-img" src={avatarFor(a)} alt="" />
                  </span>
                  <span className="cd-avatar-name">{a.first_name || "Клиент"}</span>
                  {c.plan?.name ? <span className="cd-avatar-plan">{c.plan.name}</span> : null}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {!selectedAid ? (
        <div className="cd-empty" data-testid="cd-no-client">
          <div className="cd-empty-ico"><Users size={26} /></div>
          <p className="cd-empty-title">Выберите подопечного</p>
          <p className="cd-empty-sub">
            Дневник работает и без тренировочной программы — можно записывать
            любые упражнения вживую или после тренировки.
          </p>
        </div>
      ) : (
        <>
          <div className="cd-athlete">
            <img className="cd-ava" src={avatarFor(athlete)} alt="" />
            <div>
              <div className="cd-athlete-name">{athlete?.first_name || "Спортсмен"}</div>
              <div className="cd-athlete-sub">
                {athlete?.username ? `@${athlete.username}` : "Запись тренировки подопечного"}
              </div>
            </div>
            <button
              type="button"
              className="cd-autoplan-btn"
              onClick={() => { haptic("light"); setAutoPlanOpen(true); }}
              data-testid="cd-open-autoplan"
            >
              <Wand2 size={15} /> Автоплан
            </button>
          </div>

          <DateSelector
            coachId={coachId}
            athlete={{ ...(athlete || {}), telegram_id: selectedAid }}
            diaryMode
            onRequestPlan={() => setAutoPlanOpen(true)}
          />
        </>
      )}

      <AutoPlanModal
        open={autoPlanOpen}
        onClose={() => setAutoPlanOpen(false)}
        coachId={coachId}
        athlete={{ ...(athlete || {}), telegram_id: selectedAid }}
      />
    </div>
  );
}
