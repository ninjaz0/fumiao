import { useEffect, useRef, useState } from "react";
import { referenceImagePixelLimit } from "@fumiao/original-api/asset-limits";
import type { Studio } from "../types";
import { useImageEditGeneration, type PreparedImage } from "./useImageEditGeneration";
import {
  ArrowUp,
  Brush,
  Eraser,
  MapPin,
  MoveUpRight,
  Redo2,
  Type,
  Undo2,
} from "lucide-react";
import { loadRaster, png, type Point } from "./raster-edit";
import {
  drawGuidance,
  guidanceNotes,
  type GuideMark,
  type GuideMode,
} from "./image-guidance";

export type GuidedTool =
  "智能改图" | "局部重绘" | "消除笔" | "扩图";
const markTools = [
  ["标记", MapPin],
  ["画笔", Brush],
  ["箭头", MoveUpRight],
  ["文字", Type],
  ["橡皮擦", Eraser],
] as const;
const ratios = [
  "原比例",
  "21:9",
  "16:9",
  "4:3",
  "1:1",
  "3:4",
  "9:16",
  "自定义",
];
const handles = ["nw", "n", "ne", "w", "e", "sw", "s", "se"] as const;
type Handle = (typeof handles)[number];
function createCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}
function constrain(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}
export function GuidedImageEdit({
  tool,
  media,
  title,
  preserveRepaintSize = false,
  prepareReference = false,
  save,
  studio,
  models,
}: {
  tool: GuidedTool;
  media: string;
  title: string;
  preserveRepaintSize?: boolean;
  prepareReference?: boolean;
  save: (v: PreparedImage) => Promise<void>;
  studio: Studio;
  models: [string, string][];
}) {
  const [source, setSource] = useState<HTMLImageElement | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [ratio, setRatio] = useState("原比例"),
    [factor, setFactor] = useState(1.5);
  const [dimensions, setDimensions] = useState({ w: 1.5, h: 1.5 }),
    [anchor, setAnchor] = useState({ x: 0.5, y: 0.5 });
  const [strokes, setStrokes] = useState<GuideMark[]>([]),
    [redo, setRedo] = useState<GuideMark[]>([]),
    [mode, setMode] = useState<GuideMode>(tool === "消除笔" || tool === "局部重绘" ? "画笔" : "标记"),
    [annotation, setAnnotation] = useState(""),
    [weight, setWeight] = useState(0.06),
    [prompt, setPrompt] = useState("");
  const view = useRef<HTMLCanvasElement>(null),
    drawing = useRef(false),
    lock = useRef(false);
  const drag = useRef<{
    part: Handle | "move";
    x: number;
    y: number;
    ax: number;
    ay: number;
    w: number;
    h: number;
    box: DOMRect;
  } | null>(null);
  const brush = tool !== "扩图",
    expand = tool === "扩图";
  useEffect(() => {
    let active = true;
    void loadRaster(media)
      .then((im) => {
        if (active) setSource(im);
      })
      .catch(() => {
        if (active) setError("无法读取图片");
      });
    return () => {
      active = false;
    };
  }, [media]);
  const sw = source?.naturalWidth || 1,
    sh = source?.naturalHeight || 1;
  const [rw, rh] = ratio.split(":").map(Number),
    aspect = rw && rh ? rw / rh : sw / sh;
  let width = sw,
    height = sh;
  if (expand) {
    if (ratio === "自定义") {
      width = sw * dimensions.w;
      height = sh * dimensions.h;
    } else {
      height = Math.max(sh, sw / aspect) * factor;
      width = height * aspect;
    }
  }
  const cap = Math.min(
    1,
    4096 / Math.max(width, height),
    Math.sqrt(16000000 / (width * height)),
  );
  const ow = Math.max(1, Math.round(width * cap)),
    oh = Math.max(1, Math.round(height * cap));
  const fullWidth = Math.round(width), fullHeight = Math.round(height);
  const expandOverLimit = expand && preserveRepaintSize && fullWidth * fullHeight > referenceImagePixelLimit;
  const generation = useImageEditGeneration(studio, models, media, ow, oh, Boolean(source && (brush || expand) && !expandOverLimit));
  const { model, authorization } = generation;
  const submittingPaid = Boolean((brush || expand) && model);
  const submitLabel = submittingPaid
    ? "生成图片"
    : brush || expand
      ? "创建生成节点"
      : "保存到画布";
  const fit = expand ? 1 : width / sw;
  function render(canvasWidth: number, canvasHeight: number, preview: boolean, originalPixels = false) {
    const cv = createCanvas(canvasWidth, canvasHeight),
      ctx = cv.getContext("2d")!;
    if (!source) return cv;
    const k = originalPixels ? 1 : cv.width / width,
      iw = sw * fit * k,
      ih = sh * fit * k,
      x = (cv.width - iw) * anchor.x,
      y = (cv.height - ih) * anchor.y;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, originalPixels ? Math.round(x) : x, originalPixels ? Math.round(y) : y, iw, ih);
    if (brush) {
      const overlay = createCanvas(cv.width, cv.height);
      drawGuidance(overlay, strokes, preview);
      if (!preview) ctx.globalCompositeOperation = "destination-out";
      ctx.drawImage(overlay, 0, 0);
    }
    return cv;
  }
  useEffect(() => {
    if (!source || !view.current) return;
    const scale = Math.min(1, 850 / Math.max(ow, oh));
    const cv = render(ow * scale, oh * scale, true);
    view.current.width = cv.width;
    view.current.height = cv.height;
    view.current.getContext("2d")!.drawImage(cv, 0, 0);
  }, [source, strokes, ow, oh, anchor, tool, ratio, factor, dimensions]);
  function pos(event: React.PointerEvent<HTMLCanvasElement>): Point {
    const b = event.currentTarget.getBoundingClientRect();
    return {
      x: constrain((event.clientX - b.x) / b.width, 0, 1),
      y: constrain((event.clientY - b.y) / b.height, 0, 1),
    };
  }
  function beginDrag(
    e: React.PointerEvent<HTMLElement>,
    part: Handle | "move",
  ) {
    if (!view.current || busy) return;
    const box = view.current.getBoundingClientRect(),
      state = {
        part,
        x: e.clientX,
        y: e.clientY,
        ax: anchor.x,
        ay: anchor.y,
        w: width / sw,
        h: height / sh,
        box,
      };
    drag.current = state;
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function moveDrag(e: React.PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.x) / d.box.width,
      dy = (e.clientY - d.y) / d.box.height;
    if (d.part === "move") {
      setAnchor({
        x: constrain(d.ax + (dx * d.w) / Math.max(0.01, d.w - 1), 0, 1),
        y: constrain(d.ay + (dy * d.h) / Math.max(0.01, d.h - 1), 0, 1),
      });
      return;
    }
    const west = d.part.includes("w"),
      east = d.part.includes("e"),
      north = d.part.includes("n"),
      south = d.part.includes("s");
    const nw = constrain(d.w * (1 + (east ? dx : west ? -dx : 0)), 1, 4),
      nh = constrain(d.h * (1 + (south ? dy : north ? -dy : 0)), 1, 4);
    setRatio("自定义");
    setDimensions({ w: nw, h: nh });
    setAnchor({
      x:
        nw === 1
          ? 0.5
          : constrain(
              (d.ax * (d.w - 1) + (west ? nw - d.w : 0)) / (nw - 1),
              0,
              1,
            ),
      y:
        nh === 1
          ? 0.5
          : constrain(
              (d.ay * (d.h - 1) + (north ? nh - d.h : 0)) / (nh - 1),
              0,
              1,
            ),
    });
  }
  async function apply() {
    if (
      !source ||
      lock.current ||
      expandOverLimit ||
      (submittingPaid && !authorization)
    )
      return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const mask = createCanvas(256, 256);
      if (brush) drawGuidance(mask, strokes, false);
      const paint =
        brush &&
        mask
          .getContext("2d")!
          .getImageData(0, 0, mask.width, mask.height)
          .data.some((v, i) => i % 4 === 3 && v > 0);
      if (tool === "消除笔" && !paint) throw new Error("请先涂抹要消除的部分");
      if (tool === "局部重绘" && !paint) throw new Error("请先涂出要重绘的区域");
      const command = expand
        ? "自然扩展图像中的透明区域，保持原图内容和空间构图。"
        : tool === "消除笔"
          ? "移除透明选区内的物体并用周围环境无痕补全。"
          : tool === "智能改图" || tool === "局部重绘"
            ? paint
              ? "依据修改要求重绘透明选区，保留其他区域的原始细节。"
              : "按照修改要求调整整张参考图。"
            : "";
      const nativeSize = ow === fullWidth && oh === fullHeight;
      const referenceOnly = tool === "智能改图" && !paint;
      const file = !referenceOnly || prepareReference || !nativeSize
        ? new File(
            [await png(render(ow, oh, false, expand && nativeSize))],
            title + (referenceOnly ? " · 编辑参考图.png" : " · 编辑模板.png"),
            { type: "image/png" },
          )
        : undefined;
      // The provider sees only the compact template. Keep a second masked image for local composition.
      const fullSizeTemplate = preserveRepaintSize && (paint || expand) &&
        !nativeSize && fullWidth * fullHeight <= referenceImagePixelLimit
        ? new File([await png(render(fullWidth, fullHeight, false, true))], title + " · 原尺寸重绘模板.png", { type: "image/png" })
        : undefined;
      await save({
        model: model || undefined,
        params: generation.params,
        authorization: submittingPaid ? authorization : undefined,
        file,
        fullSizeTemplate,
        referenceOnly,
        width: ow,
        height: oh,
        prompt: command
          ? [command, paint && guidanceNotes(strokes, mask), prompt.trim()]
              .filter(Boolean)
              .join("\n")
          : undefined,
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="wb-guided-edit">
      {expand && (
        <div className="wb-raster-bar" role="toolbar" aria-label="扩图设置">
          {expand && (
            <select
              aria-label="扩图倍率"
              value={factor}
              onChange={(e) => {
                setFactor(+e.target.value);
                if (ratio === "自定义") {
                  setDimensions({ w: +e.target.value, h: +e.target.value });
                }
              }}
            >
              {[1.2, 1.5, 2, 3].map((n) => (
                <option key={n} value={n}>
                  {n}x
                </option>
              ))}
            </select>
          )}
          {ratios.map((r) => (
            <button
              key={r}
              aria-pressed={ratio === r}
              onClick={() => {
                if (r === "自定义")
                  setDimensions({ w: width / sw, h: height / sh });
                setRatio(r);
              }}
            >
              {r}
            </button>
          ))}
        </div>
      )}
      {brush && (
        <div className="wb-raster-bar" role="toolbar" aria-label="选区工具">
          {markTools
            .filter(
              ([name]) =>
                tool !== "消除笔" || name === "画笔" || name === "橡皮擦",
            )
            .map(([name, Icon]) => (
              <button
                key={name}
                type="button"
                aria-label={name}
                aria-pressed={mode === name}
                onClick={() => setMode(name)}
              >
                <Icon size={15} />
                {name}
              </button>
            ))}
          {(mode === "画笔" || mode === "橡皮擦") && (
            <label>
              <input
                type="range"
                aria-label="画笔大小"
                min=".01"
                max=".3"
                step=".01"
                value={weight}
                onChange={(e) => setWeight(+e.target.value)}
              />
            </label>
          )}
          {mode === "文字" && (
            <input
              aria-label="标注文字"
              placeholder="输入标注文字"
              maxLength={80}
              value={annotation}
              onChange={(e) => setAnnotation(e.target.value)}
            />
          )}
          <button
            disabled={!strokes.length || busy}
            aria-label="撤销笔画"
            onClick={() => {
              setRedo([...redo, strokes[strokes.length - 1]]);
              setStrokes(strokes.slice(0, -1));
            }}
          >
            <Undo2 size={16} />
          </button>
          <button
            aria-label="重做笔画"
            disabled={!redo.length || busy}
            onClick={() => {
              setStrokes([...strokes, redo[redo.length - 1]]);
              setRedo(redo.slice(0, -1));
            }}
          >
            <Redo2 size={16} />
          </button>
        </div>
      )}
      <div className="wb-guided-stage">
        <div className="wb-guided-frame">
          <canvas
            ref={view}
            aria-label={brush ? "涂抹修改区域" : "图片预览"}
            onPointerDown={(e) => {
              if (!source || busy) return;
              if (!brush) {
                if (expand) beginDrag(e, "move");
                return;
              }
              if (mode === "文字" && !annotation.trim()) {
                setError("请输入标注文字，再点击图片标记位置");
                return;
              }
              setError("");
              drawing.current =
                mode === "画笔" || mode === "箭头" || mode === "橡皮擦";
              e.currentTarget.setPointerCapture(e.pointerId);
              const p = pos(e);
              setRedo([]);
              setStrokes((a) => [
                ...a,
                {
                  mode,
                  path: [p],
                  weight,
                  text: mode === "文字" ? annotation.trim() : undefined,
                },
              ]);
            }}
            onPointerMove={(e) => {
              if (drag.current) {
                moveDrag(e);
                return;
              }
              if (!drawing.current) return;
              const p = pos(e);
              setStrokes((a) => {
                const stroke = a.at(-1);
                return stroke
                  ? [
                      ...a.slice(0, -1),
                      {
                        ...stroke,
                        path:
                          stroke.mode === "箭头"
                            ? [stroke.path[0], p]
                            : [...stroke.path, p],
                      },
                    ]
                  : a;
              });
            }}
            onPointerUp={() => {
              drag.current = null;
              drawing.current = false;
            }}
            onPointerCancel={() => {
              drag.current = null;
              drawing.current = false;
            }}
          />
          {expand &&
            handles.map((h) => (
              <button
                key={h}
                className={"wb-expand-handle at-" + h}
                aria-label={"调整边界 " + h}
                onPointerDown={(e) => beginDrag(e, h)}
                onPointerMove={moveDrag}
                onPointerUp={() => {
                  drag.current = null;
                }}
                onPointerCancel={() => {
                  drag.current = null;
                }}
              />
            ))}
        </div>
      </div>
      {expand && ratio === "自定义" && (
        <div className="wb-raster-bar">
          {(["w", "h"] as const).map((axis, i) => (
            <label key={axis}>
              {i ? "高度" : "宽度"}
              <input
                type="number"
                aria-label={i ? "高度倍率" : "宽度倍率"}
                min="1"
                max="4"
                step=".05"
                value={Math.round(dimensions[axis] * 100) / 100}
                onChange={(e) => {
                  const n = +e.target.value;
                  if (n >= 1 && n <= 4)
                    setDimensions((d) => ({ ...d, [axis]: n }));
                }}
              />
            </label>
          ))}
        </div>
      )}
      {(expandOverLimit || error) && (
        <p role="alert">{expandOverLimit ? "扩图结果超过 3200 万像素，请减小扩图范围。" : error}</p>
      )}
      <div className="dialog-actions wb-guided-prompt">
        {(brush || expand) && (
          <textarea
            rows={1}
            aria-label={
              tool !== "消除笔" && !expand
                ? "描述你想如何调整图片"
                : "描述希望如何修改选中区域"
            }
            placeholder={
              tool !== "消除笔" && !expand
                ? "描述你想如何调整图片"
                : "描述希望如何修改选中区域"
            }
            value={prompt}
            maxLength={1800}
            onChange={(e) => setPrompt(e.target.value)}
          />
        )}
        {(brush || expand) && models.length > 0 && (
          <select
            aria-label="编辑模型"
            value={model}
            onChange={(e) => generation.setModel(e.target.value)}
          >
            {models.map(([id, name]) => (
              <option value={id} key={id}>
                {name}
              </option>
            ))}
            <option value="">仅创建节点</option>
          </select>
        )}
        {(brush || expand) && model && (generation.resolutions.length > 0 ? (
          <select aria-label="分辨率" value={String(generation.params.resolution ?? "")} onChange={e => generation.setSize(e.target.value)}>
            {generation.resolutions.map(r => <option key={r.value} value={r.value} disabled={r.disabled}>{r.label}</option>)}
          </select>
        ) : generation.native ? <span className="wb-native-resolution" aria-label="分辨率：原生">原生</span> : null)}
        <span className="wb-guided-size" aria-live="polite">
          {submittingPaid && !expandOverLimit ? generation.cost :
            source && (expand ? fullWidth + " × " + fullHeight : ow + " × " + oh)}
        </span>
        <button
          className="primary"
          disabled={
            !source ||
            busy ||
            expandOverLimit ||
            (submittingPaid && !authorization) ||
            ((tool === "消除笔" || tool === "局部重绘") &&
              !strokes.some((mark) => mark.mode !== "橡皮擦")) ||
            ((tool === "智能改图" || tool === "局部重绘") && !prompt.trim())
          }
          aria-label={submitLabel}
          title={submitLabel}
          onClick={() => void apply()}
        >
          {busy ? "…" : brush || expand ? <ArrowUp size={18} /> : "保存到画布"}
        </button>
      </div>
    </div>
  );
}
