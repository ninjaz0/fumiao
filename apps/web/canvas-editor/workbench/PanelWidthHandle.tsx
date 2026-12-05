import { useEffect, useRef } from "react";
export function PanelWidthHandle({
  label,
  value,
  change,
  min,
  max,
  reverse = false,
  className,
}: {
  label: string;
  value: number;
  change(v: number): void;
  min: number;
  max: number;
  reverse?: boolean;
  className: string;
}) {
  const start = useRef({ x: 0, value });
  // The panel follows the pointer at most once per frame, however fast the
  // mouse reports, so a large canvas behind it never falls behind.
  const pending = useRef<{ frame: number; value: number } | null>(null);
  function move(next: number) {
    change(Math.max(min, Math.min(max, next)));
  }
  function follow(next: number) {
    if (pending.current) {
      pending.current.value = next;
      return;
    }
    pending.current = {
      value: next,
      frame: requestAnimationFrame(() => {
        const latest = pending.current;
        pending.current = null;
        if (latest) move(latest.value);
      }),
    };
  }
  function settle() {
    const latest = pending.current;
    if (!latest) return;
    cancelAnimationFrame(latest.frame);
    pending.current = null;
    move(latest.value);
  }
  useEffect(
    () => () => {
      if (pending.current) cancelAnimationFrame(pending.current.frame);
    },
    [],
  );
  const direction = reverse ? -1 : 1;
  return (
    <div
      className={className}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        e.stopPropagation();
        move(value + (e.key === "ArrowRight" ? 12 : -12) * direction);
      }}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, value };
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          follow(start.current.value + (e.clientX - start.current.x) * direction);
      }}
      onPointerUp={settle}
      onPointerCancel={settle}
      onLostPointerCapture={settle}
    />
  );
}
