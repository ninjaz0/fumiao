import { useEffect, useRef, useState, type RefObject } from "react";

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

/** How long a passing notice (a toast) stays before it leaves, everywhere. */
export const noticeDuration = 4200;

const fallbackMs = { feedback: 120, enter: 180, exit: 110, move: 240 };

/** A motion.css token as Web Animations timing; 0ms when Reduce Motion is on. */
export function motionTiming(token: keyof typeof fallbackMs) {
  const style = getComputedStyle(document.documentElement);
  const value = style.getPropertyValue(`--motion-${token}`).trim();
  const ms = value.endsWith("ms") ? parseFloat(value) : parseFloat(value) * 1000;
  return {
    duration: reducedMotion() ? 0 : Number.isFinite(ms) ? ms : fallbackMs[token],
    easing: style.getPropertyValue("--motion-ease").trim() || "ease-out",
  };
}

/** Milliseconds of `--motion-exit`, or 0 when Reduce Motion is on. */
export function exitDuration() {
  return motionTiming("exit").duration;
}

/**
 * Something that just arrived on the canvas fades into place. Only opacity
 * changes: React Flow measures a node's connection handles as it mounts, and
 * a scaled node would leave its edges attached beside them. The canvas starts
 * it once per node, on first mount, so a remount while panning never replays.
 */
export function settleIn(element: Element | null) {
  const { duration, easing } = motionTiming("enter");
  if (!element || !duration) return;
  element.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing });
}

/**
 * Leaving a modal <dialog> that unmounts when closed (dialog[data-motion-exit]
 * in motion.css). It closes natively at once, so focus returns and the page
 * is live, and `onClose` unmounts it once the shared exit has played. A key or
 * press during the exit finishes it first: input acts on the closed state and
 * a quick reopen is never lost. If the owner keeps it mounted after `onClose`,
 * `kept` changes so the dialog can show itself again.
 */
export function useDialogExit(
  dialog: RefObject<HTMLDialogElement | null>,
  onClose: () => void,
  locked = false,
  onDismiss?: () => void,
) {
  const [kept, setKept] = useState(0);
  const pending = useRef<(() => void) | null>(null);
  useEffect(() => () => pending.current?.(), []);
  function dismiss() {
    const element = dialog.current;
    if (locked || pending.current || !element?.open || !element.isConnected) return;
    onDismiss?.();
    element.close();
    const timer = window.setTimeout(finish, exitDuration());
    addEventListener("pointerdown", finish, true);
    addEventListener("keydown", finish, true);
    pending.current = stop;
    function stop() {
      clearTimeout(timer);
      removeEventListener("pointerdown", finish, true);
      removeEventListener("keydown", finish, true);
      pending.current = null;
    }
    function finish() {
      stop();
      onClose();
      setKept((count) => count + 1);
    }
  }
  return { dismiss, kept };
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
