import { useEffect, useRef, useState } from "react";
import { ScanLine, Check, ChevronDown, SlidersHorizontal } from "lucide-react";
import { referenceImagePixelLimit } from "@fumiao/original-api/asset-limits";
import type { Studio } from "../types";
import { loadRaster, png } from "./raster-edit";
import {
  useImageEditGeneration,
  type PreparedImage,
} from "./useImageEditGeneration";
import "./upscale.css";

const sizes = ["2K", "4K", "8K"];
const preference = ["4K", "2K", "8K"];
const modes = ["Paz超分模型", "智能超清", "基础超清"] as const;
type Mode = (typeof modes)[number];
const details: Record<Mode, string> = {
  Paz超分模型: "强化细节与纹理，画质更自然",
  智能超清: "恢复纹理与细节，保留原有构图",
  基础超清: "提升至标准分辨率，不消耗积分",
};
function basicSize(image: HTMLImageElement) {
  const scale = Math.min(
    2,
    Math.sqrt(referenceImagePixelLimit / (image.naturalWidth * image.naturalHeight)),
  );
  return {
    width: Math.max(1, Math.floor(image.naturalWidth * scale)),
    height: Math.max(1, Math.floor(image.naturalHeight * scale)),
  };
}
export function UpscaleEdit({
  media,
  title,
  studio,
  models,
  save,
}: {
  media: string;
  title: string;
  studio: Studio;
  models: [string, string][];
  save: (v: PreparedImage) => Promise<void>;
}) {
  const paz = models.find(([id, label]) => /paz|topaz/i.test(id + " " + label));
  const regular = models.filter(([id]) => id !== paz?.[0]);
  const [mode, setMode] = useState<Mode>(
    regular.length ? "智能超清" : paz ? "Paz超分模型" : "基础超清",
  );
  const [menu, setMenu] = useState<"mode" | "detail" | "size" | null>(null),
    [detail, setDetail] = useState(50);
  const [image, setImage] = useState<HTMLImageElement | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const lock = useRef(false),
    alive = useRef(true),
    controls = useRef<HTMLDivElement>(null);
  useEffect(() => {
    alive.current = true;
    void loadRaster(media)
      .then((img) => {
        if (alive.current) setImage(img);
      })
      .catch(() => {
        if (alive.current) setError("无法读取原图");
      });
    return () => {
      alive.current = false;
    };
  }, [media]);
  useEffect(() => {
    if (!menu) return;
    function dismiss(e: PointerEvent) {
      if (!controls.current?.contains(e.target as Element)) setMenu(null);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [menu]);
  const basic = mode === "基础超清";
  const basicDimensions = basic && image ? basicSize(image) : undefined;
  const generation = useImageEditGeneration(
    studio,
    mode === "Paz超分模型" && paz ? [paz] : regular,
    media,
    image?.naturalWidth || 1,
    image?.naturalHeight || 1,
    !!image && !basic,
    preference,
  );
  const available = generation.resolutions;
  const native = generation.native || !available.length;
  const size = native ? "原生" : String(generation.params.resolution);
  const options = Array.from(
    new Set([
      ...(native ? ["原生"] : []),
      ...sizes,
      ...available.map((v) => v.value),
    ]),
  );
  const enabled = (key: string) =>
    key === "原生"
      ? native
      : available.some((v) => v.value === key && !v.disabled);
  function chooseMode(value: Mode) {
    setMode(value);
    setMenu(null);
    setError("");
    if (value !== "基础超清")
      generation.setModel(
        value === "Paz超分模型" ? paz?.[0] || "" : regular[0]?.[0] || "",
      );
  }
  async function apply(draft = false) {
    if (
      !image ||
      lock.current ||
      (!basic && !draft && !generation.authorization)
    )
      return;
    lock.current = true;
    setBusy(true);
    setMenu(null);
    setError("");
    try {
      if (basicDimensions) {
        const { width, height } = basicDimensions;
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d")!;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(image, 0, 0, width, height);
        const file = new File([await png(canvas)], title + " · 超清.png", {
          type: "image/png",
        });
        if (alive.current) await save({ file, width, height });
      } else {
        const prompt =
          "以参考图为唯一原图进行" +
          mode +
          "处理。保持主体、身份、文字、色彩和画面构图，提升边缘清晰度，去除压缩噪点。细节生成程度 " +
          detail +
          "/100，" +
          (detail < 30
            ? "优先保留原始纹理，避免补绘。"
            : detail > 70
              ? "在保持主体一致的前提下重建细小纹理。"
              : "自然恢复可辨认的纹理，避免过度锐化。") +
          (native ? "按模型原生分辨率输出。" : "以 " + size + " 分辨率输出。");
        await save({
          prompt,
          model: generation.model,
          params: generation.params,
          width: image.naturalWidth,
          height: image.naturalHeight,
          authorization: draft ? undefined : generation.authorization,
        });
      }
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const unavailable = (choice: Mode) =>
    choice === "Paz超分模型" && !paz
      ? "当前工作区没有启用 Paz 超分模型"
      : choice === "智能超清" && !regular.length
        ? "当前工作区没有可用的参考图模型"
        : "";
  return (
    <section className="wb-upscale-editor">
      <img
        className="wb-upscale-source"
        src={"/media/" + encodeURIComponent(media)}
        alt="超清参考图"
      />
      <div
        ref={controls}
        className="wb-upscale-bar"
        role="toolbar"
        aria-label="智能超清设置"
        onKeyDown={(e) => {
          if (e.key === "Escape" && menu) {
            e.preventDefault();
            e.stopPropagation();
            setMenu(null);
          }
        }}
      >
        <div className="wb-upscale-entry">
          <button
            aria-label="超清模式"
            aria-expanded={menu === "mode"}
            onClick={() => setMenu(menu === "mode" ? null : "mode")}
          >
            <ScanLine size={16} />
            {mode}
            <ChevronDown size={12} />
          </button>
          {menu === "mode" && (
            <div
              className="wb-upscale-pop modes"
              role="group"
              aria-label="选择超清模式"
            >
              <strong>超清</strong>
              {modes.map((m) => (
                <button
                  key={m}
                  aria-pressed={mode === m}
                  disabled={!!unavailable(m)}
                  title={unavailable(m) || undefined}
                  onClick={() => chooseMode(m)}
                >
                  <ScanLine size={14} />
                  <span>
                    {m}
                    <small>{unavailable(m) || details[m]}</small>
                  </span>
                  {m === mode && <Check size={14} />}
                </button>
              ))}
              {mode === "智能超清" && regular.length > 1 && (
                <select
                  aria-label="超清模型"
                  value={generation.model}
                  onChange={(e) => generation.setModel(e.target.value)}
                >
                  {regular.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>
        {basic ? (
          <span className="wb-upscale-note">
            {basicDimensions ? `${basicDimensions.width} × ${basicDimensions.height}` : "提升至标准分辨率"}
          </span>
        ) : (
          <>
            <div className="wb-upscale-entry">
              <button
                aria-expanded={menu === "detail"}
                onClick={() => setMenu(menu === "detail" ? null : "detail")}
              >
                <SlidersHorizontal size={14} />
                细节生成程度
                <ChevronDown size={12} />
              </button>
              {menu === "detail" && (
                <div className="wb-upscale-pop detail">
                  <label htmlFor="wb-upscale-detail">细节生成程度</label>
                  <div>
                    <input
                      id="wb-upscale-detail"
                      type="range"
                      min={0}
                      max={100}
                      value={detail}
                      onChange={(e) => setDetail(e.target.valueAsNumber)}
                    />
                    <output>{detail}</output>
                  </div>
                </div>
              )}
            </div>
            <div className="wb-upscale-entry">
              <button
                aria-label={"超清分辨率 " + size}
                aria-expanded={menu === "size"}
                onClick={() => setMenu(menu === "size" ? null : "size")}
              >
                {size}
                <ChevronDown size={12} />
              </button>
              {menu === "size" && (
                <div
                  className="wb-upscale-pop sizes"
                  role="group"
                  aria-label="超清分辨率"
                >
                  {options.map((v) => (
                    <button
                      key={v}
                      aria-pressed={v === size}
                      disabled={!enabled(v)}
                      title={!enabled(v) ? "当前模型不支持该分辨率" : undefined}
                      onClick={() => {
                        generation.setSize(v === "原生" ? "" : v);
                        setMenu(null);
                      }}
                    >
                      {v}
                      {v === size && <Check size={14} />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
        <span className="wb-upscale-price" aria-live="polite">
          {basic ? "✦ 0" : generation.cost}
        </span>
        {!basic && !generation.authorization && (
          <button disabled={busy || !image} onClick={() => void apply(true)}>
            仅创建节点
          </button>
        )}
        <button
          className="primary"
          disabled={busy || !image || (!basic && !generation.authorization)}
          onClick={() => void apply()}
        >
          {busy ? "处理中…" : basic ? "确认" : "生成"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
