"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { FlipHorizontal2, FlipVertical2, Pause, Play, RotateCcw, RotateCw } from "lucide-react";
import { workspaceURL } from "../api";
import { waitMedia } from "./FrameStudy";
import { png, type CropRect } from "./raster-edit";
import {
  centeredRatio, cropRatios, drawImageCrop, fullCrop, minimumCrop, moveHandle, normalizedVideoCrop,
  orientedFrame, outputCrop, transformCrop, transformImage, upright,
  type CropHandle, type CropSize, type ImageTransform, type Orientation,
} from "./media-crop";
import "./media-crop.css";

type CropProps = { media: string; title: string; kind: "image" | "video"; publish(file: File, size: CropSize): Promise<void> };
type Edit = { source: CropSize; orientation: Orientation; rect: CropRect; ratio: number };
type Drag = { id: number; part: CropHandle; start: { x: number; y: number }; rect: CropRect };
const handles: [Exclude<CropHandle, "move">, string][] = [
  ["nw", "左上角"], ["n", "上边"], ["ne", "右上角"], ["e", "右边"],
  ["se", "右下角"], ["s", "下边"], ["sw", "左下角"], ["w", "左边"],
];
const transforms = [
  { operation: "left", name: "逆时针旋转", Icon: RotateCcw }, { operation: "right", name: "顺时针旋转", Icon: RotateCw },
  { operation: "horizontal", name: "水平翻转", Icon: FlipHorizontal2 }, { operation: "vertical", name: "垂直翻转", Icon: FlipVertical2 },
] as const;
const timeLabel = (s: number) => Math.floor(s / 60) + ":" + String(Math.floor(s) % 60).padStart(2, "0");

async function videoCrop(media: string, crop: CropRect, signal: AbortSignal) {
  const response = await fetch(workspaceURL("/api/assets/" + encodeURIComponent(media) + "/clip"), {
    method: "POST", credentials: "same-origin", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ output: "video", crop, preserveResolution: true }),
  });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || "视频裁剪失败，请重试");
  const blob = await response.blob();
  signal.throwIfAborted();
  const video = document.createElement("video");
  const url = URL.createObjectURL(blob);
  try {
    video.preload = "metadata";
    const loaded = waitMedia(video, "loadedmetadata", signal);
    video.src = url;
    await loaded;
    if (!video.videoWidth || !video.videoHeight) throw new Error("无法读取裁剪结果的尺寸");
    return { blob, size: { width: video.videoWidth, height: video.videoHeight } };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

function CropSession({ media, title, kind, publish }: CropProps) {
  const url = workspaceURL("/media/" + encodeURIComponent(media));
  const image = useRef<HTMLImageElement>(null), video = useRef<HTMLVideoElement>(null);
  const drag = useRef<Drag | null>(null), exporting = useRef<AbortController | null>(null);
  const [edit, setEdit] = useState<Edit>();
  const [playing, setPlaying] = useState(false), [head, setHead] = useState(0), [duration, setDuration] = useState(0);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const frame = edit ? orientedFrame(edit.source, edit.orientation) : { width: 1, height: 1 };
  const minimum = minimumCrop(frame, kind);
  const output = edit && outputCrop(edit.rect, frame, kind);
  const validDuration = kind === "image" || (duration >= .08 && duration <= 300.05);
  useEffect(() => {
    const playback = video.current, picture = image.current;
    function readDimensions() {
      if (playback && playback.readyState < HTMLMediaElement.HAVE_METADATA) return;
      if (picture && !picture.complete) return;
      const width = playback?.videoWidth ?? picture?.naturalWidth;
      const height = playback?.videoHeight ?? picture?.naturalHeight;
      if (!width || !height || (playback && (width < 2 || height < 2))) {
        setError("无法读取素材尺寸");
        return;
      }
      if (playback) setDuration(Number.isFinite(playback.duration) ? playback.duration : 0);
      setError(current => current === "无法读取素材尺寸" ? "" : current);
      setEdit(current => current ?? { source: { width, height }, orientation: upright, rect: fullCrop({ width, height }), ratio: 0 });
    }
    picture?.addEventListener("load", readDimensions);
    for (const event of ["loadedmetadata", "loadeddata", "durationchange"]) playback?.addEventListener(event, readDimensions);
    // Cached private media can reach HAVE_METADATA during the DOM mount, before the event listener runs.
    readDimensions();
    return () => {
      picture?.removeEventListener("load", readDimensions);
      for (const event of ["loadedmetadata", "loadeddata", "durationchange"]) playback?.removeEventListener(event, readDimensions);
      exporting.current?.abort();
      exporting.current = null;
      playback?.pause();
    };
  }, []);

  function selectRatio(ratio: number) {
    if (!edit || exporting.current || Math.abs(edit.ratio - ratio) < 1e-8) return;
    setEdit({ ...edit, ratio, rect: centeredRatio(edit.rect, frame, ratio, minimum) });
  }
  function transform(operation: ImageTransform) {
    if (!edit || exporting.current) return;
    const turn = operation === "left" || operation === "right";
    const ratio = turn && edit.ratio ? 1 / edit.ratio : edit.ratio;
    setEdit({ ...edit, ratio, rect: transformCrop(edit.rect, frame, operation), orientation: transformImage(edit.orientation, operation) });
  }
  function start(e: PointerEvent<HTMLElement>) {
    if (!edit || exporting.current || drag.current || e.button !== 0 || !(e.target instanceof Element)) return;
    const button = e.target.closest<HTMLButtonElement>("button[data-crop-handle]");
    if (!button) return;
    e.preventDefault();
    drag.current = { id: e.pointerId, part: button.dataset.cropHandle as CropHandle, start: { x: e.clientX, y: e.clientY }, rect: edit.rect };
    button.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (!edit || !active || active.id !== e.pointerId || exporting.current) return;
    const box = e.currentTarget.getBoundingClientRect();
    const dx = (e.clientX - active.start.x) * frame.width / box.width;
    const dy = (e.clientY - active.start.y) * frame.height / box.height;
    setEdit({ ...edit, rect: moveHandle(active.rect, frame, active.part, dx, dy, edit.ratio, minimum) });
  }
  function keys(e: KeyboardEvent<HTMLButtonElement>, part: CropHandle) {
    if (!edit || exporting.current) return;
    const step = e.shiftKey ? 10 : 1;
    const dx = e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0;
    const dy = e.key === "ArrowDown" ? step : e.key === "ArrowUp" ? -step : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    e.stopPropagation();
    setEdit({ ...edit, rect: moveHandle(edit.rect, frame, part, dx, dy, edit.ratio, minimum) });
  }
  async function play() {
    const player = video.current;
    if (!player || busy) return;
    if (!player.paused) { player.pause(); return; }
    if (player.ended) player.currentTime = 0;
    try { await player.play(); }
    catch (cause) {
      if (video.current === player && !(cause instanceof DOMException && cause.name === "AbortError")) setError("无法播放此视频");
    }
  }
  async function confirm() {
    if (!edit || !output || !validDuration || exporting.current) return;
    const controller = new AbortController();
    exporting.current = controller;
    video.current?.pause();
    setBusy(true);
    setError("");
    try {
      let blob: Blob, size: CropSize;
      if (kind === "image") {
        if (!image.current) throw new Error("无法读取原图");
        blob = await png(drawImageCrop(image.current, edit.orientation, output));
        size = { width: output.width, height: output.height };
      } else {
        ({ blob, size } = await videoCrop(media, normalizedVideoCrop(output, frame), controller.signal));
      }
      controller.signal.throwIfAborted();
      const isImage = kind === "image";
      const file = new File([blob], title + (isImage ? " · 裁剪与旋转.png" : " · 裁剪.mp4"), { type: isImage ? "image/png" : "video/mp4" });
      await publish(file, size);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "裁剪失败，请重试");
    } finally {
      if (exporting.current === controller) { exporting.current = null; setBusy(false); }
    }
  }
  const percent = (value: number, extent: number) => 100 * value / extent + "%";
  const pictureStyle: CSSProperties | undefined = edit && { width: percent(edit.source.width, frame.width), height: percent(edit.source.height, frame.height),
    transform: "translate(-50%, -50%) matrix(" + edit.orientation.join(",") + ",0,0)" };
  const disabled = !edit || busy;
  const warning = error || (edit && !validDuration ? "视频裁剪支持 0.08 秒至 5 分钟的素材，请先修剪视频时长。" : "");
  return <div className="wb-media-crop-editor" data-kind={kind} aria-busy={busy}>
    <figure className="wb-media-crop-source" data-ready={!!edit || undefined} style={{ "--crop-aspect": frame.width / frame.height } as CSSProperties}
      onPointerDown={start} onPointerMove={move} onPointerUp={e => { if (drag.current?.id === e.pointerId) { move(e); drag.current = null; } }}
      onPointerCancel={e => {
        const active = drag.current;
        if (active?.id === e.pointerId && edit) { setEdit({ ...edit, rect: active.rect }); drag.current = null; }
      }} onLostPointerCapture={() => { drag.current = null; }}>
      {kind === "image" ? <img ref={image} className="wb-media-crop-image" alt={title + " · 裁剪预览"} draggable={false}
        src={url} style={pictureStyle}
        onError={() => { setError("无法读取原图"); setEdit(undefined); }} /> :
        <video ref={video} aria-label={title + " · 视频裁剪预览"} src={url} preload="auto" playsInline
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
          onTimeUpdate={e => setHead(e.currentTarget.currentTime)} onError={() => { setError("无法读取源视频"); setEdit(undefined); }} />}
      {edit ? <div className="wb-media-crop-box" role="group" aria-label="裁剪区域" style={{
          left: percent(edit.rect.x, frame.width), top: percent(edit.rect.y, frame.height),
          width: percent(edit.rect.width, frame.width), height: percent(edit.rect.height, frame.height),
        }}>
          <button type="button" data-crop-handle="move" className="wb-media-crop-move" aria-label="移动裁剪区域"
            disabled={busy} onKeyDown={e => keys(e, "move")} />
          <i className="wb-media-crop-thirds" aria-hidden="true" />
          {handles.map(([part, label]) => <button type="button" key={part} data-crop-handle={part} aria-label={"调整裁剪框" + label}
            className="wb-media-crop-handle" disabled={busy} onKeyDown={e => keys(e, part)} />)}
          {kind === "video" && <div className="wb-media-crop-player">
          <button type="button" aria-label={playing ? "暂停" : "播放"} disabled={busy || !duration} onClick={() => { void play(); }}>
            {playing ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <span>{timeLabel(head)} / {timeLabel(duration)}</span>
          <input type="range" aria-label="播放进度" min={0} max={duration} step="any" value={head} disabled={busy || !duration}
            onChange={e => { const t = Number(e.target.value); if (video.current) { video.current.currentTime = t; setHead(t); } }} />
          </div>}
        </div> : !warning && <span role="status">正在读取素材…</span>}
    </figure>
    <div className="wb-media-crop-toolbar" role="toolbar" aria-label={kind === "image" ? "图片裁剪工具" : "视频裁剪工具"}>
      <div className="wb-media-crop-ratios">{cropRatios.map(({ label, ratio }) => <button type="button" key={label}
        aria-pressed={!!edit?.ratio && Math.abs(edit.ratio - ratio) < 1e-8}
        disabled={disabled || ratio * frame.height < minimum.width || frame.width / ratio < minimum.height}
        onClick={() => selectRatio(ratio)}><i aria-hidden="true" style={{ width: Math.min(14, 12 * ratio), height: Math.min(12, 14 / ratio) }} />{label}</button>)}</div>
      <div className="wb-media-crop-actions">
        {kind === "image" ? transforms.map(({ operation, name, Icon }) => <button type="button" key={operation}
          title={name} aria-label={name} disabled={disabled} onClick={() => transform(operation)}><Icon size={16} /></button>) :
          <button type="button" disabled={disabled} onClick={() => { if (edit) setEdit({ ...edit, rect: fullCrop(frame), ratio: 0 }); }}>重置</button>}
        <button type="button" className="wb-media-crop-confirm" aria-label="确认" disabled={disabled || !validDuration}
          onClick={() => { void confirm(); }}>{busy ? "处理中…" : "确认"}</button>
      </div>
    </div>
    {output && <output className="wb-media-crop-dimensions" aria-label="输出尺寸">{output.width} × {output.height}</output>}
    {warning && <p className="wb-media-crop-error" role="alert">{warning}</p>}
  </div>;
}

export function MediaCropEdit(props: CropProps) {
  return <CropSession key={props.kind + ":" + props.media} {...props} />;
}
