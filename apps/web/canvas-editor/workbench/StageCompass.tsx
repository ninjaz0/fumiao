import type { Stage, Vec3 } from "@fumiao/web-compat/canvas-workbench";
import { RotateCcw } from "lucide-react";
export function StageCompass({
  stage,
  reset,
  view,
}: {
  stage: Stage;
  reset(): void;
  view(v: Vec3): void;
}) {
  const [x, y, z] = stage.eye.map((v, i) => v - stage.target[i]);
  const plane = Math.hypot(x, z) || 1,
    r = Math.hypot(x, y, z) || 1;
  const axes = [
    {
      name: "X",
      dx: z / plane,
      dy: (x * y) / (plane * r),
      color: "#ed7370",
      position: [6, 1.6, 0],
    },
    {
      name: "Y",
      dx: 0,
      dy: -plane / r,
      color: "#64d8bb",
      position: [0, 7, 0.01],
    },
    {
      name: "Z",
      dx: -x / plane,
      dy: (z * y) / (plane * r),
      color: "#8297ff",
      position: [0, 1.6, 6],
    },
  ] as const;
  const fov = Math.round(
    (2 * Math.atan(35 / (2 * stage.lens)) * 180) / Math.PI,
  );
  return (
    <div className="wb-compass">
      <div>
        <svg viewBox="0 0 88 66" aria-label="视角指示器">
          {axes.map((a) => (
            <g key={a.name}>
              <path
                d={"M44 34 L" + (44 + a.dx * 22) + " " + (34 + a.dy * 22)}
                stroke={a.color}
              />
              <circle
                cx={44 - a.dx * 22}
                cy={34 - a.dy * 22}
                r="3"
                fill="#555"
              />
              <g
                role="button"
                tabIndex={0}
                aria-label={"对齐 " + a.name + " 轴"}
                onClick={() => view([...a.position])}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    view([...a.position]);
                  }
                }}
              >
                <circle
                  cx={44 + a.dx * 22}
                  cy={34 + a.dy * 22}
                  r="7"
                  fill={a.color}
                />
                <text
                  x={44 + a.dx * 22}
                  y={34 + a.dy * 22 + 3}
                  textAnchor="middle"
                >
                  {a.name}
                </text>
              </g>
            </g>
          ))}
        </svg>
        <small>FOV {fov}°</small>
      </div>
      <button aria-label="重置视角" onClick={reset}>
        <RotateCcw />
        重置视角
      </button>
    </div>
  );
}
