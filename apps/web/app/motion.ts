import { useEffect, useState } from "react";

export const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

export function reducedMotion() {
  return window.matchMedia(reducedMotionQuery).matches;
}

export function scrollMotion(): ScrollBehavior {
  return reducedMotion() ? "instant" : "smooth";
}

export function cameraMotion() {
  return {
    duration: reducedMotion() ? 0 : 180,
    interpolate: "linear" as const,
  };
}

/** Milliseconds of `--motion-exit`, or 0 when Reduce Motion is on. */
export function exitDuration() {
  if (reducedMotion()) return 0;
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue("--motion-exit")
    .trim();
  const ms = value.endsWith("ms") ? parseFloat(value) : parseFloat(value) * 1000;
  return Number.isFinite(ms) ? ms : 110;
}

/**
 * Keeps a transient surface (a toast, a hint) mounted for its exit motion.
 * `shown` is what to render and `leaving` marks the frames it plays out.
 * A new value mid-exit takes over at once, so the surface never flickers.
 */
export function usePresence<T>(value: T) {
  const [kept, setKept] = useState(value);
  useEffect(() => {
    if (value || !kept) {
      if (value !== kept) setKept(value);
      return;
    }
    const timer = setTimeout(() => setKept(value), exitDuration());
    return () => clearTimeout(timer);
  }, [value, kept]);
  return { shown: value || kept, leaving: !value && !!kept };
}
