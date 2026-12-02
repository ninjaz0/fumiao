import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ModelForm } from "@fumiao/plugin-sdk/model-form.js";
import { renderClip, workspaceURL } from "../api";
import { VideoEditMarks } from "./VideoEditMarks";
import { videoEditPrompt, videoEditPromptLimit, type VideoEditMark } from "./video-mark-geometry";
import {
  audioTools,
  clipPublishedVideoSize,
  clipToolbarTools,
  effectiveClipAudioOnly,
  effectiveClipReverse,
  extraTrimTools,
  videoTools,
  type ClipTool as Tool,
} from "./clip-tools";
export {
  audioTools,
  clipPublishedVideoSize,
  clipToolbarTools,
  effectiveClipAudioOnly,
  effectiveClipReverse,
  videoTools,
};

export type ClipEdit = {
  nodeId: string;
  media: string;
  title: string;
  kind: "video" | "audio";
  tool: Tool | "片段重拍" | "视频编辑" | "字幕擦除" | "视频抠像";
};
const rotations = [0, 90, 180, 270] as const;
const scales = [2, 3] as const;
const frameRates = [30, 48, 60] as const;

export function ClipEditor({
  clip,
  referenceForm,
  publish,
}: {
  clip: ClipEdit;
  referenceForm?: ModelForm;
  publish: (
    file: File,
    size: { width: number; height: number },
    reshoot?: { prompt: string; start: number; end: number; signal: AbortSignal },
  ) => Promise<void>;
}) {
  const sharpeningId = useId();
  const [instruction, setInstruction] = useState(clip.tool==="字幕擦除"?"移除原视频上叠加的字幕并补全背景，保持动作与镜头。":clip.tool==="视频抠像"?"从视频中分离前景主体，将背景改为均匀的纯绿幕，保留人物的运动和边缘。":"");
  const reshooting = ["片段重拍","视频编辑","字幕擦除","视频抠像"].includes(clip.tool);
  const [tool, setTool] = useState(clip.tool),
    [duration, setDuration] = useState(0);
  const [from, setFrom] = useState(0),
    [to, setTo] = useState(0),
    [speed, setSpeed] = useState(1);
  const [rotation, setRotation] = useState<(typeof rotations)[number]>(0),
    [reverse, setReverse] = useState(clip.tool === "倒放");
  const [crop, setCrop] = useState({ x: 0, y: 0, width: 1, height: 1 });
  const [audioOnly, setAudioOnly] = useState(["音频分离","提取人声","提取背景音"].includes(clip.tool));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const marking = clip.kind === "video" && clip.tool === "视频编辑";
  const [marks, setMarks] = useState<VideoEditMark[]>([]);
  const [draftMark, setDraftMark] = useState<VideoEditMark | null>(null);
  const minReferenceSeconds = reshooting ? referenceForm?.references.minSeconds : undefined;
  const maxReferenceSeconds = reshooting ? referenceForm?.references.maxSeconds : undefined;
  // Canvas generation uses the native H3 video-reference protocol for this form.
  const frameRate = reshooting && referenceForm?.referenceModes ? 24 : undefined;
  const span = Math.round((to - from) * 1e6) / 1e6;
  const rangeError = duration > 0 && (span < (minReferenceSeconds ?? 0) || span > (maxReferenceSeconds ?? Infinity))
    ? `参考片段需为 ${minReferenceSeconds ?? 0.08}–${maxReferenceSeconds ?? 300} 秒` : "";
  const prompt = marking ? videoEditPrompt(instruction, marks, from) : instruction.trim();
  const outside = marks.find(mark => mark.time < from || mark.time >= to);
  const markError = marking && (outside ? `标记 ${outside.number} 超出截取范围，请调整标记时间或截取范围。`
    : prompt.length > videoEditPromptLimit ? `编辑要求和标记合计超过 ${videoEditPromptLimit} 字，请缩短后再创建。` : "");
  const media = useRef<HTMLMediaElement | null>(null);
  const [light, setLight] = useState({
    brightness: 0,
    contrast: 1,
    saturation: 1,
  });
  const [sharpness, setSharpness] = useState(clip.tool === "清晰度" ? 0.8 : 0);
  const [scale, setScale] = useState<(typeof scales)[number]>(2);
  const [fps, setFps] = useState<(typeof frameRates)[number]>(48);
  const controller = useRef<AbortController | null>(null);
  const loadedDone = useRef(false);
  useEffect(() => () => controller.current?.abort(), []);
  const video = clip.kind === "video";
  const activeAudio = effectiveClipAudioOnly(video, tool, audioOnly);
  const activeReverse = effectiveClipReverse(tool, reverse);
  function loaded(el: HTMLMediaElement) {
    if (loadedDone.current) return;
    if (!Number.isFinite(el.duration) || el.duration <= 0) {
      setError("无法读取素材时长");
      return;
    }
    loadedDone.current = true;
    setDuration(el.duration);
    setTo(Math.min(el.duration, maxReferenceSeconds ?? el.duration));
  }
  function select(next: Tool) {
    setTool(next);
    if (next === "清晰度" && !sharpness) setSharpness(0.8);
    if (next === "音频分离" || next === "提取人声" || next === "提取背景音") {
      setAudioOnly(true);
    } else if (video) {
      setAudioOnly(false);
    }
    if (next === "倒放") {
      setReverse(true);
    } else {
      setReverse(false);
    }
  }
  async function save() {
    if (controller.current || !media.current || rangeError || markError || draftMark || (reshooting && !prompt)) return;
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    setError("");
    const audio = activeAudio;
    try {
      const blob = await renderClip(
        clip.media,
        marking || frameRate
          ? { output: "video", start: from, end: to, preserveResolution: true, frameRate }
          : {
              output: audio ? "audio" : "video",
              start: from,
              end: to,
              speed,
              lighting: video ? light : undefined,
              upscale: tool === "超清" ? scale : undefined,
              interpolate: tool === "补帧" ? fps : undefined,
              audioStem: tool === "提取人声" ? "voice" : tool === "提取背景音" ? "background" : undefined,
              sharpness: video ? sharpness : undefined,
              rotation,
              reverse: activeReverse,
              crop: video ? crop : undefined,
            },
        current.signal,
        "剪辑未完成，请重试",
      );
      const file = new File(
        [blob],
        clip.title + (audio ? ".wav" : ".mp4"),
        { type: audio ? "audio/wav" : "video/mp4" },
      );
      current.signal.throwIfAborted();
      let width = 320,
        height = 160;
      if (!audio && media.current instanceof HTMLVideoElement) {
        width = media.current.videoWidth * crop.width;
        height = media.current.videoHeight * crop.height;
        if (rotation % 180) [width, height] = [height, width];
        ({ width, height } = clipPublishedVideoSize(width, height, tool, scale));
      }
      await publish(
        file,
        { width, height },
        reshooting
          ? { prompt, start: from, end: to, signal: current.signal }
          : undefined,
      );
    } catch (e) {
      if (!current.signal.aborted) setError((e as Error).message);
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }
  const mediaSrc = workspaceURL("/media/" + encodeURIComponent(clip.media));
  const reference = useCallback((el: HTMLMediaElement | null) => {
    media.current = el;
  }, []);
  useEffect(() => {
    loadedDone.current = false;
    if (marking) return;
    const el = media.current;
    if (!el) return;
    const sync = () => {
      if (
        !loadedDone.current &&
        el.readyState >= HTMLMediaElement.HAVE_METADATA &&
        Number.isFinite(el.duration) &&
        el.duration > 0
      ) {
        loaded(el);
      }
    };
    for (const ev of ["loadedmetadata", "loadeddata", "durationchange"]) {
      el.addEventListener(ev, sync);
    }
    sync();
    return () => {
      for (const ev of ["loadedmetadata", "loadeddata", "durationchange"]) {
        el.removeEventListener(ev, sync);
      }
      el.pause();
      if (!el.isConnected) {
        el.removeAttribute("src");
        el.load();
      }
    };
  }, [mediaSrc, marking]);
  const view = {
    ref: reference,
    src: mediaSrc,
    controls: true,
    preload: "auto",
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLMediaElement>) =>
      loaded(e.currentTarget),
    onError: () => setError("读取音视频失败"),
    onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => {
      const el = e.currentTarget;
      if (to > from && el.currentTime > to + 0.04) {
        el.pause();
        el.currentTime = from;
      }
    },
  };
  const toolbarTools = clipToolbarTools(video, clip.tool);
  return (
    <div className="wb-clip-edit">
      <svg
        width="0"
        height="0"
        aria-hidden="true"
        style={{ position: "absolute" }}
      >
        <defs>
          <filter id={sharpeningId}>
            <feGaussianBlur in="SourceGraphic" stdDeviation="1" result="blur" />
            <feComposite
              in="SourceGraphic"
              in2="blur"
              operator="arithmetic"
              k2={1 + sharpness}
              k3={-sharpness}
            />
          </filter>
        </defs>
      </svg>
      {!reshooting && <div className="wb-raster-bar" role="toolbar" aria-label="剪辑工具">
        {toolbarTools.map((name) => (
            <button
              key={name}
              disabled={busy}
              aria-pressed={tool === name}
              onClick={() => select(name)}
            >
              {name}
            </button>
          ))}
      </div>}
      {marking ? <VideoEditMarks source={clip.media} media={media} duration={duration} start={from} end={to} busy={busy}
        marks={marks} setMarks={setMarks} draft={draftMark} setDraft={setDraftMark} loaded={loaded} onError={setError}/> : <div className="wb-clip-preview">
        {video ? (
          <div style={{ transform: "rotate(" + rotation + "deg)" }}>
            <video
              {...view}
              style={{
                filter: `${sharpness ? "url(#" + sharpeningId + ") " : ""}brightness(${1 + light.brightness}) contrast(${light.contrast}) saturate(${light.saturation})`,
              }}
              playsInline
              aria-label="剪辑预览"
            />
            {(crop.width < 1 || crop.height < 1) && (
              <i
                style={{
                  left: crop.x * 100 + "%",
                  top: crop.y * 100 + "%",
                  width: crop.width * 100 + "%",
                  height: crop.height * 100 + "%",
                }}
              />
            )}
          </div>
        ) : (
          <audio {...view} aria-label="剪辑预览" />
        )}
      </div>}
      <fieldset className={marking ? "wb-video-edit-settings" : undefined} disabled={busy}>
        {(reshooting || tool === "截取" || extraTrimTools.has(tool)) && (
          <>
            <label>
              开始（秒）
              <input
                type="number"
                min="0"
                max={to}
                step=".01"
                value={from}
                disabled={!duration || !!draftMark}
                onChange={(e) => {
                  const v = Math.max(0, Math.min(to - 0.08, +e.target.value));
                  setFrom(v);
                  if (media.current) media.current.currentTime = v;
                }}
              />
            </label>
            <label>
              结束（秒）
              <input
                type="number"
                min={from + 0.08}
                max={duration}
                step=".01"
                value={to}
                disabled={!duration || !!draftMark}
                onChange={(e) => {
                  const v = Math.min(
                    duration,
                    Math.max(from + 0.08, +e.target.value),
                  );
                  setTo(v);
                  if (media.current) media.current.currentTime = v;
                }}
              />
            </label>
          </>
        )}
        {reshooting && (
          <label className={marking ? "wb-video-edit-instruction" : undefined}>
            {clip.tool==="片段重拍"?"重拍要求":"编辑要求"}
            <textarea
              rows={3}
              value={instruction}
              maxLength={videoEditPromptLimit}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder={marking ? "例如：保留运镜，把标记 1 内的花盆改成青瓷" : "描述这一段需要改变的内容"}
            />
          </label>
        )}
        {tool === "裁剪" && (
          <>
            {(["x", "y", "width", "height"] as const).map((key, i) => (
              <label key={key}>
                {["左边距", "上边距", "宽度", "高度"][i]}
                <input
                  type="range"
                  min={i < 2 ? 0 : 0.05}
                  max={
                    key === "x"
                      ? 1 - crop.width
                      : key === "y"
                        ? 1 - crop.height
                        : key === "width"
                          ? 1 - crop.x
                          : 1 - crop.y
                  }
                  step=".01"
                  value={crop[key]}
                  onChange={(e) => setCrop({ ...crop, [key]: +e.target.value })}
                />
                {Math.round(crop[key] * 100)}%
              </label>
            ))}
          </>
        )}
        {tool === "光效" &&
          (
            [
              ["brightness", "亮度", -0.5, 0.5],
              ["contrast", "对比度", 0.5, 2],
              ["saturation", "饱和度", 0, 2],
            ] as const
          ).map(([key, label, min, max]) => (
            <label key={key}>
              {label}
              <input
                type="range"
                min={min}
                max={max}
                step=".05"
                value={light[key]}
                onChange={(e) => setLight({ ...light, [key]: +e.target.value })}
              />
              <output>{light[key].toFixed(2)}</output>
            </label>
          ))}
        {tool === "超清" && (
          <label>
            放大倍率
            <select value={scale} onChange={e => setScale(scales[e.currentTarget.selectedIndex])}>
              {scales.map(n => <option key={n} value={n}>{n}x</option>)}
            </select>
          </label>
        )}
        {tool === "补帧" && (
          <label>
            目标帧率
            <select value={fps} onChange={e => setFps(frameRates[e.currentTarget.selectedIndex])}>
              {frameRates.map(n => <option key={n} value={n}>{n} FPS</option>)}
            </select>
          </label>
        )}
        {(tool==="提取人声" || tool==="提取背景音") && <p>从所选时段分离人声和环境音，支持单声道和立体声。</p>}
        {tool === "清晰度" && (
          <label>
            锐化强度
            <input
              type="range"
              min="0"
              max="1.5"
              step=".05"
              value={sharpness}
              onChange={(e) => setSharpness(+e.target.value)}
            />
            <output>{sharpness.toFixed(2)}</output>
          </label>
        )}
        {tool === "旋转" && (
          <label>
            角度
            <select
              value={rotation}
              onChange={(e) => setRotation(rotations[e.currentTarget.selectedIndex])}
            >
              {rotations.map((r) => (
                <option key={r} value={r}>
                  {r}°
                </option>
              ))}
            </select>
          </label>
        )}
        {tool === "倒放" && (
          <label>
            <input
              type="checkbox"
              checked={reverse}
              onChange={(e) => setReverse(e.target.checked)}
            />
            倒放画面与声音
          </label>
        )}
        {tool === "倍速" && (
          <label>
            播放速度
            <select
              value={speed}
              onChange={(e) => {
                setSpeed(+e.target.value);
                if (media.current) media.current.playbackRate = +e.target.value;
              }}
            >
              {[0.25, 0.5, 1, 1.5, 2, 4].map((s) => (
                <option key={s} value={s}>
                  {s}×
                </option>
              ))}
            </select>
          </label>
        )}
        {tool === "音频分离" && (
          <label>
            <input
              type="checkbox"
              checked={audioOnly}
              onChange={(e) => setAudioOnly(e.target.checked)}
            />
            将音轨保存为独立音频节点
          </label>
        )}
      </fieldset>
      <div className="wb-raster-bar">
        <span>
          {activeAudio ? "音频" : "视频"} ·{" "}
          {Math.max(0, (to - from) / speed).toFixed(2)} 秒
        </span>
        <button
          type="button"
          className="primary"
          disabled={
            busy ||
            !duration ||
            to <= from ||
            !!rangeError || !!markError || !!draftMark || (reshooting && !prompt)
          }
          onClick={() => void save()}
        >
          {busy ? "正在处理…" : reshooting ? (clip.tool==="片段重拍"?"创建重拍节点":"创建视频编辑节点") : "保存到画布"}
        </button>
      </div>
      {(markError || rangeError) && <p role="status">{markError || rangeError}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
