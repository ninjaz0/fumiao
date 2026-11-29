import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  ArrowDown,
  ArrowDownLeft,
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  Dot,
  RotateCcw,
} from "lucide-react";
import type { Studio } from "../types";
import { CameraOrbitPreview, type CameraView } from "./CameraOrbitPreview";
import { loadRaster } from "./raster-edit";
import {
  useImageEditGeneration,
  type PreparedImage,
} from "./useImageEditGeneration";

const directions = [
  ["左上", 315, 30, ArrowDownRight],
  ["上方", 0, 60, ArrowDown],
  ["右上", 45, 30, ArrowDownLeft],
  ["左侧", 270, 0, ArrowRight],
  ["正面", 0, 0, Dot],
  ["右侧", 90, 0, ArrowLeft],
  ["左下", 315, -30, ArrowUpRight],
  ["下方", 0, -30, ArrowUp],
  ["右下", 45, -30, ArrowUpLeft],
] as const;
const initial: CameraView = { yaw: 315, pitch: 30, distance: 0 };
const neutral: CameraView = { yaw: 0, pitch: 0, distance: 0 };
function AngleSlider({
  label,
  value,
  ticks,
  names,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  ticks: number[];
  names?: string[];
  step?: number;
  onChange: (n: number) => void;
}) {
  const min = ticks[0],
    max = ticks[ticks.length - 1];
  return (
    <div className="wb-angle-slider">
      <label>
        <span>{label}</span>
        <input
          aria-label={label}
          aria-valuetext={
            names ? (names[ticks.indexOf(value)] ?? String(value)) : value + "°"
          }
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          style={
            {
              "--filled": ((value - min) / (max - min)) * 100 + "%",
            } as CSSProperties
          }
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </label>
      <div role="group" aria-label={label + "刻度"}>
        {ticks.map((n, i) => (
          <button
            key={n}
            aria-pressed={value === n}
            onClick={() => onChange(n)}
          >
            {names?.[i] ?? n}
          </button>
        ))}
      </div>
    </div>
  );
}
function cameraPrompt({ yaw, pitch, distance }: CameraView) {
  const azimuth = yaw % 360;
  const heading =
    azimuth === 0
      ? "正面"
      : azimuth === 180
        ? "正后方"
        : azimuth < 180
          ? `主体右侧 ${azimuth} 度`
          : `主体左侧 ${360 - azimuth} 度`;
  const elevation =
    pitch === 0
      ? "平视"
      : pitch > 0
        ? `从上方俯拍 ${pitch} 度`
        : `从下方仰拍 ${-pitch} 度`;
  const shot =
    distance === 0
      ? "保持标准景别"
      : distance < 0
        ? "拉近镜头，使用近景"
        : "拉远镜头，使用远景";
  return `以参考图为原始正面机位，从${heading}重新拍摄同一场景，${elevation}，${shot}。根据新机位还原空间透视和被遮挡的细节，保持主体身份、姿态、材质、环境和光照一致。`;
}
export function MultiAngleEdit({
  media,
  studio,
  models,
  save,
}: {
  media: string;
  studio: Studio;
  models: [string, string][];
  save: (result: PreparedImage) => Promise<void>;
}) {
  const [view, setView] = useState(initial),
    [image, setImage] = useState<HTMLImageElement | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    let live = true;
    void loadRaster(media)
      .then((img) => {
        if (live) setImage(img);
      })
      .catch(() => {
        if (live) setError("无法读取参考图");
      });
    return () => {
      live = false;
    };
  }, [media]);
  const width = image?.naturalWidth || 1,
    height = image?.naturalHeight || 1;
  const generation = useImageEditGeneration(
    studio,
    models,
    media,
    width,
    height,
    Boolean(image),
  );
  const changed =
    view.yaw % 360 !== 0 || view.pitch !== 0 || view.distance !== 0;
  async function submit(draft: boolean) {
    if (
      lock.current ||
      !image ||
      !changed ||
      (!draft && !generation.authorization)
    )
      return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await save({
        width,
        height,
        model: generation.model || undefined,
        params: generation.params,
        prompt: cameraPrompt(view),
        authorization: draft ? undefined : generation.authorization,
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="wb-angle-editor">
      <header>
        <h2>多角度编辑</h2>
        <button onClick={() => setView(neutral)}>
          重置参数 <RotateCcw size={13} />
        </button>
      </header>
      <div className="wb-angle-body">
        <CameraOrbitPreview image={image} value={view} change={setView} />
        <div className="wb-angle-controls">
          <div role="group" aria-label="摄像机方位">
            <h3>摄像机方位</h3>
            <div className="wb-angle-directions">
              {directions.map(([name, yaw, pitch, Icon]) => (
                <button
                  key={name}
                  aria-pressed={view.yaw % 360 === yaw && view.pitch === pitch}
                  onClick={() => setView({ ...view, yaw, pitch })}
                >
                  <Icon size={14} />
                  {name}
                </button>
              ))}
            </div>
          </div>
          <AngleSlider
            label="水平"
            value={view.yaw}
            ticks={[0, 45, 90, 135, 180, 225, 270, 315, 360]}
            onChange={(yaw) => setView({ ...view, yaw })}
          />
          <AngleSlider
            label="垂直"
            value={view.pitch}
            ticks={[-30, 0, 30, 60]}
            onChange={(pitch) => setView({ ...view, pitch })}
          />
          <AngleSlider
            label="景别缩放"
            value={view.distance}
            ticks={[-1, 0, 1]}
            names={["近", "标准", "远"]}
            onChange={(distance) => setView({ ...view, distance })}
          />
          <footer>
            {error && <span role="alert">{error}</span>}
            {models.length > 1 && (
              <select
                aria-label="多角度模型"
                value={generation.model}
                disabled={busy}
                onChange={(e) => generation.setModel(e.target.value)}
              >
                {models.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            )}
            {generation.model && (
              <span className="wb-angle-price" aria-live="polite">
                {generation.cost}
              </span>
            )}
            {generation.model && !generation.authorization && (
              <button
                disabled={!image || busy || !changed}
                onClick={() => void submit(true)}
              >
                仅创建节点
              </button>
            )}
            <button
              className="primary"
              disabled={
                !image ||
                busy ||
                !changed ||
                (!!generation.model && !generation.authorization)
              }
              title={!changed ? "生成前请更改摄像机角度" : undefined}
              onClick={() => void submit(!generation.model)}
            >
              {generation.model ? "生成" : "创建生成节点"}
            </button>
          </footer>
        </div>
      </div>
    </section>
  );
}
