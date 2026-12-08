import React, { useEffect, useRef, useState } from "react";

/**
 * WordFlip — смена «слова» как в аналоговых табло: буквы улетают вверх
 * и приезжают снизу, со стаггером. Чистый CSS, 60 fps, никаких зависимостей.
 */
export default function WordFlip({ words = [], interval = 2600, className = "" }) {
  const [index, setIndex] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const timer = useRef(0);
  const current = words[index % Math.max(1, words.length)] || "";

  useEffect(() => {
    if (words.length < 2) return undefined;
    let reduced = false;
    try {
      reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (e) {
      /* no-op */
    }
    if (reduced) return undefined;
    const tick = () => {
      setLeaving(true);
      timer.current = window.setTimeout(() => {
        setIndex((i) => (i + 1) % words.length);
        setLeaving(false);
      }, 420);
    };
    const id = window.setInterval(tick, interval);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(timer.current);
    };
  }, [words, interval]);

  return (
    <span className={`word-flip ${leaving ? "is-leaving" : ""} ${className}`} aria-live="polite">
      <span className="word-flip-inner">
        {current.split("").map((ch, i) => (
          <span
            key={`${index}-${i}-${ch}`}
            className="word-flip-char"
            style={{ animationDelay: `${i * 0.035}s` }}
          >
            {ch === " " ? "\u00A0" : ch}
          </span>
        ))}
      </span>
    </span>
  );
}
