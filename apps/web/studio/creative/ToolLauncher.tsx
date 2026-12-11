import { toolPresets, makeSubjectSheet } from "./reference-presets";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, FolderOpen, LoaderCircle, Upload, X } from "lucide-react";
import {
  avatarVoices,
  creativeTools,
  type CreativeToolId,
  type ToolDefinition,
  type ToolFilm,
  type ToolMedia,
} from "@fumiao/web-compat/creative-tools";
import { api } from "../api";
import type { AssetUploadReceipt, StudioState } from "../state";
import { MediaImage } from "../AssetMedia";
import {
  creativeDocument,
  sourceLibrary,
  closestRatio,
  toolUsesFilm,
  type Source,
} from "./tool-draft";

const progress = {
  upload: "正在上传素材…",
  prepare: "正在准备工具…",
  frames: "正在提取参考帧…",
  references: "正在整理视觉参考与视频采样…",
  subject: "正在排列主体参考图…",
  create: "正在创建画布…",
} as const;

function SourceSlot({
  slot,
  values,
  library,
  disabled,
  set,
  upload,
}: {
  slot: ToolDefinition["slots"][number];
  values: Source[];
  library: Source[];
  disabled: boolean;
  set(v: Source[]): void;
  upload(files: File[]): Promise<void>;
}) {
  const file = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  const options = library.filter(
    (a) => slot.kinds.includes(a.kind) && !values.some((v) => v.id === a.id),
  );
  const limit = slot.max || 1;
  return (
    <fieldset
      className="creative-slot"
      disabled={disabled}
      onKeyDown={(event) => {
        if (!picking || event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        setPicking(false);
        picker.current?.focus();
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (!disabled) void upload(Array.from(e.dataTransfer.files));
      }}
    >
      <legend>
        {slot.label}
        {slot.optional ? "（可选）" : ""}
      </legend>
      {!!values.length && (
        <div className="creative-sources">
          {values.map((a) => (
            <div key={a.id}>
              {a.kind !== "audio" && (
                <MediaImage
                  id={a.id}
                  variant={a.kind === "video" ? "poster" : "thumb"}
                  alt=""
                />
              )}
              <span>{a.title}</span>
              <button
                type="button"
                aria-label={"移除 " + a.title}
                onClick={() => set(values.filter((v) => v.id !== a.id))}
              >
                <X size={15} />
              </button>
            </div>
          ))}
        </div>
      )}
      {values.length < limit && (
        <div className="creative-pick">
          <button type="button" onClick={() => file.current?.click()}>
            <Upload size={16} />
            从本地上传
          </button>
          {options.length > 0 && (
            <button
              type="button"
              ref={picker}
              aria-expanded={picking}
              onClick={() => setPicking(!picking)}
            >
              <FolderOpen size={16} />
              从资产库选择
            </button>
          )}
          <input
            hidden
            ref={file}
            type="file"
            multiple={limit > 1}
            accept={slot.kinds.map((k) => k + "/*").join(",")}
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              e.target.value = "";
              if (files.length) setPicking(false);
              void upload(files);
            }}
          />
        </div>
      )}
      {picking && options.length > 0 && values.length < limit && (
        <div className="creative-library" aria-label={slot.label + "资产库"}>
          {options.map((a) => (
            <button
              type="button"
              key={a.id}
              data-source-id={a.id}
              title={a.title}
              onClick={() => {
                set([...values, a]);
                setPicking(false);
              }}
            >
              {a.kind !== "audio" && (
                <MediaImage
                  id={a.id}
                  variant={a.kind === "video" ? "poster" : "thumb"}
                  alt=""
                  loading="lazy"
                />
              )}
              <span>{a.title}</span>
            </button>
          ))}
        </div>
      )}
    </fieldset>
  );
}

export default function ToolLauncher({
  id,
  state,
  onUploaded,
  back,
  openCanvas,
}: {
  id: CreativeToolId;
  state: StudioState;
  onUploaded(asset: AssetUploadReceipt): void;
  back(): void;
  openCanvas(path: string): void;
}) {
  const tool: ToolDefinition = creativeTools[id];
  const [presetName, setPresetName] = useState("");
  const presets = toolPresets[id];
  const preset = presets?.find((p) => p.name === presetName);
  const library = useMemo(
    () => sourceLibrary(state),
    [state.assets, state.jobs],
  );
  const [slots, setSlots] = useState<Source[][]>(() => {
    const key =
      typeof location !== "undefined" &&
      new URLSearchParams(location.search).get("source");
    const source = library.find((a) => a.id === key);
    return tool.slots.map((s, i) =>
      i === 0 && source && s.kinds.includes(source.kind) ? [source] : [],
    );
  });
  const [voiceMode, setVoiceMode] = useState<"audio" | "text">("audio");
  const [speechText, setSpeechText] = useState("");
  const [voice, setVoice] = useState<string>(avatarVoices[0]);
  const scripted = id === "avatar" && voiceMode === "text";
  const [prompt, setPrompt] = useState(""),
    [choice, setChoice] = useState(tool.choice?.options[0] || "");
  const [output, setOutput] = useState("image"),
    [ratio, setRatio] = useState(""),
    [duration, setDuration] = useState(5);
  const [start, setStart] = useState(0),
    [end, setEnd] = useState<number>(),
    [point, setPoint] = useState({ x: 0.5, y: id === "avatar" ? 0.65 : 0.5 });
  const [measured, setMeasured] = useState<{
    id: string;
    seconds: number;
    width: number;
    height: number;
  }>();
  const [phase, setPhase] = useState<keyof typeof progress | null>(null);
  const status = phase && progress[phase];
  const [error, setError] = useState("");
  const operation = useRef<AbortController | null>(null);
  const prior = useRef<{
    key: string;
    request: ReturnType<typeof creativeDocument> & { uid: string };
  } | null>(null);
  const mediaElement = useRef<HTMLVideoElement>(null);
  const primary = slots[0]?.[0],
    film = toolUsesFilm(tool, primary, output);
  const sourceVideo =
    primary?.kind === "video" && id !== "video-generate" ? primary : undefined;
  const audio = slots.flat().find((a) => a.kind === "audio");
  const timed =
    id === "video-generate" || scripted ? undefined : sourceVideo || audio;
  const dimensions = measured && measured.id === timed?.id ? measured : timed;
  const length = dimensions?.seconds || 0;
  const effectiveEnd = end ?? length;
  const sourceRatio = closestRatio(
    (measured?.id === primary?.id && measured?.width) ||
      primary?.w ||
      (id === "image-generate" ? 1 : 16),
    (measured?.id === primary?.id && measured?.height) ||
      primary?.h ||
      (id === "image-generate" ? 1 : 9),
  );
  const fixedRatio =
    ["translate", "cutout", "layers", "avatar"].includes(id) ||
    (film &&
      !!sourceVideo &&
      ["reshoot", "extend", "video-edit", "smart-edit"].includes(id));
  const activeRatio =
    (fixedRatio ? sourceRatio : ratio) ||
    (id === "reframe"
      ? sourceRatio === "9:16"
        ? "16:9"
        : "9:16"
      : sourceRatio);
  const editor =
    primary?.kind === "video" ? tool.videoAction : tool.imageAction;
  const describe = (!editor && id !== "stage") || film;
  const targetPoint =
    film && ["smart-edit", "video-edit", "reshoot", "avatar"].includes(id);
  const trim = id === "reshoot";
  const valid =
    tool.slots.every(
      (s, i) =>
        s.optional ||
        (i === 0 && preset) ||
        (scripted && i === 1 ? !!speechText.trim() : slots[i].length),
    ) &&
    (id !== "video-generate" || slots.flat().length <= 50) &&
    (id !== "pose" || (length > 0 && length <= 120)) &&
    (!["image-generate", "video-generate"].includes(id) || !!prompt.trim()) &&
    (!film ||
      !timed ||
      (length > 0 &&
        length + (id === "extend" ? duration : 0) <= 300 &&
        effectiveEnd > start &&
        effectiveEnd <= length));
  useEffect(
    () => () => {
      operation.current?.abort();
      operation.current = null;
    },
    [],
  );
  function changeSlot(i: number, values: Source[]) {
    setSlots((current) =>
      current.map((v, index) => (index === i ? values : v)),
    );
    setError("");
    if (i === 0) {
      setStart(0);
      setEnd(undefined);
      setMeasured(undefined);
    }
  }
  async function uploadSource(
    file: File,
    kinds: ToolMedia[],
    signal: AbortSignal,
  ): Promise<Source> {
    const kind = file.type.startsWith("audio/")
      ? "audio"
      : file.type.startsWith("video/")
        ? "video"
        : "image";
    if (!kinds.includes(kind)) throw new Error("请选择符合此栏要求的素材类型");
    const result = await api<AssetUploadReceipt>(
      String(state.workspace_id),
      "/api/assets" + (kind === "image" ? "" : "?kind=" + kind),
      file,
      "POST",
      signal,
    );
    signal.throwIfAborted();
    onUploaded(result);
    return { ...result, kind, title: file.name };
  }

  async function upload(i: number, files: File[]) {
    if (!files.length || operation.current) return;
    const spec = tool.slots[i],
      room = (spec.max || 1) - slots[i].length;
    if (files.length > room) {
      setError("此栏还可以添加 " + room + " 份素材");
      return;
    }
    const controller = new AbortController();
    operation.current = controller;
    setError("");
    setPhase("upload");
    let list = slots[i];
    try {
      for (const f of files) {
        const a = await uploadSource(
          f,
          spec.kinds,
          controller.signal,
        );
        controller.signal.throwIfAborted();
        list = [...list, a];
        changeSlot(i, list);
      }
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        setPhase(null);
      }
    }
  }
  async function launch() {
    if (!valid || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setError("");
    setPhase("prepare");
    try {
      const settings: ToolFilm | undefined = film
        ? {
            seconds: duration,
            start,
            end: effectiveEnd,
            ratio: activeRatio,
            ...point,
          }
        : undefined;
      const key = JSON.stringify([
        id,
        slots,
        prompt,
        choice,
        activeRatio,
        presetName,
        scripted ? [speechText, voice] : null,
        settings,
      ]);
      if (prior.current?.key !== key) {
        let samples: Source | undefined;
        if (sourceVideo && (film || id === "describe" || id === "pose")) {
          setPhase("frames");
          const { sampleFilm } = await import("./film-frames");
          const file = await sampleFilm(
            sourceVideo.id,
            settings || {
              seconds: 5,
              start: 0,
              end: length,
              ratio: activeRatio,
              ...point,
            },
            id === "extend",
            controller.signal,
            id === "pose" ? 3 : 2,
          );
          samples = await uploadSource(
            file,
            ["image"],
            controller.signal,
          );
        }
        const inputs = scripted
          ? [slots[0], []]
          : preset
            ? [[], ...slots.slice(1)]
            : slots;
        if (
          id === "video-generate" &&
          (inputs[0].length > 8 || inputs[0].some((a) => a.kind === "video"))
        ) {
          setPhase("references");
          samples = await uploadSource(
            await makeSubjectSheet(inputs[0], controller.signal),
            ["image"],
            controller.signal,
          );
        }
        let subjectSheet: Source | undefined;
        if (
          id !== "video-generate" &&
          inputs[1]?.length &&
          inputs.flat().length > 8
        ) {
          setPhase("subject");
          const file = await makeSubjectSheet(inputs[1], controller.signal);
          subjectSheet = await uploadSource(
            file,
            ["image"],
            controller.signal,
          );
        }
        prior.current = {
          key,
          request: {
            ...creativeDocument(
              id,
              inputs,
              prompt,
              choice,
              activeRatio,
              settings,
              samples,
              preset?.instruction,
              subjectSheet,
              scripted ? { text: speechText, voice } : undefined,
            ),
            uid: crypto.randomUUID(),
          },
        };
      }
      controller.signal.throwIfAborted();
      setPhase("create");
      const project = await api<{ id: string }>(
        String(state.workspace_id),
        "/api/canvases",
        prior.current.request,
        "POST",
        controller.signal,
      );
      if (!controller.signal.aborted)
        openCanvas("/canvas/" + project.id + "?openTool=1");
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        setPhase(null);
      }
    }
  }
  return (
    <section
      className="tool-catalog creative-launch"
      aria-labelledby="creative-title"
    >
      <button className="creative-back" onClick={back}>
        <ArrowLeft size={16} />
        AI 工具
      </button>
      <h1 id="creative-title">{tool.title}</h1>
      <p className="creative-summary">{tool.description}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void launch();
        }}
      >
        <fieldset disabled={!!status} className="creative-fields">
          {presets && (
            <label>
              参考来源
              <select
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
              >
                <option value="">自选参考图</option>
                {presets.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {id === "avatar" && (
            <label>
              配音来源
              <select
                value={voiceMode}
                onChange={(e) =>
                  setVoiceMode(e.target.value as "audio" | "text")
                }
              >
                <option value="audio">上传录音</option>
                <option value="text">输入台词</option>
              </select>
            </label>
          )}
          {scripted && (
            <>
              <label>
                说话内容
                <textarea
                  value={speechText}
                  maxLength={300}
                  onChange={(e) => setSpeechText(e.target.value)}
                  placeholder="输入希望角色说出的台词"
                />
              </label>
              <label>
                音色
                <select
                  value={voice}
                  onChange={(e) => setVoice(e.target.value)}
                >
                  {avatarVoices.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <p className="creative-note">在画布确认配音报价后生成语音。</p>
            </>
          )}
          {id === "video-generate" && slots.flat().length > 50 && (
            <p role="alert">视觉参考和音轨合计最多 50 份</p>
          )}
          {tool.slots.map((slot, i) =>
            (i === 0 && preset) || (scripted && i === 1) ? null : (
              <SourceSlot
                key={slot.label}
                slot={slot}
                values={slots[i]}
                disabled={!!status}
                library={library}
                set={(v) => changeSlot(i, v)}
                upload={(fs) => upload(i, fs)}
              />
            ),
          )}
          {tool.motionOption && (
            <label>
              成品类型
              <select
                value={output}
                onChange={(e) => setOutput(e.target.value)}
              >
                <option value="image">图片</option>
                <option value="video">分镜短片</option>
              </select>
            </label>
          )}
          {tool.choice && (
            <label>
              {tool.choice.label}
              <select
                value={choice}
                onChange={(e) => setChoice(e.target.value)}
              >
                {tool.choice.options.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
          )}
          {(sourceVideo || (id === "avatar" && primary)) && (
            <div className="creative-stage">
              <div
                className="creative-frame"
                onPointerDown={(e) => {
                  if (targetPoint && !status) {
                    const r = e.currentTarget.getBoundingClientRect();
                    setPoint({
                      x: Math.max(
                        0,
                        Math.min(1, (e.clientX - r.left) / r.width),
                      ),
                      y: Math.max(
                        0,
                        Math.min(1, (e.clientY - r.top) / r.height),
                      ),
                    });
                  }
                }}
              >
                {sourceVideo ? (
                  <video
                    key={sourceVideo.id}
                    ref={mediaElement}
                    preload="metadata"
                    controls={!targetPoint}
                    muted
                    playsInline
                    src={"/media/" + sourceVideo.id}
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      setMeasured({
                        id: sourceVideo.id,
                        seconds: v.duration,
                        width: v.videoWidth,
                        height: v.videoHeight,
                      });
                    }}
                  />
                ) : (
                  <img src={"/media/" + primary?.id} alt="定位口型的人像" />
                )}
                {targetPoint && (
                  <i
                    style={{
                      left: point.x * 100 + "%",
                      top: point.y * 100 + "%",
                    }}
                  />
                )}
              </div>
              {targetPoint && (
                <>
                  <small>
                    {id === "avatar"
                      ? "在预览图中点选嘴唇中心"
                      : "点选需要修改的位置"}
                  </small>
                  <div className="creative-row">
                    {(["x", "y"] as const).map((axis) => (
                      <label key={axis}>
                        {axis === "x" ? "水平" : "垂直"}位置
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={Math.round(point[axis] * 100)}
                          onChange={(e) =>
                            setPoint({
                              ...point,
                              [axis]: e.target.valueAsNumber / 100,
                            })
                          }
                        />
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
          {audio && !scripted && (
            <audio
              key={audio.id}
              controls
              preload="metadata"
              src={"/media/" + audio.id}
              onLoadedMetadata={(e) =>
                setMeasured({
                  id: audio.id,
                  seconds: e.currentTarget.duration,
                  width: 0,
                  height: 0,
                })
              }
            />
          )}
          {trim && length > 0 && (
            <div className="creative-row">
              {(["起点", "终点"] as const).map((label, i) => (
                <label key={label}>
                  {label}（秒）
                  <input
                    type="number"
                    min={0}
                    max={length}
                    step="any"
                    value={i ? effectiveEnd : start}
                    onChange={(e) => {
                      const t = e.target.valueAsNumber;
                      if (Number.isFinite(t)) {
                        if (i) setEnd(t);
                        else setStart(t);
                        if (mediaElement.current)
                          mediaElement.current.currentTime = t;
                      }
                    }}
                  />
                </label>
              ))}
            </div>
          )}
          {describe && (
            <label>
              {id === "avatar"
                ? "动作与镜头描述"
                : id === "image-generate" || id === "video-generate"
                  ? "创作描述"
                  : "补充要求"}
              <textarea
                value={prompt}
                maxLength={6000}
                rows={3}
                placeholder="描述主体、场景或想要的效果"
                onChange={(e) => setPrompt(e.target.value)}
              />
            </label>
          )}
          {describe && (
            <div className="creative-row">
              <label>
                画面比例
                {fixedRatio ? (
                  <span>
                    {id === "translate" && primary?.w
                      ? `与原图一致 · ${primary.w} × ${primary.h}`
                      : "沿用原素材画幅"}
                  </span>
                ) : (
                  <select
                    value={activeRatio}
                    onChange={(e) => setRatio(e.target.value)}
                  >
                    {["16:9", "9:16", "1:1", "3:4", "4:3"].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                )}
              </label>
              {film && id !== "avatar" && (!timed || id === "extend") && (
                <label>
                  {id === "extend" ? "延长时长" : "短片时长"}
                  <select
                    value={duration}
                    onChange={(e) => setDuration(+e.target.value)}
                  >
                    {[3, 5, 8, 12, 15].map((v) => (
                      <option key={v} value={v}>
                        {v} 秒
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}
        </fieldset>
        {film && (
          <p className="creative-note">
            {id === "avatar"
              ? "OpenAI 绘制四种口型，再根据配音音量与频谱合成口型动画。"
              : "由 OpenAI 生成连续动画或关键帧，再在画布中合成视频。"}
            {timed ? " 成片最长 5 分钟。" : ""}
          </p>
        )}
        {film && timed && length + (id === "extend" ? duration : 0) > 300 && (
          <p role="alert">成片超过 5 分钟，请缩短输入素材或延长时长</p>
        )}
        {trim &&
          length > 0 &&
          (effectiveEnd <= start || effectiveEnd > length) && (
            <p role="alert">请选择有效的重拍区间</p>
          )}
        {(id === "cutout" || id === "layers") && (
          <p className="creative-note">
            生成黑白主体蒙版后，在画布选择「应用主体蒙版」微调边缘并导出原尺寸图层。
          </p>
        )}
        {id === "pose" && (
          <p className="creative-note">
            使用 OpenAI
            视觉模型分析九个采样时刻，回复可转换为导演台中的关节关键帧。支持两分钟以内的视频。
          </p>
        )}
        {id === "image-generate" && (
          <p className="creative-note">进入画布后可按模型设置出图张数和画质，并查看总报价。</p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="creative-launch-actions">
          <button className="creative-primary" disabled={!valid || !!phase} aria-busy={!!phase}>
            {status || (describe ? "创建生成画布" : "进入编辑器")}
            {phase ? <LoaderCircle size={16} className="fm-spin" /> : <ArrowRight size={16} />}
          </button>
          {phase && phase !== "create" && (
            <button type="button" className="quiet-button" onClick={() => {
              operation.current?.abort();
              operation.current = null;
              setPhase(null);
            }}>{phase === "upload" ? "取消上传" : "取消准备"}</button>
          )}
        </div>
      </form>
    </section>
  );
}
