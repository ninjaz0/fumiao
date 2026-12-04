import { useEffect, useRef, useState } from "react";
import { Brush, Eraser, MousePointer2, Undo2 } from "lucide-react";
import { FilesetResolver, InteractiveSegmenter } from "@mediapipe/tasks-vision";
import { loadRaster, png } from "./raster-edit";
type Save = (
  subject: File,
  background: File | undefined,
  size: { width: number; height: number },
) => Promise<void>;
const modes = { point: "点选主体", paint: "补选", erase: "擦除" } as const;
type Mode = keyof typeof modes;
function surface(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}
function maskFromPoint(
  model: InteractiveSegmenter,
  image: HTMLCanvasElement,
  x: number,
  y: number,
) {
  const result = model.segment(image, { keypoint: { x, y } });
  try {
    const mask = result.confidenceMasks?.[0];
    if (!mask) throw new Error("主体识别未返回选区");
    const pixels = mask.getAsFloat32Array(),
      c = surface(mask.width, mask.height),
      ctx = c.getContext("2d")!,
      data = ctx.createImageData(c.width, c.height);
    for (let i = 0; i < pixels.length; i++) {
      data.data[i * 4] = 62;
      data.data[i * 4 + 1] = 190;
      data.data[i * 4 + 2] = 242;
      data.data[i * 4 + 3] = Math.round(
        255 * Math.max(0, Math.min(1, (pixels[i] - 0.2) / 0.6)),
      );
    }
    ctx.putImageData(data, 0, 0);
    return c;
  } finally {
    result.close();
  }
}
export default function CutoutEditor({
  media,
  title,
  layers,
  matte,
  save,
}: {
  media: string;
  title: string;
  layers: boolean;
  matte?: string;
  save: Save;
}) {
  const [mode, setMode] = useState<Mode>(matte ? "paint" : "point"),
    [radius, setRadius] = useState(5);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [ready, setReady] = useState(false),
    [version, setVersion] = useState(0);
  const view = useRef<HTMLCanvasElement>(null),
    source = useRef<HTMLImageElement | null>(null),
    base = useRef<HTMLCanvasElement | null>(null),
    mask = useRef<HTMLCanvasElement | null>(null);
  const model = useRef<InteractiveSegmenter | null>(null),
    alive = useRef(false),
    working = useRef(false);
  const history = useRef<ImageData[]>([]),
    last = useRef<{ x: number; y: number } | null>(null);
  function repaint() {
    const preview = view.current,
      layer = mask.current,
      im = base.current;
    if (!preview || !im || !layer) return;
    preview.width = im.width;
    preview.height = im.height;
    const ctx = preview.getContext("2d")!;
    ctx.drawImage(im, 0, 0);
    ctx.globalAlpha = 0.52;
    ctx.drawImage(layer, 0, 0);
    ctx.globalAlpha = 1;
  }
  useEffect(() => {
    alive.current = true;
    let live = true;
    void Promise.all([loadRaster(media), matte ? loadRaster(matte) : undefined])
      .then(([im, initialMask]) => {
        if (!live) return;
        const factor = Math.min(
          1,
          960 / Math.max(im.naturalWidth, im.naturalHeight),
        );
        const c = surface(
          Math.max(1, Math.round(im.naturalWidth * factor)),
          Math.max(1, Math.round(im.naturalHeight * factor)),
        );
        c.getContext("2d")!.drawImage(im, 0, 0, c.width, c.height);
        source.current = im;
        base.current = c;
        mask.current = surface(c.width, c.height);
        if (initialMask) {
          const ctx=mask.current.getContext("2d")!;
          ctx.drawImage(initialMask,0,0,c.width,c.height);
          const pixels=ctx.getImageData(0,0,c.width,c.height);
          for(let i=0;i<pixels.data.length;i+=4) {
            const [r,g,b]=pixels.data.subarray(i,i+3);
            pixels.data[i+3]=Math.round((r*.2126+g*.7152+b*.0722)*pixels.data[i+3]/255);
            pixels.data[i]=62;pixels.data[i+1]=190;pixels.data[i+2]=242;
          }
          ctx.putImageData(pixels,0,0);
          setVersion(v=>v+1);
        }
        setReady(true);
        repaint();
      })
      .catch(() => {
        if (live) setError("无法读取图片");
      });
    return () => {
      live = false;
      alive.current = false;
      model.current?.close();
      model.current = null;
      source.current = null;
      base.current = null;
      mask.current = null;
      history.current = [];
    };
  }, [media,matte]);
  function snapshot() {
    const m = mask.current!,
      ctx = m.getContext("2d", { willReadFrequently: true })!;
    history.current = [
      ...history.current.slice(-7),
      ctx.getImageData(0, 0, m.width, m.height),
    ];
  }
  async function point(x: number, y: number) {
    if (!base.current || !mask.current || working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      if (!model.current) {
        const files = await FilesetResolver.forVisionTasks(
          "/canvas-vision/wasm-0.10.32",
        );
        if (!alive.current) return;
        const task = await InteractiveSegmenter.createFromOptions(files, {
          baseOptions: {
            modelAssetPath: "/canvas-vision/magic-touch-v1.tflite",
            delegate: "CPU",
          },
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        });
        if (!alive.current) {
          task.close();
          return;
        }
        model.current = task;
      }
      const found = maskFromPoint(model.current, base.current, x, y),
        m = mask.current;
      snapshot();
      const ctx = m.getContext("2d")!;
      ctx.clearRect(0, 0, m.width, m.height);
      ctx.drawImage(found, 0, 0, m.width, m.height);
      repaint();
      setVersion((n) => n + 1);
    } catch (e) {
      if (alive.current) setError("主体识别失败，可重试或使用补选工具");
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function position(e: React.PointerEvent<HTMLCanvasElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)),
      y: Math.max(0, Math.min(1, (e.clientY - box.top) / box.height)),
    };
  }
  function stroke(pt: { x: number; y: number }) {
    const m = mask.current!,
      ctx = m.getContext("2d")!,
      w = Math.max(1, (Math.min(m.width, m.height) * radius) / 100),
      from = last.current ?? pt;
    ctx.save();
    ctx.globalCompositeOperation =
      mode === "erase" ? "destination-out" : "source-over";
    ctx.lineWidth = 2 * w;
    ctx.lineCap = "round";
    ctx.strokeStyle = ctx.fillStyle = "rgb(62,190,242)";
    ctx.beginPath();
    ctx.moveTo(from.x * m.width, from.y * m.height);
    ctx.lineTo(pt.x * m.width, pt.y * m.height);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(pt.x * m.width, pt.y * m.height, w, 0, 2 * Math.PI);
    ctx.fill();
    ctx.restore();
    last.current = pt;
    repaint();
  }
  async function publish() {
    const im = source.current,
      m = mask.current;
    if (!im || !m || working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      const alpha = m.getContext("2d")!.getImageData(0, 0, m.width, m.height);
      if (!alpha.data.some((v, i) => i % 4 === 3 && v > 0))
        throw new Error("请先选取主体");
      async function file(background: boolean) {
        const c = surface(im!.naturalWidth, im!.naturalHeight),
          ctx = c.getContext("2d")!;
        ctx.drawImage(im!, 0, 0);
        ctx.globalCompositeOperation = background
          ? "destination-out"
          : "destination-in";
        ctx.drawImage(m!, 0, 0, c.width, c.height);
        return new File(
          [await png(c)],
          title + (background ? " · 背景" : " · 主体") + ".png",
          { type: "image/png" },
        );
      }
      const subject = await file(false),
        background = layers ? await file(true) : undefined;
      if (alive.current)
        await save(subject, background, {
          width: im.naturalWidth,
          height: im.naturalHeight,
        });
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <div className="wb-frame-study">
      <div className="wb-frame-study-options">
        {(Object.keys(modes) as Mode[]).filter(k=>!matte || k!=="point").map((k) => {
          const Icon =
            k === "point" ? MousePointer2 : k === "paint" ? Brush : Eraser;
          return (
            <button
              key={k}
              aria-pressed={mode === k}
              disabled={busy}
              onClick={() => setMode(k)}
            >
              <Icon size={15} />
              {modes[k]}
            </button>
          );
        })}
        {mode !== "point" && (
          <label>
            笔刷大小{" "}
            <input
              type="range"
              min="1"
              max="24"
              value={radius}
              onChange={(e) => setRadius(+e.target.value)}
            />
          </label>
        )}
        <button
          disabled={busy || !history.current.length}
          aria-label="撤销选区"
          onClick={() => {
            const prior = history.current.pop();
            if (prior) {
              mask.current!.getContext("2d")!.putImageData(prior, 0, 0);
              repaint();
              setVersion((n) => n + 1);
            }
          }}
        >
          <Undo2 size={15} />
        </button>
      </div>
      <div className="wb-cutout-stage">
        <canvas
          ref={view}
          aria-label="主体选区"
          onPointerDown={(e) => {
            if (!ready || working.current || e.button !== 0) return;
            const pt = position(e);
            if (mode === "point") {
              void point(pt.x, pt.y);
              return;
            }
            e.currentTarget.setPointerCapture(e.pointerId);
            snapshot();
            last.current = null;
            stroke(pt);
            setVersion((n) => n + 1);
          }}
          onPointerMove={(e) => {
            if (last.current) stroke(position(e));
          }}
          onPointerUp={() => {
            last.current = null;
          }}
          onLostPointerCapture={() => {
            last.current = null;
          }}
        />
      </div>
      <div className="wb-frame-study-options">
        {error && <span role="alert">{error}</span>}
        <button
          className="primary"
          disabled={busy || !version}
          onClick={() => void publish()}
        >
          {busy ? "处理中…" : layers ? "保存主体与背景图层" : "保存透明图片"}
        </button>
      </div>
    </div>
  );
}
