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
