import { useEffect, useRef } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
} from "lucide-react";

export type CameraView = { yaw: number; pitch: number; distance: number };
const rad = Math.PI / 180;
const origin = 160;
function project(x: number, y: number, z: number) {
  const tilt = 16 * rad;
  return {
    x: origin + x,
    y: origin - y * Math.cos(tilt) - z * Math.sin(tilt),
    depth: z * Math.cos(tilt) - y * Math.sin(tilt),
  };
}
const radius = 123;
function point(yaw: number, pitch: number, r = radius) {
  return project(
    r * Math.cos(pitch * rad) * Math.sin(yaw * rad),
    r * Math.sin(pitch * rad),
    r * Math.cos(pitch * rad) * Math.cos(yaw * rad),
  );
}
let grid: { front: Path2D; back: Path2D } | undefined;
function orbitGrid() {
  if (grid) return grid;
  const front = new Path2D(),
    back = new Path2D();
  const arc = (points: ReturnType<typeof point>[]) => {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i],
        path = b.depth >= 0 ? front : back;
      path.moveTo(a.x, a.y);
      path.lineTo(b.x, b.y);
    }
  };
  for (let latitude = -60; latitude <= 60; latitude += 30)
    arc(Array.from({ length: 91 }, (_, i) => point(i * 4, latitude)));
  for (let longitude = 0; longitude < 360; longitude += 30)
    arc(Array.from({ length: 46 }, (_, i) => point(longitude, i * 4 - 90)));
  return (grid = { front, back });
}
function renderOrbit(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  value: CameraView,
  dark: boolean,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(canvas.width / 320, 0, 0, canvas.height / 320, 0, 0);
  ctx.clearRect(0, 0, 320, 320);
  const lines = orbitGrid();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = dark ? "#45464a" : "#e4e4e6";
  ctx.stroke(lines.back);
  ctx.strokeStyle = dark ? "#747579" : "#ceced0";
  ctx.stroke(lines.front);
  const camera = point(
    value.yaw,
    value.pitch,
    radius * (0.96 + value.distance * 0.25),
  );
  function drawSubject() {
    const c = ctx!,
      w = 79,
      h = 99;
    const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
    c.save();
    c.shadowColor = dark ? "#0007" : "#0003";
    c.shadowBlur = 10;
    c.shadowOffsetY = 3;
    c.fillStyle = dark ? "#38393b" : "white";
    c.beginPath();
    c.roundRect(origin - w / 2, origin - h / 2, w, h, 5);
    c.fill();
    c.shadowColor = "transparent";
    c.clip();
    const iw = image.naturalWidth * scale,
      ih = image.naturalHeight * scale;
    c.drawImage(image, origin - iw / 2, origin - ih / 2, iw, ih);
    c.restore();
  }
  function drawCamera() {
    const c = ctx!,
      dx = camera.x - origin,
      dy = camera.y - origin;
    c.save();
    c.strokeStyle = dark ? "#a3a5aa" : "#8f9094";
    c.lineWidth = 2.4;
    c.beginPath();
    c.moveTo(origin, origin);
    c.lineTo(camera.x, camera.y);
    c.stroke();
    c.translate(camera.x, camera.y);
    c.rotate(Math.atan2(dy, dx) + (dx < 0 ? Math.PI : 0));
    c.scale(dx < 0 ? -1 : 1, 1);
    c.lineWidth = 1;
    function face(points: [number, number][], color: string) {
      c.fillStyle = color;
      c.beginPath();
      points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.closePath();
      c.fill();
      c.stroke();
    }
    face(
      [
        [-23, -7],
        [-14, -11],
        [-7, -6],
        [-7, 7],
        [-15, 9],
        [-23, 5],
      ],
      "#b9b9bc",
    );
    face(
      [
        [-16, -11],
        [5, -15],
        [16, -7],
        [-5, -2],
      ],
      "#f2f2f2",
    );
    face(
      [
        [-16, -11],
        [-5, -2],
        [-5, 15],
        [-16, 7],
      ],
      "#c5c5c6",
    );
    face(
      [
        [-5, -2],
        [16, -7],
        [16, 10],
        [-5, 15],
      ],
      "#e9e9ea",
    );
    c.save();
    c.transform(1, -0.235, 0, 1, -2, 0);
    c.fillStyle = "#3d3e40";
    c.fillRect(0, 0, 15, 11);
    c.drawImage(image, 2, 1, 11, 8);
    c.restore();
    c.restore();
  }
  if (camera.depth < 0) {
    drawCamera();
    drawSubject();
  } else {
    drawSubject();
    drawCamera();
  }
}
const directions = [
  ["向上旋转 5°", "up", 0, 5, ChevronUp],
  ["向左旋转 5°", "left", -5, 0, ChevronLeft],
  ["向右旋转 5°", "right", 5, 0, ChevronRight],
  ["向下旋转 5°", "down", 0, -5, ChevronDown],
] as const;
export function CameraOrbitPreview({
  image,
  value,
  change,
}: {
  image: HTMLImageElement | null;
  value: CameraView;
  change: (value: CameraView) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    current = useRef(value);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    view: CameraView;
  } | null>(null);
  function move(view: CameraView, dx: number, dy: number) {
    change({
      ...view,
      yaw: ((Math.round(view.yaw + dx) % 360) + 360) % 360,
      pitch: Math.max(-30, Math.min(60, Math.round(view.pitch + dy))),
    });
  }
  useEffect(() => {
    if (!canvas.current || !image) return;
    const el = canvas.current,
      source = image;
    const start = current.current,
      delta = ((value.yaw - start.yaw + 540) % 360) - 180;
    const duration =
      drag.current || matchMedia("(prefers-reduced-motion: reduce)").matches
        ? 0
        : 180;
    let frame = 0;
    function paint(v: CameraView) {
      current.current = v;
      renderOrbit(
        el,
        source,
        v,
        document.documentElement.dataset.theme === "dark",
      );
    }
    const observer = new MutationObserver(() => paint(current.current));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    const epoch = performance.now();
    function tick(time: number) {
      const t = duration
          ? Math.max(0, Math.min(1, (time - epoch) / duration))
          : 1,
        k = 1 - (1 - t) ** 3;
      paint({
        yaw: start.yaw + delta * k,
        pitch: start.pitch + (value.pitch - start.pitch) * k,
        distance: start.distance + (value.distance - start.distance) * k,
      });
      if (t < 1) frame = requestAnimationFrame(tick);
      else current.current = value;
    }
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [image, value]);
  return (
    <div className="wb-orbit-stage">
      <div className="wb-orbit-globe" role="group" aria-label="摄像机角度控制">
        <canvas
          ref={canvas}
          width={640}
          height={640}
          role="img"
          aria-label="多角度编辑的参考图与摄像机"
          tabIndex={0}
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = {
              id: e.pointerId,
              x: e.clientX,
              y: e.clientY,
              view: value,
            };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d || e.pointerId !== d.id) return;
            const factor = 360 / e.currentTarget.clientWidth;
            move(
              d.view,
              (e.clientX - d.x) * factor,
              ((d.y - e.clientY) * factor) / 2,
            );
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onKeyDown={(e) => {
            const dir = {
              ArrowUp: [0, 5],
              ArrowDown: [0, -5],
              ArrowLeft: [-5, 0],
              ArrowRight: [5, 0],
            }[e.key];
            if (dir) {
              e.preventDefault();
              move(value, dir[0], dir[1]);
            }
          }}
        />
        {directions.map(([label, cls, dx, dy, Icon]) => (
          <button
            key={cls}
            className={"at-" + cls}
            aria-label={label}
            onClick={() => move(value, dx, dy)}
          >
            <Icon size={15} />
          </button>
        ))}
      </div>
    </div>
  );
}
