import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

/**
 * Переход «в коридор» между экранами входа и приглашения.
 *
 * Фазы:
 *  idle — спокойное состояние;
 *  out  — текущий экран уходит вглубь (масштаб вниз + blur) и про него
 *         прочерчивается световой «пробой» (xa-veil);
 *  in   — новый экран выезжает из глубины.
 *
 * Родитель (AuthExperience) держит провайдер. Мини-приложение внутри
 * (форма) вызывает `play(swap)`, где `swap` меняет содержимое.
 */
const Ctx = createContext({ phase: "idle", play: (fn) => fn && fn(), finish: () => {} });

export const useAuthTransition = () => useContext(Ctx);

/** Длительности подобраны под CSS-анимации xa-tunnel-out/in. */
export const OUT_MS = 620;
export const IN_MS = 720;

const prefersReduced = () => {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch (e) {
    return false;
  }
};

export function AuthTransitionProvider({ children }) {
  const [phase, setPhase] = useState("idle");
  const times = useRef([]);
  const swapRef = useRef(null);
  const veilKey = useRef(0);

  const clear = () => {
    times.current.forEach((t) => clearTimeout(t));
    times.current = [];
  };
  useEffect(() => clear, []);

  const play = useCallback((swap) => {
    if (prefersReduced()) {
      if (swap) swap();
      return;
    }
    clear();
    swapRef.current = swap || null;
    veilKey.current += 1;
    setPhase("out");
    times.current.push(
      window.setTimeout(() => {
        setPhase("in");
        const fn = swapRef.current;
        swapRef.current = null;
        if (fn) fn();
        times.current.push(window.setTimeout(() => setPhase("idle"), IN_MS));
      }, OUT_MS)
    );
  }, []);

  const finish = useCallback(() => setPhase("in"), []);

  const value = useMemo(() => ({ phase, play, finish, veilKey: veilKey.current }), [phase, play, finish]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {phase === "out" ? <div className="xa-veil" key={veilKey.current} aria-hidden="true" /> : null}
    </Ctx.Provider>
  );
}

/** Слой конкретного экрана: сам проигрывает уход/приезд по фазе контекста. */
export function AuthTransitionLayer({ children, className = "" }) {
  const { phase } = useAuthTransition();
  return (
    <div className={`auth-tlayer ${phase === "out" ? "is-out" : ""}${phase === "in" ? " is-in" : ""} ${className}`}>
      {children}
    </div>
  );
}

export default AuthTransitionProvider;
