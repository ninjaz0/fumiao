import { useEffect, useRef, useState } from "react";
import { Camera, Film, RotateCcw } from "lucide-react";
import { loadRaster } from "./raster-edit";

export type SaveFrame = (
  frame: HTMLCanvasElement,
  label: string,
) => Promise<void>;
type Props = { media: string; save: SaveFrame };
function canvas(width: number, height: number) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}
type Angle = { yaw: number; pitch: number; fov: number };
const initial: Angle = { yaw: 0, pitch: 0, fov: 78 };
const rad = Math.PI / 180;
function project(
  source: ImageData,
  target: HTMLCanvasElement,
  { yaw, pitch, fov }: Angle,
) {
  const { width, height } = target;
  const ctx = target.getContext("2d")!;
  const image = ctx.createImageData(width, height);
  const tangent = Math.tan((fov * rad) / 2),
    sx = (tangent * 2) / height;
  const sy = Math.sin(yaw * rad),
    cy = Math.cos(yaw * rad),
    sp = Math.sin(pitch * rad),
    cp = Math.cos(pitch * rad);
  const { width: sw, height: sh, data } = source;
  for (let y = 0; y < height; y++) {
    const vy = (height / 2 - y - 0.5) * sx,
      up = cp * vy + sp,
      z = cp - sp * vy;
    for (let x = 0; x < width; x++) {
      const vx = (x + 0.5 - width / 2) * sx,
        n = Math.sqrt(vx * vx + vy * vy + 1);
      const u =
        (0.5 + Math.atan2(vx * cy + z * sy, z * cy - vx * sy) / (2 * Math.PI)) *
        sw;
      const v =
        (0.5 - Math.asin(Math.max(-1, Math.min(1, up / n))) / Math.PI) * sh;
      const from =
          (Math.min(sh - 1, Math.max(0, Math.floor(v))) * sw +
            ((Math.floor(u) + sw) % sw)) *
          4,
        to = (y * width + x) * 4;
      image.data[to] = data[from];
      image.data[to + 1] = data[from + 1];
      image.data[to + 2] = data[from + 2];
      image.data[to + 3] = data[from + 3];
    }
  }
  ctx.putImageData(image, 0, 0);
}
export function PanoramaView({ media, save }: Props) {
  const frame = useRef<HTMLCanvasElement>(null),
    raw = useRef<ImageData | null>(null),
    drag = useRef<{ x: number; y: number; view: Angle } | null>(null);
  const [view, setView] = useState(initial),
    [ratio, setRatio] = useState("16:9"),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [rw, rh] = ratio.split(":").map(Number);
  useEffect(() => {
    let live = true;
    raw.current = null;
    setReady(false);
    void loadRaster(media)
      .then((im) => {
        if (!live) return;
        const c = canvas(im.naturalWidth, im.naturalHeight),
          ctx = c.getContext("2d", { willReadFrequently: true })!;
        ctx.drawImage(im, 0, 0);
        raw.current = ctx.getImageData(0, 0, c.width, c.height);
        setReady(true);
      })
      .catch(() => {
        if (live) setError("无法读取全景图");
      });
    return () => {
      live = false;
      raw.current = null;
    };
  }, [media]);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (raw.current && frame.current)
        project(raw.current, frame.current, view);
    });
    return () => cancelAnimationFrame(id);
  }, [view, ratio, ready]);
  const zoom = (v: number) => Math.max(25, Math.min(115, v));
  async function publish() {
    if (!raw.current || busy) return;
    setBusy(true);
    setError("");
    try {
      const factor = 1280 / Math.max(rw, rh),
        result = canvas(Math.round(rw * factor), Math.round(rh * factor));
      project(raw.current, result, view);
      await save(result, "全景取景");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="wb-frame-study">
      <div className="wb-panorama-stage">
        <canvas
          ref={frame}
          width={Math.round((640 * rw) / Math.max(rw, rh))}
          height={Math.round((640 * rh) / Math.max(rw, rh))}
          aria-label="全景取景器"
          tabIndex={0}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, y: e.clientY, view };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            const factor =
              d.view.fov /
              Math.max(1, e.currentTarget.getBoundingClientRect().height);
            setView({
              ...d.view,
              yaw: d.view.yaw - (e.clientX - d.x) * factor,
              pitch: Math.max(
                -89,
                Math.min(89, d.view.pitch + (e.clientY - d.y) * factor),
              ),
            });
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onWheel={(e) =>
            setView((s) => ({
              ...s,
              fov: zoom(s.fov + Math.sign(e.deltaY) * 4),
            }))
          }
          onKeyDown={(e) => {
            const directions: Record<string, [number, number]> = {
              ArrowLeft: [-5, 0],
              ArrowRight: [5, 0],
              ArrowDown: [0, -5],
              ArrowUp: [0, 5],
            };
            const step = directions[e.key];
            if (step) {
              e.preventDefault();
              setView((s) => ({
                ...s,
                yaw: s.yaw + step[0],
                pitch: Math.max(-89, Math.min(89, s.pitch + step[1])),
              }));
            }
          }}
        />
      </div>
      <div className="wb-frame-study-options">
        <label>
          画幅{" "}
          <select value={ratio} onChange={(e) => setRatio(e.target.value)}>
            {["16:9", "9:16", "1:1", "4:3"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label>
          视场角{" "}
          <input
            type="range"
            min="25"
            max="115"
            value={view.fov}
            onChange={(e) => setView({ ...view, fov: +e.target.value })}
          />
          <output>{Math.round(view.fov)}°</output>
        </label>
        <button onClick={() => setView(initial)}>
          <RotateCcw size={15} />
          复位
        </button>
        <button
          className="primary"
          disabled={!ready || busy}
          onClick={() => void publish()}
        >
          <Camera size={15} />
          保存取景
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function waitMedia(v: HTMLVideoElement, event: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    const clear = () => {
      v.removeEventListener(event, done);
      v.removeEventListener("error", fail);
      signal.removeEventListener("abort", abort);
      clearTimeout(timer);
    };
    const done = () => {
        clear();
        resolve();
      },
      fail = () => {
        clear();
        reject(new Error("视频帧读取失败"));
      },
      abort = () => {
        clear();
        reject(new DOMException("已取消", "AbortError"));
      };
    timer = setTimeout(fail, 12000);
    if (signal.aborted) return abort();
    v.addEventListener(event, done, { once: true });
    v.addEventListener("error", fail, { once: true });
    signal.addEventListener("abort", abort, { once: true });
  });
}
type Sample = { time: number; image: HTMLCanvasElement };
const frameTime = (t: number) =>
  Math.floor(t / 60) + ":" + (t % 60).toFixed(2).padStart(5, "0");
export function Filmstrip({ media, save }: Props) {
  const [count, setCount] = useState(9),
    [samples, setSamples] = useState<Sample[]>([]),
    [chosen, choose] = useState(0);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const preview = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const ctl = new AbortController(),
      video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    setSamples([]);
    choose(0);
    setError("");
    async function sample() {
      const loaded = waitMedia(video, "loadeddata", ctl.signal);
      video.src = "/media/" + encodeURIComponent(media);
      await loaded;
      if (!Number.isFinite(video.duration) || video.duration <= 0)
        throw new Error("视频时长无效");
      const results: Sample[] = [];
      for (let i = 0; i < count; i++) {
        const time = (video.duration * (i + 0.5)) / count;
        const sought = waitMedia(video, "seeked", ctl.signal);
        video.currentTime = time;
        await sought;
        const scale = 400 / Math.max(video.videoWidth, video.videoHeight),
          im = canvas(
            Math.max(1, Math.round(video.videoWidth * scale)),
            Math.max(1, Math.round(video.videoHeight * scale)),
          );
        im.getContext("2d")!.drawImage(video, 0, 0, im.width, im.height);
        results.push({ time, image: im });
      }
      ctl.signal.throwIfAborted();
      setSamples(results);
      if (preview.current) preview.current.currentTime = results[0].time;
    }
    void sample().catch((e) => {
      if (!ctl.signal.aborted) setError((e as Error).message);
    });
    return () => {
      ctl.abort();
      video.removeAttribute("src");
      video.load();
    };
  }, [count, media]);
  async function publish() {
    if (!samples.length || busy) return;
    setBusy(true);
    setError("");
    try {
      const cols = Math.sqrt(count),
        w = samples[0].image.width,
        h = samples[0].image.height;
      const result = canvas(cols * w, cols * (h + 26)),
        ctx = result.getContext("2d")!;
      ctx.fillStyle = "#191919";
      ctx.fillRect(0, 0, result.width, result.height);
      ctx.font = "14px system-ui";
      ctx.fillStyle = "#fff";
      samples.forEach(({ image, time }, i) => {
        const x = (i % cols) * w,
          y = Math.floor(i / cols) * (h + 26);
        ctx.drawImage(image, x, y);
        ctx.fillText(frameTime(time), x + 6, y + h + 18);
      });
      await save(result, "拉片");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="wb-frame-study">
      <video
        controls
        ref={preview}
        src={"/media/" + encodeURIComponent(media)}
        playsInline
        preload="auto"
        aria-label="拉片预览"
      />
      <div className="wb-filmstrip" aria-label="采样帧">
        {samples.map(({ image, time }, i) => (
          <button
            key={i}
            onClick={() => {
              choose(i);
              if (preview.current) {
                preview.current.pause();
                preview.current.currentTime = time;
              }
            }}
            aria-pressed={chosen === i}
          >
            <canvas
              width={image.width}
              height={image.height}
              ref={(c) => {
                if (c) c.getContext("2d")!.drawImage(image, 0, 0);
              }}
            />
            {frameTime(time)}
          </button>
        ))}
      </div>
      <div className="wb-frame-study-options">
        <label>
          采样帧数{" "}
          <select
            disabled={busy}
            value={count}
            onChange={(e) => setCount(+e.target.value)}
          >
            {[4, 9, 16].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        {!samples.length && !error && <span role="status">正在读取画面…</span>}
        <button
          className="primary"
          disabled={!samples.length || busy}
          onClick={() => void publish()}
        >
          <Film size={15} />
          保存拉片图
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
