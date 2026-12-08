import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  ArrowRight,
  Dumbbell,
  KeyRound,
  Loader2,
  Users,
} from "@/lib/tabler-icons";
import { toast } from "@/lib/toast";
import { redeemInvite, checkInvite } from "@/api";
import { useAuth } from "@/context/AuthContext";
import { haptic, hapticNotify } from "@/lib/platform";
import AuthExperience from "@/components/auth/AuthExperience";
import { useAuthTransition } from "@/components/auth/AuthTransition";
import "@/pages/Onboarding.css";

const PENDING_INVITE_KEY = "twb_pending_invite";

const errText = (err) => {
  const status = err && err.response && err.response.status;
  const d = err && err.response && err.response.data && err.response.data.detail;
  const msg = typeof d === "string" ? d : "";
  const low = msg.toLowerCase();
  if (low.includes("expired") || low.includes("просроч")) return "Код просрочен.";
  if (low.includes("used") || low.includes("max") || low.includes("использован"))
    return "Этот код уже использован.";
  if (low.includes("revoked") || low.includes("отозван")) return "Код отозван администратором.";
  if (status === 404) return "Код не найден. Проверьте написание.";
  if (status === 400 || status === 422) return "Код неверный. Проверьте написание.";
  return msg || "Не удалось применить код. Попробуйте ещё раз.";
};

function InviteForm() {
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const { play } = useAuthTransition();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [focused, setFocused] = useState(false);
  const [codeInfo, setCodeInfo] = useState(null);

  // Код из deep-link (?startapp=invite_...) подставляем сразу.
  useEffect(() => {
    let pending = null;
    try {
      pending = window.localStorage.getItem(PENDING_INVITE_KEY);
    } catch (e) {
      /* no-op */
    }
    if (pending) setCode(pending);
  }, []);

  // Персональный код, выпущенный тренером для конкретного клиента: показываем
  // имя, чтобы человек убедился, что входит в свой аккаунт (и увидел историю).
  useEffect(() => {
    const value = code.trim().toUpperCase();
    if (value.length < 6 || isAuthenticated) {
      setCodeInfo(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const info = await checkInvite(value);
        if (!cancelled) setCodeInfo(info && info.valid ? info : null);
      } catch (e) {
        if (!cancelled) setCodeInfo(null);
      }
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [code, isAuthenticated]);

  const apply = async (e) => {
    e.preventDefault();
    const value = code.trim().toUpperCase();
    if (!value || busy) return;
    setError("");
    setBusy(true);
    haptic("medium");
    try {
      if (isAuthenticated) {
        // Уже вошли — сразу применяем код (получаем доступ).
        const res = await redeemInvite(value);
        try {
          window.localStorage.setItem("twb_capabilities", JSON.stringify(res || {}));
        } catch (err) {
          /* no-op */
        }
        hapticNotify("success");
        toast.success("Код применён. Добро пожаловать!");
        navigate("/", { replace: true });
      } else {
        // Гость: проверяем код без авторизации, запоминаем и ведём на вход.
        await checkInvite(value);
        try {
          window.localStorage.setItem(PENDING_INVITE_KEY, value);
        } catch (err) {
          /* no-op */
        }
        hapticNotify("success");
        toast.success("Код верный. Войдите, чтобы продолжить.");
        // Уходим «в коридор»: карточка/витрина уходят вглубь, затем роут.
        play(() => navigate("/login", { replace: true }));
      }
    } catch (err) {
      setError(errText(err));
      hapticNotify("error");
      setBusy(false);
    }
  };

  return (
    <div className="onb-body reveal-stagger" data-testid="onboarding-page">
      <div className="xa-head"><h1 className="xa-title onb-title">
          АКТИВИРОВАТЬ <em>ДОСТУП</em>
        </h1>
        <p className="xa-sub">
          Введите код, который выдал тренер или администратор, — он откроет нужный уровень.
        </p>
      </div>

      <div className="xa-paths">
        <div className="xa-path" data-testid="onb-path-managed">
          <span className="xa-path-ic is-managed">
            <Users size={16} />
          </span>
          <div>
            <b>С тренером</b>
            <span>Тренер ведёт силовые и план. Вы заполняете кардио и питание, видите отчёты.</span>
          </div>
        </div>
        <div className="xa-path" data-testid="onb-path-standalone">
          <span className="xa-path-ic is-standalone">
            <Dumbbell size={16} />
          </span>
          <div>
            <b>Самостоятельно</b>
            <span>Полный доступ: свои программы, план, силовые, кардио, питание и аналитика.</span>
          </div>
        </div>
      </div>

      <form className="xa-form" onSubmit={apply}>
        <div
          className={`xa-field xa-field-code${focused ? " is-focused" : ""}${
            error ? " is-invalid" : ""
          }`}
        >
          <span className="xa-field-icon" aria-hidden="true">
            <KeyRound size={16} />
          </span>
          <input
            className="xa-input"
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder="TWB-XXXXXX"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={20}
            aria-label="Код приглашения"
            data-testid="invite-code-input"
          />
        </div>

        {codeInfo && (codeInfo.client_name || codeInfo.personal) ? (
          <div className="xa-codeinfo" data-testid="onboarding-code-info">
            <Users size={14} />
            <span>
              {codeInfo.client_name
                ? `Код клиента: ${codeInfo.client_name}. История и программа уже готовы — войдите, чтобы увидеть.`
                : "Персональный код клиента: история тренировок уже загружена тренером."}
            </span>
          </div>
        ) : null}

        {error ? (
          <div className="xa-error" role="alert" data-testid="onboarding-error">
            <AlertCircle size={14} />
            <span>{error}</span>
          </div>
        ) : null}

        <button
          type="submit"
          className="xa-btn xa-btn-primary"
          disabled={busy || !code.trim()}
          data-testid="apply-code-btn"
        >
          {busy ? <Loader2 size={17} className="xa-spin" /> : null}
          <span>{busy ? "Проверяем…" : "Применить код"}</span>
          {!busy ? <ArrowRight size={16} className="onb-arrow" /> : null}
        </button>
      </form>

      <p className="xa-hint">
        Нет кода? Обратитесь к своему тренеру или администратору приложения.
      </p>
    </div>
  );
}

export default function Onboarding() {
  return (
    <AuthExperience variant="invite">
      <InviteForm />
    </AuthExperience>
  );
}