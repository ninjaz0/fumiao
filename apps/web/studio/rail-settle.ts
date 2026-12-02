import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { reducedMotion } from "../app/motion";

export type RailPin = {
  /** Re-aims the pin after the rail changed direction; false when it let go. */
  update: () => boolean;
  release: () => void;
};

/**
 * While the desktop rail animates its width, the page beside it re-flows on
 * every frame; with a few hundred asset cards that layout is most of each
 * frame. This pins `grid` at the width it will have once the rail reaches its
 * `--rail` width, so the grid re-flows once and then slides with the rail's
 * edge. Nothing is transformed or remounted, so clicks land on the card under
 * the pointer and focus stays put. The pin lets go when the rail's width
 * transition ends, on resize, or after the transition's own duration.
 *
 * Self-contained (no module scope) so a bare test page can run its source.
 */
export function pinDuringRail(
  side: HTMLElement,
  grid: HTMLElement,
  onRelease?: () => void,
): RailPin | null {
  const container = grid.parentElement;
  if (!container) return null;
  let timer = 0;
  let pinned = false;
  const seconds = (value: string) =>
    value.split(",").map((part) => {
      const amount = parseFloat(part);
      if (!Number.isFinite(amount)) return 0;
      return part.trim().endsWith("ms") ? amount : amount * 1000;
    });
  const release = () => {
    clearTimeout(timer);
    side.removeEventListener("transitionend", end);
    window.removeEventListener("resize", release);
    if (!pinned) return;
    pinned = false;
    grid.style.removeProperty("width");
    container.style.removeProperty("overflow-x");
    onRelease?.();
  };
  function end(event: TransitionEvent) {
    if (event.target === side && event.propertyName === "width") release();
  }
  const update = () => {
    const sideStyle = getComputedStyle(side);
    const target = parseFloat(sideStyle.getPropertyValue("--rail"));
    const durations = seconds(sideStyle.transitionDuration);
    const delays = seconds(sideStyle.transitionDelay);
    const wait = Math.max(
      0,
      ...durations.map((duration, index) => duration + (delays[index % delays.length] ?? 0)),
    );
    const now = side.getBoundingClientRect().width;
    if (!(target > 0) || !wait || Math.abs(now - target) < 0.5) {
      release();
      return false;
    }
    const box = getComputedStyle(container);
    const content =
      container.getBoundingClientRect().width -
      parseFloat(box.paddingLeft) -
      parseFloat(box.paddingRight) -
      parseFloat(box.borderLeftWidth) -
      parseFloat(box.borderRightWidth);
    // The container itself keeps following the rail, so its width plus the
    // rail's is constant and the settled width is known before it happens.
    const width = content + now - target;
    if (!(width > 0)) {
      release();
      return false;
    }
    if (!pinned) {
      side.addEventListener("transitionend", end);
      window.addEventListener("resize", release);
    }
    pinned = true;
    grid.style.width = `${width}px`;
    // Collapsing, the settled grid is wider than its column for a moment.
    container.style.overflowX = "clip";
    clearTimeout(timer);
    timer = window.setTimeout(release, wait + 120);
    return true;
  };
  return update() ? { update, release } : null;
}

/** Keeps a long asset grid from re-flowing on every frame of a rail toggle. */
export function useRailSettle(
  shell: RefObject<HTMLElement | null>,
  view: RefObject<HTMLElement | null>,
  collapsed: boolean,
  narrow: boolean,
) {
  const last = useRef(collapsed);
  const pin = useRef<{ side: HTMLElement; grid: HTMLElement; handle: RailPin } | null>(null);
  useLayoutEffect(() => {
    if (last.current === collapsed) return;
    last.current = collapsed;
    const side = shell.current?.querySelector<HTMLElement>(".side") ?? null;
    const grid = view.current?.querySelector<HTMLElement>("#library-grid") ?? null;
    const usable = !narrow && !!side && !!grid && !reducedMotion();
    const current = pin.current;
    if (current && (!usable || current.side !== side || current.grid !== grid)) {
      pin.current = null;
      current.handle.release();
    }
    if (!usable) return;
    if (pin.current) {
      if (!pin.current.handle.update()) pin.current = null;
      return;
    }
    const entry = { side: side!, grid: grid! };
    const handle = pinDuringRail(entry.side, entry.grid, () => {
      if (pin.current?.handle === handle) pin.current = null;
    });
    if (handle) pin.current = { ...entry, handle };
  }, [collapsed, narrow, shell, view]);
  useEffect(() => () => pin.current?.handle.release(), []);
}
