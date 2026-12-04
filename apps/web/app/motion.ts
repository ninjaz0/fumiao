export const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

export function reducedMotion() {
  return window.matchMedia(reducedMotionQuery).matches;
}

export function scrollMotion(): ScrollBehavior {
  return reducedMotion() ? "instant" : "smooth";
}

type MotionToken =
  | "--motion-feedback"
  | "--motion-enter"
  | "--motion-exit"
  | "--motion-layout"
  | "--motion-sheet"
  | "--motion-sheet-exit";

/** A duration token from app/motion.css in milliseconds (0 with reduced motion). */
export function motionMs(token: MotionToken): number {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(token)
    .trim();
  const amount = parseFloat(value);
  if (!Number.isFinite(amount)) return 0;
  return value.endsWith("ms") ? amount : amount * 1000;
}

/** Ease-in-out for camera flights: starts gently, lands softly, no overshoot. */
const easeInOutCubic = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * Canvas camera moves use the layout beat so focusing a node reads as one glide.
 * Zoom steps repeat under the finger, so `step` answers faster and lands softly.
 */
export function cameraMotion(kind: "glide" | "step" = "glide") {
  if (reducedMotion())
    return { duration: 0, interpolate: "linear" as const };
  return kind === "step"
    ? { duration: 160, interpolate: "linear" as const, ease: easeOutCubic }
    : { duration: 240, interpolate: "linear" as const, ease: easeInOutCubic };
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
