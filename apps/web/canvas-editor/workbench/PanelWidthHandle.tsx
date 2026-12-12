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
  const drag = useRef<{
    pointerId: number;
    x: number;
    width: number;
    next: number;
    frame: number;
  } | null>(null);
  const direction = reverse ? -1 : 1;
  function move(next: number) {
    change(Math.max(min, Math.min(max, next)));
  }
  function settle(event: React.PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    cancelAnimationFrame(current.frame);
    drag.current = null;
    // Cancellation has no usable coordinates. Keep the last pointer sample.
    move(event.type === "pointerup"
      ? current.width + (event.clientX - current.x) * direction
      : current.next);
  }
  useEffect(() => () => {
    if (drag.current) cancelAnimationFrame(drag.current.frame);
  }, []);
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
        if (e.button !== 0 || drag.current) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { pointerId: e.pointerId, x: e.clientX, width: value, next: value, frame: 0 };
      }}
      onPointerMove={(e) => {
        const current = drag.current;
        if (!current || current.pointerId !== e.pointerId) return;
        current.next = current.width + (e.clientX - current.x) * direction;
        if (!current.frame) current.frame = requestAnimationFrame(() => {
          current.frame = 0;
          move(current.next);
        });
      }}
      onPointerUp={settle}
      onPointerCancel={settle}
      onLostPointerCapture={settle}
    />
  );
}
