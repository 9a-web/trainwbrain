import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Send,
  Sparkles,
  User,
} from "@/lib/tabler-icons";
import { useAuth } from "@/context/AuthContext";
import { haptic, hapticNotify } from "@/lib/platform";
import AuthExperience from "@/components/auth/AuthExperience";
import { useAuthTransition } from "@/components/auth/AuthTransition";
import "@/pages/Login.css";

/** Иконка Google инлайном: ноль сетевых запросов, корректные пропорции. */
const GoogleIcon = () => (
  <svg viewBox="0 0 48 48" width="16" height="16" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M45.12 24.5c0-1.56-.14-3.06-.4-4.5H24v8.51h11.84c-.51 2.75-2.06 5.08-4.39 6.64v5.52h7.11c4.16-3.83 6.56-9.47 6.56-16.17z"
    />
    <path
      fill="#34A853"
      d="M24 46c5.94 0 10.92-1.97 14.56-5.33l-7.11-5.52c-1.97 1.32-4.49 2.1-7.45 2.1-5.73 0-10.58-3.87-12.31-9.07H4.34v5.7C7.96 41.07 15.4 46 24 46z"
    />
    <path
      fill="#FBBC05"
      d="M11.69 28.18C11.25 26.86 11 25.45 11 24s.25-2.86.69-4.18v-5.7H4.34C2.85 17.09 2 20.45 2 24s.85 6.91 2.34 9.88l7.35-5.7z"
    />
    <path
      fill="#EA4335"
      d="M24 10.75c3.23 0 6.13 1.11 8.41 3.29l6.31-6.31C34.91 4.18 29.93 2 24 2 15.4 2 7.96 6.93 4.34 14.12l7.35 5.7c1.73-5.2 6.58-9.07 12.31-9.07z"
    />
  </svg>
);

/** 1 — слабый, 2 — нормальный, 3 — надёжный. */
const strengthOf = (pwd) => {
  if (!pwd) return 0;
  let score = 0;
  if (pwd.length >= 6) score += 1;
  if (pwd.length >= 10) score += 1;
  if (/[A-Za-zА-Яа-я]/.test(pwd) && /\d/.test(pwd)) score += 1;
  if (/[^\w\s]/.test(pwd) || pwd.length >= 14) score = Math.min(3, score + 1);
  return Math.max(1, Math.min(3, score));
};
const STRENGTH_LABEL = ["", "СЛАБЫЙ", "НОРМА", "НАДЁЖНЫЙ"];

/** Поле с иконкой, focus-состоянием и опциональной кнопкой справа. */
function Field({ icon, action, focused, children, className = "" }) {
  return (
    <div className={`xa-field${focused ? " is-focused" : ""} ${className}`}>
      <span className="xa-field-icon" aria-hidden="true">
        {icon}
      </span>
      {children}
      {action}
    </div>
  );
}

function LoginForm({ mode = "login", onModeChange }) {
  const {
    loginEmail,
    registerEmail,
    loginTelegram,
    loginGoogle,
    isTelegramAvailable,
  } = useAuth();
  const { play } = useAuthTransition();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState("");
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [focusField, setFocusField] = useState("");
  const [capsLock, setCapsLock] = useState(false);
  const emailRef = useRef(null);

  const isRegister = mode === "register";
  const strength = isRegister ? strengthOf(password) : 0;

  // Ошибку Google OAuth (отказ/сбой проверки) показываем на экране входа.
  useEffect(() => {
    try {
      const ge = window.sessionStorage.getItem("twb_google_error");
      if (ge) {
        window.sessionStorage.removeItem("twb_google_error");
        setError(ge);
      }
    } catch (e) {
      /* no-op */
    }
  }, []);

  const errText = (err, fallback) => {
    const d = err && err.response && err.response.data && err.response.data.detail;
    return typeof d === "string" ? d : fallback;
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    setBusyAction("email");
    haptic("light");
    try {
      if (isRegister) {
        await registerEmail(email.trim(), password, name.trim());
      } else {
        await loginEmail(email.trim(), password);
      }
      hapticNotify("success");
    } catch (err) {
      setError(
        errText(
          err,
          isRegister
            ? "Не удалось создать аккаунт. Проверьте данные."
            : "Не удалось войти. Проверьте данные."
        )
      );
      hapticNotify("error");
    } finally {
      setBusy(false);
      setBusyAction("");
    }
  };

  const onTelegram = async () => {
    setError("");
    setBusy(true);
    setBusyAction("telegram");
    haptic("medium");
    try {
      await loginTelegram();
      hapticNotify("success");
    } catch (err) {
      setError("Не удалось войти через Telegram.");
      hapticNotify("error");
    } finally {
      setBusy(false);
      setBusyAction("");
    }
  };

  const onGoogle = async () => {
    setError("");
    setBusy(true);
    setBusyAction("google");
    haptic("light");
    try {
      await loginGoogle();
    } catch (err) {
      setError(errText(err, "Не удалось войти через Google."));
      hapticNotify("error");
      setBusy(false);
      setBusyAction("");
    }
  };

  /** Переключение режима — через «коридор»: карточка уходит и приезжает. */
  const switchMode = () => {
    if (busy) return;
    setError("");
    setCapsLock(false);
    setShowPassword(false);
    haptic("light");
    const next = isRegister ? "login" : "register";
    play(() => {
      if (onModeChange) onModeChange(next);
    });
  };

  const onPasswordKey = (e) => {
    if (typeof e.getModifierState === "function") {
      setCapsLock(e.getModifierState("CapsLock"));
    }
  };

  return (
    <div className="login-body reveal-stagger" data-testid="login-page" data-mode={mode}>
      <div className="login-head xa-head">
        <span className="xa-eyebrow">
          <Sparkles size={11} />
          {isRegister ? "ПЕРВЫЙ ШАГ" : "РАДЫ ВИДЕТЬ"}
        </span>
        <h1 className="xa-title login-title">
          {isRegister ? (
            <>
              ЗАВЕСТИ <em>ДНЕВНИК</em>
            </>
          ) : (
            <>
              ВОЙТИ <em>В АККАУНТ</em>
            </>
          )}
        </h1>
        <p className="xa-sub">
          {isRegister
            ? "Пара минут — и план, нагрузка и прогресс будут в одном месте."
            : "Продолжайте с того места, где остановились, — серия ждёт."}
        </p>
      </div>

      <div className="xa-socials">
        {isTelegramAvailable && (
          <button
            type="button"
            className="xa-btn xa-btn-tg"
            onClick={onTelegram}
            disabled={busy}
            data-testid="login-telegram"
          >
            {busyAction === "telegram" ? (
              <Loader2 size={16} className="xa-spin" />
            ) : (
              <Send size={15} />
            )}
            Войти через Telegram
          </button>
        )}

        <button
          type="button"
          className="xa-btn xa-btn-google"
          onClick={onGoogle}
          disabled={busy}
          data-testid="login-google"
        >
          {busyAction === "google" ? <Loader2 size={16} className="xa-spin" /> : <GoogleIcon />}
          Войти через Google
        </button>
      </div>

      <div className="xa-divider">
        <span>или по email</span>
      </div>

      <form className="xa-form login-form" onSubmit={submit} noValidate>
        {isRegister && (
          <Field focused={focusField === "name"} icon={<User size={16} />}>
            <input
              className="xa-input"
              type="text"
              placeholder="Имя"
              autoComplete="given-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onFocus={() => setFocusField("name")}
              onBlur={() => setFocusField("")}
              data-testid="login-name"
            />
          </Field>
        )}

        <Field focused={focusField === "email"} icon={<Mail size={16} />}>
          <input
            ref={emailRef}
            className="xa-input"
            type="email"
            inputMode="email"
            placeholder="Email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onFocus={() => setFocusField("email")}
            onBlur={() => setFocusField("")}
            required
            data-testid="login-email"
          />
        </Field>

        <Field
          focused={focusField === "password"}
          icon={<Lock size={16} />}
          action={
            <button
              type="button"
              className="xa-field-action"
              onClick={() => {
                setShowPassword((v) => !v);
                haptic("light");
              }}
              aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
              aria-pressed={showPassword}
              data-testid="login-toggle-password"
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          }
        >
          <input
            className="xa-input"
            type={showPassword ? "text" : "password"}
            placeholder={isRegister ? "Пароль (мин. 6 символов)" : "Пароль"}
            autoComplete={isRegister ? "new-password" : "current-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onFocus={() => setFocusField("password")}
            onBlur={() => {
              setFocusField("");
              setCapsLock(false);
            }}
            onKeyUp={onPasswordKey}
            required
            minLength={6}
            data-testid="login-password"
          />
        </Field>

        {isRegister && password ? (
          <div className="xa-strength" aria-live="polite">
            <div className="xa-strength-track">
              {[1, 2, 3].map((i) => (
                <span
                  key={i}
                  className={`xa-strength-seg${strength >= i ? ` on-${strength}` : ""}`}
                />
              ))}
            </div>
            <span className="xa-strength-label">{STRENGTH_LABEL[strength]}</span>
          </div>
        ) : null}

        {capsLock ? (
          <p className="xa-caps" aria-live="polite">
            Включён Caps Lock
          </p>
        ) : null}

        {error ? (
          <div className="xa-error" role="alert" data-testid="login-error">
            <AlertCircle size={14} />
            <span>{error}</span>
          </div>
        ) : null}

        <button
          type="submit"
          className="xa-btn xa-btn-primary"
          disabled={busy}
          data-testid="login-submit"
        >
          {busyAction === "email" ? (
            <Loader2 size={17} className="xa-spin" />
          ) : (
            <>
              <span>{isRegister ? "Создать аккаунт" : "Войти"}</span>
              <ArrowRight size={16} className="login-arrow" />
            </>
          )}
        </button>
      </form>

      <button
        type="button"
        className="xa-switch"
        onClick={switchMode}
        data-testid="login-switch"
      >
        {isRegister ? (
          <>
            Уже тренируетесь? <b>Войти</b>
          </>
        ) : (
          <>
            Нет аккаунта? <b>Создать</b>
          </>
        )}
      </button>
    </div>
  );
}

/**
 * Страница входа. Режим (login/register) держим здесь, чтобы от него зависела
 * вся сцена: заголовок витрины, мобильный герой и подписи. Сама форма —
 * ребёнок AuthExperience, поэтому у неё есть доступ к контексту перехода.
 */
export default function Login() {
  const [mode, setMode] = useState("login");
  return (
    <AuthExperience variant={mode === "register" ? "register" : "login"}>
      <LoginForm mode={mode} onModeChange={setMode} />
    </AuthExperience>
  );
}

export { LoginForm };
