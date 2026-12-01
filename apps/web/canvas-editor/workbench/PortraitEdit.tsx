import { useRef, useState } from "react";
import { Check } from "lucide-react";
import type { Studio } from "../types";
import {
  useImageEditGeneration,
  type PreparedImage,
} from "./useImageEditGeneration";
import "./portrait.css";

export type PortraitTool = "人像质感" | "表情调节";
const textures = [
  ["自然写实", "重塑真实肤质，保留原生细节"],
  ["纪实肌理", "呈现真实肌理，强化纪实质感"],
  ["时尚锐净", "净化临时瑕疵，强化利落光影"],
  ["清透细腻", "提升健康气色，塑造嫩滑奶油肌"],
  ["电影柔润", "柔化高光层次，突出清晰五官"],
  ["柔焦颗粒", "柔化清晰边缘，增添年代质感"],
] as const;
const emotions = [
  ["喜", "嘴角上扬，提起面颊，双眼带笑"],
  ["吃惊", "抬起眉毛、睁大眼睛，嘴唇自然张开"],
  ["困惑", "一侧眉头略高，双眉轻拢，目光带疑问"],
  ["怒", "眉头收紧下压，目光坚定，嘴唇绷紧"],
  ["悲伤", "眉头内侧微抬，眼睑沉下，嘴角下垂"],
] as const;
const intensitySteps = [1, 2, 3, 4, 5];
const levels = ["极轻微", "轻微", "适中", "明显", "强烈"];
const preferredSizes = ["2K", "1K", "4K"];

export function PortraitEdit({
  tool,
  media,
  studio,
  models,
  save,
}: {
  tool: PortraitTool;
  media: string;
  studio: Studio;
  models: [string, string][];
  save: (prepared: PreparedImage) => Promise<void>;
}) {
  const texture = tool === "人像质感";
  const [preset, setPreset] = useState(0);
  const [enhanced, setEnhanced] = useState(false);
  const [strength, setStrength] = useState(1);
  const [image, setImage] = useState<{ width: number; height: number }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const generation = useImageEditGeneration(
    studio,
    models,
    media,
    image?.width || 1,
    image?.height || 1,
    !!image,
    preferredSizes,
  );
  const presetName = (texture ? textures : emotions)[preset][0];
  const intensity = texture ? (enhanced ? "增强" : "标准") : strength + "/5";
  function selectEmotion(index: number, value: number) {
    setPreset(index);
    setStrength(value);
  }
  async function submit(draft = false) {
    if (!image || submitting.current || (!draft && !generation.authorization))
      return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const prompt = texture
        ? "根据参考图调整人像质感。预设「" +
          presetName +
          "」，强度「" +
          intensity +
          "」。" +
          textures[preset][1] +
          "。保留人物身份、肤色、五官比例、表情、服饰和画面内容。"
        : "只调整参考图中人物的面部表情为「" +
          presetName +
          "」，强度 " +
          strength +
          "/5（" +
          levels[strength - 1] +
          "）。" +
          emotions[preset][1] +
          "。保持身份、脸型、头部朝向、衣着、背景、光照与构图一致。";
      await save({
        ...image,
        prompt,
        model: generation.model,
        params: generation.params,
        authorization: draft ? undefined : generation.authorization,
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <div
      className={
        "wb-portrait-editor " + (texture ? "is-texture" : "is-expression")
      }
    >
      <img
        className="wb-portrait-source"
        src={"/media/" + encodeURIComponent(media)}
        alt="编辑参考图"
        onLoad={(e) =>
          setImage({
            width: e.currentTarget.naturalWidth,
            height: e.currentTarget.naturalHeight,
          })
        }
        onError={() => {
          setImage(undefined);
          setError("无法读取参考图");
        }}
      />
      <section className="wb-portrait-panel">
        <header>
          <h3>{tool}</h3>
          {texture && <p>调整皮肤与成片质感，保持角色身份和画面内容不变</p>}
        </header>
        <div className="wb-portrait-body">
          <div className="wb-portrait-figure">
            <div
              role="img"
              className="wb-portrait-example"
              aria-label={presetName + " · " + intensity + " 效果示例"}
              style={{
                backgroundImage: texture
                  ? "url(/canvas-portrait/texture-presets-v1.webp)"
                  : "url(/canvas-portrait/expressions-v1.webp)",
                backgroundPosition: texture
                  ? preset * 20 + "% " + (enhanced ? 100 : 0) + "%"
                  : (strength - 1) * 25 + "% " + preset * 25 + "%",
              }}
            />
            {texture && (
              <div
                className="wb-portrait-strength"
                role="group"
                aria-label="强度"
              >
                {["标准", "增强"].map((label, index) => (
                  <button
                    key={label}
                    aria-pressed={enhanced === !!index}
                    onClick={() => setEnhanced(!!index)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
          {texture ? (
            <div className="wb-portrait-presets" role="group" aria-label="预设">
              {textures.map(([name, desc], index) => (
                <button
                  key={name}
                  aria-pressed={index === preset}
                  onClick={() => setPreset(index)}
                >
                  <span>
                    {name}
                    <small>{desc}</small>
                  </span>
                  {index === preset && <Check size={16} />}
                </button>
              ))}
            </div>
          ) : (
            <div className="wb-emotions" role="group" aria-label="预设">
              {emotions.map(([name], row) => (
                <div
                  className="wb-emotion-row"
                  key={name}
                  data-active={row === preset || undefined}
                >
                  <button
                    className="wb-emotion-label"
                    aria-pressed={row === preset}
                    onClick={() => setPreset(row)}
                  >
                    {name}
                  </button>
                  {intensitySteps.map((value) => (
                    <button
                      className="wb-emotion-dot"
                      key={value}
                      aria-label={name + " 强度 " + value}
                      aria-pressed={row === preset && value === strength}
                      onClick={() => selectEmotion(row, value)}
                      onKeyDown={(e) => {
                        const rows: Record<string, number> = {
                          ArrowDown: 1,
                          ArrowUp: -1,
                        };
                        const columns: Record<string, number> = {
                          ArrowRight: 1,
                          ArrowLeft: -1,
                        };
                        if (!(e.key in rows || e.key in columns)) return;
                        e.preventDefault();
                        const r = Math.max(
                          0,
                          Math.min(4, row + (rows[e.key] ?? 0)),
                        );
                        const v = Math.max(
                          1,
                          Math.min(5, value + (columns[e.key] ?? 0)),
                        );
                        selectEmotion(r, v);
                        e.currentTarget
                          .closest(".wb-emotions")
                          ?.querySelectorAll<HTMLButtonElement>(
                            ".wb-emotion-dot",
                          )
                          [r * 5 + v - 1]?.focus();
                      }}
                    />
                  ))}
                </div>
              ))}
              <div className="wb-emotion-scale" aria-hidden="true">
                <span>轻微</span>
                <span>强烈</span>
              </div>
            </div>
          )}
        </div>
        <footer>
          {error && <span role="alert">{error}</span>}
          {models.length > 1 && (
            <select
              aria-label="人像编辑模型"
              disabled={busy}
              value={generation.model}
              onChange={(e) => generation.setModel(e.target.value)}
            >
              {models.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          )}
          {generation.resolutions.length ? (
            <select
              aria-label="清晰度"
              value={String(generation.params.resolution ?? "")}
              onChange={(e) => generation.setSize(e.target.value)}
            >
              {generation.resolutions.map((r) => (
                <option key={r.value} value={r.value} disabled={r.disabled}>
                  {r.label}
                </option>
              ))}
            </select>
          ) : (
            generation.native && <span aria-label="清晰度：原生">原生</span>
          )}
          <span className="wb-portrait-price" aria-live="polite">
            {generation.cost}
          </span>
          {!generation.authorization && (
            <button disabled={!image || busy} onClick={() => void submit(true)}>
              仅创建节点
            </button>
          )}
          <button
            className="primary"
            disabled={!image || busy || !generation.authorization}
            onClick={() => void submit()}
          >
            {busy ? "处理中…" : "生成"}
          </button>
        </footer>
      </section>
    </div>
  );
}
