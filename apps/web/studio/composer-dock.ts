/**
 * One-line notice for the collapsed phone composer, in priority order: a
 * reason that blocks sending, the stashed-draft reminder, then progress.
 * `status` already carries the credit shortfall from `composerFeedback`.
 */
export function dockNotice(input: {
  status: string;
  busy: boolean;
  canRestoreDraft: boolean;
}): string {
  const { status, busy, canRestoreDraft } = input;
  if (status && !busy) return status;
  if (canRestoreDraft) return "原草稿已暂存，点按恢复";
  if (status && busy) return status;
  return "";
}

/** Finger travel (px) below which a press on the sheet handle stays a tap. */
export const sheetDragSlop = 6;

/**
 * Where the phone sheet goes when its handle is let go: down to the bar once
 * dragged far enough (30% of the sheet, at most 160px) or flung down, otherwise
 * back up. Moving up just before letting go keeps it open, so a drag can be
 * taken back. `velocity` is px/ms, positive downward.
 */
export function sheetRelease(input: {
  offset: number;
  velocity: number;
  height: number;
}): "open" | "close" {
  const { offset, velocity, height } = input;
  if (velocity < -0.2) return "open";
  if (velocity > 0.5 && offset > 16) return "close";
  return offset >= Math.min(height * 0.3, 160) ? "close" : "open";
}

/**
 * Release speed in px/ms from the pointer positions of the last 100ms. A
 * finger that rested before letting go has no speed left.
 */
export function releaseVelocity(samples: readonly { t: number; y: number }[], now: number) {
  const recent = samples.filter((sample) => now - sample.t <= 100);
  if (recent.length < 2) return 0;
  const first = recent[0];
  const last = recent[recent.length - 1];
  return last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;
}
