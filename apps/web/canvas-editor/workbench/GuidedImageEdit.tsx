import { useEffect, useRef, useState } from "react";
import { matches, normalizeForm } from "@fumiao/plugin-sdk/model-form";
import { creditUnits } from "@fumiao/plugin-sdk/credit-amount.js";
import type { MediaQuote } from "../../studio/state";
import { defaults, type Studio } from "../types";
import { useMediaQuote } from "../useMediaQuote";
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
  "智能改图" | "消除笔" | "扩图" | "智能多尺寸" | "图片调色" | "超清";
export type PreparedImage = {
  file?: File;
  width: number;
  height: number;
  prompt?: string;
  model?: string;
  generationRatio?: string;
  authorization?: MediaQuote | Pick<MediaQuote, "price_revision">;
};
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
  save,
  studio,
  models,
}: {
  tool: GuidedTool;
  media: string;
  title: string;
  save: (v: PreparedImage) => Promise<void>;
  studio: Studio;
  models: [string, string][];
}) {
  const [source, setSource] = useState<HTMLImageElement | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [ratio, setRatio] = useState("原比例"),
    [factor, setFactor] = useState(tool === "超清" ? 2 : 1.5);
  const [dimensions, setDimensions] = useState({ w: 1.5, h: 1.5 }),
    [anchor, setAnchor] = useState({ x: 0.5, y: 0.5 });
  const [strokes, setStrokes] = useState<GuideMark[]>([]),
    [redo, setRedo] = useState<GuideMark[]>([]),
    [mode, setMode] = useState<GuideMode>(tool === "消除笔" ? "画笔" : "标记"),
    [annotation, setAnnotation] = useState(""),
    [weight, setWeight] = useState(0.06),
    [prompt, setPrompt] = useState("");
  const [tone, setTone] = useState({ light: 1, contrast: 1, color: 1 });
  const [modelId, setModelId] = useState(models[0]?.[0] ?? "");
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
  const brush = tool === "智能改图" || tool === "消除笔",
    expand = tool === "扩图",
    resize = tool === "智能多尺寸";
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
  if (expand || resize) {
    if (ratio === "自定义") {
      width = sw * dimensions.w;
      height = sh * dimensions.h;
    } else {
      height = Math.max(sh, sw / aspect) * (expand ? factor : 1);
      width = height * aspect;
    }
  } else if (tool === "超清") {
    width *= factor;
    height *= factor;
  }
  const cap = Math.min(
    1,
    4096 / Math.max(width, height),
    Math.sqrt(16000000 / (width * height)),
  );
  const ow = Math.max(1, Math.round(width * cap)),
    oh = Math.max(1, Math.round(height * cap));
  const model = models.some(([id]) => id === modelId) ? modelId : "";
  const form = model ? studio.model_forms[model] : undefined;
  const offered = (form?.fields.ratio?.enum ?? studio.ratios)
    .map(String)
    .filter((r) => /^\d+:\d+$/.test(r));
  const distance = (r: string) => {
    const [w, h] = r.split(":").map(Number);
    return Math.abs(Math.log(((w / h) * oh) / ow));
  };
  const generationRatio = offered.reduce(
    (best, r) => (distance(r) < distance(best) ? r : best),
    offered[0] || "1:1",
  );
  const published = studio.pricing.published?.some(
    (entry) => entry.model === model && entry.price.kind === "image",
  );
  const quote = useMediaQuote(
    source && (brush || expand) && form && published
      ? {
          model,
          kind: "image",
          params: normalizeForm(form, { ratio: generationRatio }),
          refs: [media],
          count: 1,
        }
      : null,
    studio.workspace_id,
    studio.pricing.revision,
  );
  const tiers = form?.tiers.filter((tier) =>
    matches(tier.when, {
      ratio: generationRatio,
      resolution: defaults.resolution,
      seconds: defaults.seconds,
      quality: defaults.quality,
      image_quality: defaults.image_quality,
    }),
  );
  const price =
    !published && tiers?.length === 1
      ? studio.pricing.items.find((p) => p.key === model + "|" + tiers[0].tier)
      : undefined;
  const authorized = published
    ? quote.authorization
    : price?.amount != null
      ? { price_revision: studio.pricing.revision }
      : undefined;
  const charge = published
    ? quote.authorization?.max_charge
    : price?.amount != null
      ? String(price.amount)
      : undefined;
  const insufficient =
    charge !== undefined &&
    creditUnits(charge) >
      creditUnits(
        studio.credits.exact?.available ?? String(studio.credits.available),
      );
  const submittingPaid = Boolean((brush || expand) && model);
  const submitLabel = submittingPaid
    ? "生成图片"
    : brush || expand
      ? "创建生成节点"
      : "保存到画布";
  const fit = resize
    ? Math.min(width / sw, height / sh)
    : expand
      ? 1
      : width / sw;
  function render(limit: number, preview: boolean) {
    const scale = Math.min(1, limit / Math.max(ow, oh));
    const cv = createCanvas(ow * scale, oh * scale),
      ctx = cv.getContext("2d")!;
    if (!source) return cv;
    const k = cv.width / width,
      iw = sw * fit * k,
      ih = sh * fit * k,
      x = (cv.width - iw) * anchor.x,
      y = (cv.height - ih) * anchor.y;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.filter =
      "brightness(" +
      tone.light +
      ") contrast(" +
      tone.contrast +
      ") saturate(" +
      tone.color +
      ")";
    ctx.drawImage(source, x, y, iw, ih);
    ctx.filter = "none";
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
    const cv = render(850, true);
    view.current.width = cv.width;
    view.current.height = cv.height;
    view.current.getContext("2d")!.drawImage(cv, 0, 0);
  }, [source, strokes, ow, oh, anchor, tone, tool, ratio, factor, dimensions]);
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
      (submittingPaid && (!authorized || insufficient))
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
      const out = render(Infinity, false);
      const command = expand
        ? "自然扩展图像中的透明区域，保持原图内容和空间构图。"
        : tool === "消除笔"
          ? "移除透明选区内的物体并用周围环境无痕补全。"
          : tool === "智能改图"
            ? paint
              ? "依据修改要求重绘透明选区，保留其他区域的原始细节。"
              : "按照修改要求调整整张参考图。"
            : "";
      await save({
        model: model || undefined,
        generationRatio: form ? generationRatio : undefined,
        authorization: submittingPaid ? authorized : undefined,
        file:
          tool === "智能改图" && !paint
            ? undefined
            : new File(
                [await png(out)],
                title + " · " + (command ? "编辑模板" : tool) + ".png",
                { type: "image/png" },
              ),
        width: out.width,
        height: out.height,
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
      {(expand || resize) && (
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
                if (expand || resize) beginDrag(e, "move");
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
          {(expand || resize) &&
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
      {(expand || resize) && ratio === "自定义" && (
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
      {tool === "超清" && (
        <label>
          放大倍率
          <select value={factor} onChange={(e) => setFactor(+e.target.value)}>
            {[1.5, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n}x
              </option>
            ))}
          </select>
        </label>
      )}
      {tool === "图片调色" && (
        <div className="wb-raster-bar">
          {(
            [
              ["light", "亮度"],
              ["contrast", "对比度"],
              ["color", "饱和度"],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type="range"
                min={key === "color" ? 0 : 0.4}
                max="2"
                step=".01"
                value={tone[key]}
                onChange={(e) =>
                  setTone((v) => ({ ...v, [key]: +e.target.value }))
                }
              />
            </label>
          ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions wb-guided-prompt">
        {(brush || expand) && (
          <textarea
            rows={1}
            aria-label={
              tool === "智能改图"
                ? "描述你想如何调整图片"
                : "描述希望如何修改选中区域"
            }
            placeholder={
              tool === "智能改图"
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
            onChange={(e) => setModelId(e.target.value)}
          >
            {models.map(([id, name]) => (
              <option value={id} key={id}>
                {name}
              </option>
            ))}
            <option value="">仅创建节点</option>
          </select>
        )}
        <span className="wb-guided-size" aria-live="polite">
          {submittingPaid
            ? charge !== undefined
              ? (insufficient ? "积分不足 · " : "✦ ") + charge
              : quote.error || (published ? "报价中…" : "暂无报价")
            : source && ow + " × " + oh}
        </span>
        <button
          className="primary"
          disabled={
            !source ||
            busy ||
            (submittingPaid && (!authorized || !!insufficient)) ||
            (tool === "消除笔" &&
              !strokes.some((mark) => mark.mode !== "橡皮擦")) ||
            (tool === "智能改图" && !prompt.trim())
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
