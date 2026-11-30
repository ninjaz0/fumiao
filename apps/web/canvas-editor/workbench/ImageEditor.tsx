import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Crop,
  Undo2,
  Redo2,
  RotateCcw,
  RotateCw,
  Pencil,
} from "lucide-react";
import {
  cropRect,
  loadRaster,
  paintStroke,
  png,
  renderEdits,
  type Point,
  type CropRect,
  type RasterEdit,
} from "./raster-edit";

const tools = { crop: "裁剪", draw: "标注", rotate: "旋转" } as const;
export type RasterTool = keyof typeof tools;
type Gesture = { start: Point; path: Point[]; id: number };
export function ImageEditor({
  media,
  title,
  initial,
  publish,
}: {
  media: string;
  title: string;
  initial: RasterTool;
  publish: (
    file: File,
    size: { width: number; height: number },
  ) => Promise<void>;
}) {
  const [tool, setTool] = useState<RasterTool>(initial);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [edits, setEdits] = useState<RasterEdit[]>([]);
  const [cursor, setCursor] = useState(0);
  const [crop, setCrop] = useState<CropRect | null>(null);
  const [path, setPath] = useState<Point[]>([]);
  const [color, setColor] = useState("#ff453a");
  const [weight, setWeight] = useState(0.009);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const gesture = useRef<Gesture | null>(null);
  const output = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    void loadRaster(media)
      .then((img) => {
        if (live) setImage(img);
      })
      .catch(() => {
        if (live) setError("无法读取原图，请重新打开图片");
      });
    return () => {
      live = false;
    };
  }, [media]);
  const applied = useMemo(() => edits.slice(0, cursor), [edits, cursor]);
  const frame = useMemo(
    () => image && renderEdits(image, applied, 1280),
    [image, applied],
  );
  useEffect(() => {
    const canvas = output.current;
    if (!canvas || !frame) return;
    canvas.width = frame.width;
    canvas.height = frame.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(frame, 0, 0);
    if (path.length)
      paintStroke(canvas, { kind: "stroke", color, weight, path });
    if (tool === "crop" && crop) {
      const x = crop.x * frame.width,
        y = crop.y * frame.height,
        w = crop.width * frame.width,
        h = crop.height * frame.height;
      ctx.fillStyle = "rgba(0,0,0,.5)";
      ctx.beginPath();
      ctx.rect(0, 0, frame.width, frame.height);
      ctx.rect(x, y, w, h);
      ctx.fill("evenodd");
      ctx.strokeStyle = "white";
      ctx.lineWidth = Math.max(1, frame.width / 600);
      ctx.strokeRect(x, y, w, h);
      for (let i = 1; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(x + (w * i) / 3, y);
        ctx.lineTo(x + (w * i) / 3, y + h);
        ctx.moveTo(x, y + (h * i) / 3);
        ctx.lineTo(x + w, y + (h * i) / 3);
        ctx.stroke();
      }
    }
  }, [frame, crop, path, color, weight, tool]);
  function commit(edit: RasterEdit) {
    setEdits([...applied, edit]);
    setCursor(cursor + 1);
    setCrop(null);
    setPath([]);
  }
  function pointer(event: React.PointerEvent<HTMLCanvasElement>): Point {
    const r = event.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.max(0, Math.min(1, n));
    return {
      x: clamp((event.clientX - r.left) / r.width),
      y: clamp((event.clientY - r.top) / r.height),
    };
  }
  function choose(next: RasterTool) {
    if (crop && crop.width > 0.002 && crop.height > 0.002)
      commit({ kind: "crop", rect: crop });
    setTool(next);
  }
  async function save() {
    if (!image || busy) return;
    setBusy(true);
    setError("");
    try {
      const operations: RasterEdit[] = crop
        ? [...applied, { kind: "crop", rect: crop }]
        : applied;
      const result = renderEdits(image, operations);
      await publish(
        new File([await png(result)], title + ".png", { type: "image/png" }),
        { width: result.width, height: result.height },
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="wb-raster">
      <div className="wb-raster-bar" role="toolbar" aria-label="图片编辑工具">
        {(Object.keys(tools) as RasterTool[]).map((k) => {
          const Icon = k === "crop" ? Crop : k === "draw" ? Pencil : RotateCw;
          return (
            <button
              key={k}
              disabled={busy}
              aria-pressed={tool === k}
              onClick={() => choose(k)}
            >
              <Icon size={16} />
              {tools[k]}
            </button>
          );
        })}
        <button
          title="撤销图片编辑"
          aria-label="撤销图片编辑"
          disabled={busy || (!cursor && !crop)}
          onClick={() => (crop ? setCrop(null) : setCursor(cursor - 1))}
        >
          <Undo2 size={16} />
        </button>
        <button
          title="重做图片编辑"
          aria-label="重做图片编辑"
          disabled={busy || cursor >= edits.length}
          onClick={() => {
            setCrop(null);
            setCursor(cursor + 1);
          }}
        >
          <Redo2 size={16} />
        </button>
      </div>
      <div className="wb-raster-stage">
        {!frame && !error && <span role="status">正在读取原图…</span>}
        {frame && (
          <canvas
            ref={output}
            aria-label="编辑预览"
            data-tool={tool}
            style={{ aspectRatio: frame.width + "/" + frame.height }}
            onPointerDown={(e) => {
              if (
                busy ||
                tool === "rotate" ||
                e.button !== 0 ||
                gesture.current
              )
                return;
              const start = pointer(e);
              e.currentTarget.setPointerCapture(e.pointerId);
              gesture.current = { start, path: [start], id: e.pointerId };
              if (tool === "crop") setCrop(null);
              else setPath([start]);
            }}
            onPointerMove={(e) => {
              const g = gesture.current;
              if (!g || g.id !== e.pointerId) return;
              const p = pointer(e);
              if (tool === "crop") setCrop(cropRect(g.start, p));
              else {
                g.path.push(p);
                setPath([...g.path]);
              }
            }}
            onPointerUp={(e) => {
              const g = gesture.current;
              if (!g || g.id !== e.pointerId) return;
              const p = pointer(e);
              if (tool === "draw")
                commit({ kind: "stroke", path: [...g.path, p], color, weight });
              else {
                const r = cropRect(g.start, p);
                setCrop(r.width > 0.002 && r.height > 0.002 ? r : null);
              }
              gesture.current = null;
            }}
            onPointerCancel={() => {
              gesture.current = null;
              setPath([]);
              setCrop(null);
            }}
          />
        )}
      </div>
      <div className="wb-raster-bar">
        {tool === "crop" && (
          <>
            <span>拖动选取裁剪区域</span>
            <button
              disabled={busy || !crop}
              onClick={() => crop && commit({ kind: "crop", rect: crop })}
            >
              <Check size={16} />
              应用裁剪
            </button>
          </>
        )}
        {tool === "rotate" && (
          <>
            {[false, true].map((clockwise) => (
              <button
                key={String(clockwise)}
                disabled={busy || !frame}
                onClick={() => commit({ kind: "rotate", clockwise })}
              >
                {clockwise ? <RotateCw size={16} /> : <RotateCcw size={16} />}向
                {clockwise ? "右" : "左"}旋转 90°
              </button>
            ))}
          </>
        )}
        {tool === "draw" && (
          <>
            <label>
              画笔颜色{" "}
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
              />
            </label>
            <label>
              粗细{" "}
              <input
                type="range"
                min=".002"
                max=".05"
                step=".001"
                value={weight}
                onChange={(e) => setWeight(Number(e.target.value))}
              />
            </label>
          </>
        )}
        <button
          className="primary"
          disabled={busy || !frame || (!cursor && !crop)}
          onClick={() => void save()}
        >
          {busy ? "正在保存…" : "保存到画布"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
