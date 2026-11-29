import { useRef } from "react";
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
  function move(next: number) {
    change(Math.max(min, Math.min(max, next)));
  }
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
          move(start.current.value + (e.clientX - start.current.x) * direction);
      }}
    />
  );
}
