import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useDialogExit } from "../../app/dialog-motion";
import { referenceImagePixelLimit } from "@fumiao/original-api/asset-limits";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Layers,
  Pause,
  Play,
  Plus,
  Scissors,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  stageRatios,
  type TrackItem,
  type Workbench,
} from "@fumiao/web-compat/canvas-workbench";
import {
  activeClips,
  paintFrame,
  sequenceLayout,
  assetClip,
  splitClip,
} from "./sequence";
import { SubtitlePanel } from "./SubtitlePanel";
import { drawSubtitles } from "./subtitles";
import { ClipTimeline } from "./ClipTimeline";
import { waitMedia } from "./FrameStudy";
import { png } from "./raster-edit";
import { recordCanvas } from "./record-canvas";
export type WorkAsset = {
  id: string;
  kind: "image" | "video" | "audio";
  title: string;
  seconds?: number;
};
type Props = {
  data: Workbench;
  assets: WorkAsset[];
  change(v: Workbench): void;
  upload(file: File): Promise<WorkAsset>;
  output(file: File, signal: AbortSignal): Promise<void>;
  close(): void;
};
type Source = HTMLImageElement | HTMLMediaElement;
type ClipSource = Pick<TrackItem, "media" | "kind"> & { element: Source };
const sameSource = (source: ClipSource | undefined, item: TrackItem) =>
  source?.media === item.media && source.kind === item.kind;

async function prepareClip(
  media: HTMLMediaElement,
  start: number,
  signal: AbortSignal,
) {
  media.pause();
  const target = Number.isFinite(media.duration) ? Math.min(media.duration, start) : start;
  const reposition = Math.abs(media.currentTime - target) > 0.001;
  if (reposition || media.seeking) {
    const sought = waitMedia(media, "seeked", signal);
    if (reposition) media.currentTime = target;
    await sought;
  }
  if (media.readyState < 2) throw new Error("片段起点尚未加载完成，请重试导出");
}

export default function CompositionEditor({
  data,
  assets,
  change,
  upload,
  output,
  close,
}: Props) {
  const layers = data.kind === "layers",
    items = data.items ?? [],
    ratio = data.ratio ?? "16:9";
  const [selected, select] = useState<string | null>(null),
    [time, setTime] = useState(0),
    [playing, play] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [ready, touch] = useState(0);
  const [recordingRatio, setRecordingRatio] = useState<typeof ratio | null>(null);
  const [search, setSearch] = useState("");
  const dialog = useRef<HTMLDialogElement>(null),
    file = useRef<HTMLInputElement>(null),
    frame = useRef<HTMLCanvasElement>(null);
  const { dismiss } = useDialogExit(dialog, close, {
    locked: busy,
    onDismiss: () => play(false),
  });
  const sources = useRef(new Map<string, ClipSource>()),
    recorder = useRef<AbortController | null>(null),
    operation = useRef(false);
  const mixer = useRef<AudioContext | null>(null),
    mixed = useRef(new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>());
  const live = useRef(data);
  live.current = data;
  const dragged = useRef(""),
    move = useRef<{
      id: string;
      x: number;
      y: number;
      left: number;
      top: number;
    } | null>(null);
  const chosen = items.find((i) => i.id === selected),
    duration = Math.max(sequenceLayout(items).duration,...(data.subtitles??[]).map(c=>c.end));
  const activeRatio = recordingRatio ?? ratio;
  const originalSize = data.layerSize?.useOriginal ? data.layerSize : undefined;
  const [rw, rh] = originalSize ? [originalSize.width, originalSize.height] : activeRatio.split(":").map(Number);
  const scale = 1280 / Math.max(rw, rh);
  const w = Math.max(1, Math.round(rw * scale)),
    h = Math.max(1, Math.round(rh * scale));
  function setItems(next: TrackItem[]) {
    change({ ...live.current, items: next });
  }
  function patch(id: string, p: Partial<TrackItem>) {
    setItems(
      (live.current.items ?? []).map((i) => (i.id === id ? { ...i, ...p } : i)),
    );
  }
  function add(a: WorkAsset) {
    const current = live.current.items ?? [];
    if (current.length >= 64) {
      setError("最多可添加 64 项素材");
      return;
    }
    const item = assetClip(a);
    setItems([...current, item]);
    select(item.id);
  }
  function reorder(id: string, to: number) {
    const list = [...items],
      from = list.findIndex((i) => i.id === id);
    if (from < 0 || to < 0 || to >= list.length) return;
    list.splice(to, 0, list.splice(from, 1)[0]);
    setItems(list);
  }
  function releaseSource({ element }: ClipSource) {
    element.onerror = null;
    if (element instanceof HTMLMediaElement) {
      element.onloadeddata = null;
      element.onseeked = null;
      element.pause();
      const audio = mixed.current.get(element);
      if (audio && mixer.current) audio.disconnect(mixer.current.destination);
      mixed.current.delete(element);
      element.removeAttribute("src");
      element.load();
    } else {
      element.onload = null;
      element.removeAttribute("src");
    }
  }
  function sourceFor(item: TrackItem) {
    const source = sources.current.get(item.id);
    return source && sameSource(source, item) ? source.element : undefined;
  }
  useLayoutEffect(() => {
    dialog.current?.showModal();
    return () => {
      recorder.current?.abort();
      for (const source of sources.current.values()) releaseSource(source);
      sources.current.clear();
    };
  }, []);
  const sourceKey = JSON.stringify(items.map((i) => [i.id, i.media, i.kind]));
  useLayoutEffect(() => {
    if (items.length !== sources.current.size || items.some((item) => !sourceFor(item))) {
      recorder.current?.abort();
      setError("");
    }
    const byId = new Map(items.map((item) => [item.id, item]));
    for (const [id, source] of sources.current) {
      const item = byId.get(id);
      if (item && sameSource(source, item)) continue;
      sources.current.delete(id);
      releaseSource(source);
    }
    for (const item of items) {
      if (sources.current.has(item.id)) continue;
      const src =
        item.kind === "image" ? new Image() : document.createElement(item.kind);
      const source = { media: item.media, kind: item.kind, element: src };
      const current = () => sources.current.get(item.id) === source;
      const changed = () => { if (current()) touch((n) => n + 1); };
      src.onerror = () => { if (current()) setError("素材读取失败，检查素材权限后重试"); };
      if (src instanceof HTMLImageElement) src.onload = changed;
      else {
        src.preload = "auto";
        src.onloadeddata = changed;
        src.onseeked = changed;
        if (src instanceof HTMLVideoElement) src.playsInline = true;
      }
      sources.current.set(item.id, source);
      src.src = "/media/" + item.media;
    }
  }, [sourceKey]);
  function draw(t: number, run: boolean, recording = false, target = frame.current) {
    const ctx = target?.getContext("2d");
    if (!ctx) return;
    const { width, height } = ctx.canvas;
    ctx.clearRect(0, 0, width, height);
    if (!layers) {
      ctx.fillStyle = "#17191d";
      ctx.fillRect(0, 0, width, height);
    }
    const composition = recording ? data : live.current;
    const clips = composition.items ?? [];
    const active = layers
      ? clips.filter((i) => !i.hidden).map((item) => ({ item, at: 0 }))
      : activeClips(clips, t);
    const ids = new Set(active.map((c) => c.item.id));
    for (const [id, { element: src }] of sources.current)
      if (!ids.has(id) && src instanceof HTMLMediaElement && !src.paused)
        src.pause();
    for (const { item, at } of active) {
      const src = sourceFor(item);
      if (!src) continue;
      if (src instanceof HTMLMediaElement) {
        if (recording) {
          if (src.seeking || src.readyState < 2)
            throw new Error("片段素材解码中断，请重试导出");
        } else {
          const pos = Math.max(
            0,
            Math.min(
              Number.isFinite(src.duration) ? src.duration : 3600,
              item.start + (t - at) * (item.speed ?? 1),
            ),
          );
          if (
            src.readyState >= 1 &&
            Math.abs(src.currentTime - pos) > (run ? 0.25 : 0.035)
          )
            src.currentTime = pos;
          src.muted = false;
        }
        src.volume = item.volume;
        src.playbackRate = item.speed ?? 1;
        if (run && src.paused && !src.ended && src.readyState >= 2)
          void src.play().catch(() => {});
        if (!run && !src.paused) src.pause();
        if (!(src instanceof HTMLVideoElement) || src.readyState < 2) continue;
      } else if (!src.complete || !src.naturalWidth) continue;
      paintFrame(ctx, src, item);
      if (item.caption) drawSubtitles(ctx,[item.caption]);
    }
    if (!layers) drawSubtitles(ctx,(composition.subtitles??[]).filter(c=>t>=c.start && t<c.end && c.text).map(c=>c.text));
  }
  useEffect(() => {
    if (!operation.current && !playing) draw(time, false);
  }, [time, data, playing, ready, busy]);
  useEffect(() => {
    if (!playing) return;
    const start = performance.now(),
      initial = time >= duration ? 0 : time;
    let raf = 0;
    const tick = () => {
      if (operation.current) return;
      const t = Math.min(
        duration,
        initial + (performance.now() - start) / 1000,
      );
      setTime(t);
      draw(t, true);
      if (t < duration) raf = requestAnimationFrame(tick);
      else play(false);
    };
    tick();
    return () => {
      cancelAnimationFrame(raf);
      for (const { element: src } of sources.current.values())
        if (src instanceof HTMLMediaElement) src.pause();
    };
  }, [playing, duration]);
  useEffect(
    () => () => {
      if (mixer.current) void mixer.current.close();
    },
    [],
  );
  async function publish() {
    if (!frame.current || operation.current) return;
    operation.current = true;
    setBusy(true);
    setRecordingRatio(ratio);
    setError("");
    play(false);
    const controller = new AbortController();
    recorder.current = controller;
    let destination: MediaStreamAudioDestinationNode | undefined;
    const connections: MediaElementAudioSourceNode[] = [];
    try {
      const media: { element: HTMLMediaElement; start: number }[] = [];
      for (const i of items.filter((i) => !i.hidden)) {
        const s = sourceFor(i);
        if (!s) throw new Error("素材尚未加载完成");
        if (s instanceof HTMLMediaElement) {
          if (s.readyState < 2 && !s.seeking) throw new Error("素材尚未加载完成");
          media.push({ element: s, start: i.start });
        } else if (!s.complete || !s.naturalWidth) {
          throw new Error("素材尚未加载完成");
        }
      }
      let blob: Blob;
      if (layers) {
        const width = originalSize?.width ?? w, height = originalSize?.height ?? h;
        if (width * height > referenceImagePixelLimit) throw new Error("合成图超出画布图片尺寸限制");
        const image = document.createElement("canvas");
        image.width = width;
        image.height = height;
        try {
          draw(0, false, true, image);
          blob = await png(image);
        } finally {
          image.width = image.height = 0;
        }
      } else {
        if (!duration || duration > 300)
          throw new Error("时间线导出时长需在 5 分钟以内");
        if (media.length) {
          const ctx = mixer.current ?? new AudioContext();
          mixer.current = ctx;
          await ctx.resume();
          controller.signal.throwIfAborted();
          destination = ctx.createMediaStreamDestination();
          for (const { element: el } of media) {
            let source = mixed.current.get(el);
            if (!source) {
              source = ctx.createMediaElementSource(el);
              source.connect(ctx.destination);
              mixed.current.set(el, source);
            }
            source.connect(destination);
            connections.push(source);
          }
          // Decode each in-point before the recording clock starts.
          await Promise.all(media.map(({ element, start }) =>
            prepareClip(element, start, controller.signal),
          ));
        }
        controller.signal.throwIfAborted();
        draw(0, false, true);
        blob = await recordCanvas(
          frame.current,
          duration,
          (t) => {
            draw(t, true, true);
            setTime(t);
          },
          controller.signal,
          destination?.stream.getAudioTracks()[0],
        );
      }
      controller.signal.throwIfAborted();
      const ext = layers ? "png" : blob.type === "video/mp4" ? "mp4" : "webm";
      await output(
        new File([blob], (layers ? "图层合成" : "时间线") + "." + ext, {
          type: blob.type,
        }),
        controller.signal,
      );
    } catch (e) {
      if (!controller.signal.aborted) {
        setError((e as Error).message);
        controller.abort();
      } else if (recorder.current === controller) {
        setError("已停止导出，画布没有变化");
      }
    } finally {
      for (const { element: src } of sources.current.values())
        if (src instanceof HTMLMediaElement) src.pause();
      if (destination) {
        for (const n of connections) n.disconnect(destination);
        destination.stream.getTracks().forEach((t) => t.stop());
      }
      recorder.current = null;
      operation.current = false;
      setRecordingRatio(null);
      setBusy(false);
    }
  }
  return (
    <dialog
      className="wb-dialog wb-sequence"
      data-motion-exit=""
      ref={dialog}
      aria-label={layers ? "图层编辑" : "时间线"}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        dismiss();
      }}
    >
      <header>
        <strong>
          {layers ? <Layers /> : <Scissors />}
          {layers ? "图层编辑" : "时间线"}
        </strong>
        <div className="wb-actions">
          <select
            aria-label="合成画幅"
            value={originalSize ? "original" : activeRatio}
            disabled={busy}
            onChange={(e) => {
              const useOriginal = e.target.value === "original";
              change({
                ...data,
                ratio: useOriginal ? ratio : e.target.value as Workbench["ratio"],
                ...(data.layerSize && { layerSize: { ...data.layerSize, useOriginal } }),
              });
            }}
          >
            {data.layerSize && <option value="original">原尺寸 {data.layerSize.width} × {data.layerSize.height}</option>}
            {stageRatios.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
          <button
            disabled={busy || (!items.some((i) => !i.hidden) && !data.subtitles?.length)}
            onClick={() => void publish()}
          >
            {busy
              ? layers || !duration
                ? "正在导出…"
                : `正在导出 ${Math.min(100, Math.round((time / duration) * 100))}%`
              : "发送到画布"}
          </button>
          {busy && !layers ? (
            // A long timeline can be stopped instead of waited out.
            <button onClick={() => recorder.current?.abort()}>停止导出</button>
          ) : (
            <button disabled={busy} onClick={dismiss} aria-label="返回画布">
              <X />
            </button>
          )}
        </div>
      </header>
      <div className="wb-stage-layout">
        <aside>
          <h3>素材</h3>
          <input
            aria-label="搜索素材"
            placeholder="搜索素材"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button onClick={() => file.current?.click()} disabled={busy}>
            <Upload />
            上传素材
          </button>
          <input
            type="file"
            ref={file}
            hidden
            accept={layers ? "image/*" : "video/*,audio/*,image/*"}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f)
                void upload(f)
                  .then(asset => { if (dialog.current?.open) add(asset); })
                  .catch((err) => setError(err.message));
              e.target.value = "";
            }}
          />
          {assets
            .filter(
              (a) =>
                (!layers || a.kind === "image") && a.title.includes(search),
            )
            .map((a) => (
              <button key={a.id} className="wb-list-row" onClick={() => add(a)}>
                {a.kind === "image" && (
                  <img src={"/media/" + a.id + "?variant=thumb"} alt="" />
                )}
                {a.title}
                <Plus />
              </button>
            ))}
        </aside>
        <main className="wb-frame-space">
          <canvas
            ref={frame}
            width={w}
            height={h}
            aria-label="合成预览"
            style={{ aspectRatio: rw + "/" + rh }}
            onPointerDown={(e) => {
              if (layers && chosen) {
                move.current = {
                  id: chosen.id,
                  x: e.clientX,
                  y: e.clientY,
                  left: chosen.x,
                  top: chosen.y,
                };
                e.currentTarget.setPointerCapture(e.pointerId);
              }
            }}
            onPointerMove={(e) => {
              const m = move.current;
              if (!m) return;
              const r = e.currentTarget.getBoundingClientRect();
              patch(m.id, {
                x: Math.max(
                  -2,
                  Math.min(2, m.left + (e.clientX - m.x) / r.width),
                ),
                y: Math.max(
                  -2,
                  Math.min(2, m.top + (e.clientY - m.y) / r.height),
                ),
              });
            }}
            onPointerUp={() => {
              move.current = null;
            }}
            onPointerCancel={() => {
              move.current = null;
            }}
          />
        </main>
        <aside>
          {!layers && <SubtitlePanel cues={data.subtitles??[]} selected={selected} time={time} disabled={busy}
            select={(id,at)=>{select(id);play(false);setTime(at)}} change={subtitles=>{play(false);change({...live.current,subtitles})}}/>}
          <h3>{layers ? "图层" : "片段"}</h3>
          {items.map((i, n) => (
            <button
              key={i.id}
              className="wb-list-row"
              draggable
              onDragStart={() => {
                dragged.current = i.id;
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => reorder(dragged.current, n)}
              aria-pressed={i.id === selected}
              onClick={() => select(i.id)}
            >
              {i.name}
            </button>
          ))}
          {chosen && (
            <>
              <label>
                名称
                <input
                  maxLength={80}
                  value={chosen.name}
                  onChange={(e) => patch(chosen.id, { name: e.target.value })}
                />
              </label>
              {chosen.kind !== "audio" && (
                <details>
                  <summary>画面调整</summary>
                  <label>
                    旋转（度）
                    <input
                      type="range"
                      min="-180"
                      max="180"
                      step="1"
                      value={chosen.rotation ?? 0}
                      onChange={(e) =>
                        patch(chosen.id, { rotation: +e.target.value })
                      }
                    />
                  </label>
                  <label>
                    裁切边缘
                    <input
                      type="range"
                      min="0"
                      max=".44"
                      step=".01"
                      value={chosen.crop ?? 0}
                      onChange={(e) =>
                        patch(chosen.id, { crop: +e.target.value })
                      }
                    />
                  </label>
                  <div className="wb-actions">
                    <button
                      aria-pressed={!!chosen.flipX}
                      onClick={() => patch(chosen.id, { flipX: !chosen.flipX })}
                    >
                      水平翻转
                    </button>
                    <button
                      aria-pressed={!!chosen.flipY}
                      onClick={() => patch(chosen.id, { flipY: !chosen.flipY })}
                    >
                      垂直翻转
                    </button>
                  </div>
                  <label>
                    {layers ? "文字" : "字幕"}
                    <input
                      maxLength={200}
                      value={chosen.caption ?? ""}
                      onChange={(e) =>
                        patch(chosen.id, { caption: e.target.value })
                      }
                    />
                  </label>
                </details>
              )}
              {layers ? (
                <>
                  <label>
                    不透明度
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step=".01"
                      value={chosen.opacity}
                      onChange={(e) =>
                        patch(chosen.id, { opacity: +e.target.value })
                      }
                    />
                  </label>
                  <label>
                    缩放
                    <input
                      type="range"
                      min=".05"
                      max="5"
                      step=".05"
                      value={chosen.scale}
                      onChange={(e) =>
                        patch(chosen.id, { scale: +e.target.value })
                      }
                    />
                  </label>
                </>
              ) : (
                <>
                  <label>
                    轨道
                    <select aria-label="轨道" value={chosen.track??0} onChange={e=>patch(chosen.id,{track:Number(e.target.value)})}>
                      {Array.from({length:8},(_,track)=><option key={track} value={track}>{chosen.kind==="audio"?"音频":"画面"} {track+1}</option>)}
                    </select>
                  </label>
                  <label>
                    时间线起点（秒）
                    <input aria-label="时间线起点（秒）" type="number" min="0" max="3600" step=".05" value={sequenceLayout(items).clips.find(c=>c.item.id===chosen.id)?.at??0} onChange={e=>patch(chosen.id,{at:Math.max(0,Math.min(3600,Number(e.target.value)))})}/>
                  </label>
                  <label>
                    起始秒
                    <input
                      type="number"
                      min="0"
                      max="3600"
                      step=".1"
                      value={chosen.start}
                      onChange={(e) =>
                        patch(chosen.id, {
                          start: Math.max(0, Math.min(3600, +e.target.value)),
                        })
                      }
                    />
                  </label>
                  <label>
                    时长（秒）
                    <input
                      type="number"
                      min=".1"
                      max="3600"
                      step=".1"
                      value={chosen.duration}
                      onChange={(e) =>
                        patch(chosen.id, {
                          duration: Math.max(
                            0.1,
                            Math.min(3600, +e.target.value),
                          ),
                        })
                      }
                    />
                  </label>
                  {chosen.kind !== "image" && (
                    <label>
                      播放速度
                      <select
                        value={chosen.speed ?? 1}
                        onChange={(e) => {
                          const speed = Number(e.target.value);
                          patch(chosen.id, {
                            speed,
                            duration: Math.min(
                              3600,
                              Math.max(
                                0.1,
                                (chosen.duration * (chosen.speed ?? 1)) / speed,
                              ),
                            ),
                          });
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
                  <button
                    disabled={
                      busy ||
                      items.length >= 64 ||
                      !sequenceLayout(items).clips.some(
                        (c) =>
                          c.item.id === chosen.id &&
                          time - c.at >= 0.1 &&
                          c.end - time >= 0.1,
                      )
                    }
                    onClick={() => setItems(splitClip(items, chosen.id, time))}
                  >
                    <Scissors />
                    在播放头处分割
                  </button>
                  <label>
                    音量
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step=".01"
                      value={chosen.volume}
                      onChange={(e) =>
                        patch(chosen.id, { volume: +e.target.value })
                      }
                    />
                  </label>
                </>
              )}
              <div className="wb-actions">
                <button
                  aria-label="前移"
                  onClick={() => reorder(chosen.id, items.indexOf(chosen) - 1)}
                >
                  <ArrowUp />
                </button>
                <button
                  aria-label="后移"
                  onClick={() => reorder(chosen.id, items.indexOf(chosen) + 1)}
                >
                  <ArrowDown />
                </button>
                <button
                  aria-label={chosen.hidden ? "显示" : "隐藏"}
                  onClick={() => patch(chosen.id, { hidden: !chosen.hidden })}
                >
                  {chosen.hidden ? <EyeOff /> : <Eye />}
                </button>
                <button
                  aria-label="移除素材"
                  onClick={() => {
                    setItems(items.filter((i) => i !== chosen));
                    select(null);
                  }}
                >
                  <Trash2 />
                </button>
              </div>
            </>
          )}
        </aside>
      </div>
      {!layers && <ClipTimeline items={items} subtitles={data.subtitles??[]} time={time} selected={selected} disabled={busy}
        select={select} seek={t=>{play(false);setTime(t);}} edit={(id,p)=>{play(false);patch(id,p);}}/>}
      {!layers && (
        <footer>
          <button
            aria-label={playing ? "暂停" : "播放时间线"}
            disabled={!duration || busy}
            onClick={() => play(!playing)}
          >
            {playing ? <Pause /> : <Play />}
          </button>
          <output>
            {time.toFixed(1)} / {duration.toFixed(1)} s
          </output>
          <input
            aria-label="时间线位置"
            type="range"
            min="0"
            max={duration || 1}
            step=".05"
            value={time}
            onChange={(e) => {
              play(false);
              setTime(+e.target.value);
            }}
          />
        </footer>
      )}
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
