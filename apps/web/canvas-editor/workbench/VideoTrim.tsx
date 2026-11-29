import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { Pause, Play } from "lucide-react";
import { workspaceURL } from "../api";
import { videoClock, VideoFilmstrip, videoTimeKey } from "./VideoFilmstrip";
import "./video-trim.css";

type Part = "start" | "end" | "head";
type Props = {
  media: string;
  title: string;
  publish(file: File, size: { width: number; height: number }): Promise<void>;
};

const minSpan = 0.08;
const labels: Record<Part, string> = { start: "修剪起点", end: "修剪终点", head: "播放头" };
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

export function VideoTrim({ media, title, publish }: Props) {
  const url = workspaceURL("/media/" + encodeURIComponent(media));
  const source = useRef<HTMLVideoElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const activeDrag = useRef<{ id: number; part: Part; offset: number } | null>(null);
  const exporting = useRef<AbortController | null>(null);
  const [duration, setDuration] = useState(0);
  const [aspect, setAspect] = useState(16 / 9);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [head, setHead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [frameError, setFrameError] = useState("");
  const span = end - start;
  const supported = Math.round(span * 1_000_000) >= 80_000 && span <= 300.05 && end <= 3600;
  const percent = (n: number) => (duration ? n / duration * 100 : 0) + "%";

  useEffect(() => {
    const preview = source.current;
    setError("");
    setBusy(false);
    if (preview && preview.readyState >= HTMLMediaElement.HAVE_METADATA) {
      metadata(preview);
    } else {
      setDuration(0); setStart(0); setEnd(0); setHead(0); setPlaying(false);
    }
    activeDrag.current = null;
    return () => {
      exporting.current?.abort();
      exporting.current = null;
      preview?.pause();
      if (preview && !preview.isConnected) {
        preview.removeAttribute("src");
        preview.load();
      }
    };
  }, [url]);

  useEffect(() => {
    if (!playing || !source.current) return;
    const video = source.current;
    let frame: number;
    function tick() {
      if (video.paused) return;
      if (video.currentTime >= end) {
        video.pause();
        video.currentTime = end;
        setHead(end);
      } else {
        setHead(video.currentTime);
        frame = requestAnimationFrame(tick);
      }
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, end]);

  function metadata(video: HTMLVideoElement) {
    if (!Number.isFinite(video.duration) || !video.duration || !video.videoWidth || !video.videoHeight) {
      setError("无法读取视频时长或尺寸");
      return;
    }
    setDuration(video.duration);
    setAspect(video.videoWidth / video.videoHeight);
    setStart(0);
    setEnd(video.duration);
    setHead(0);
    setPlaying(false);
  }
  function bounds(part: Part): [number, number] {
    if (part === "start") return [0, Math.max(0, end - minSpan)];
    if (part === "end") return [Math.min(duration, start + minSpan), duration];
    return [start, end];
  }
  function adjust(part: Part, value: number) {
    const video = source.current;
    if (!video || !duration || exporting.current) return;
    const [low, high] = bounds(part);
    const seconds = value >= high ? high : value <= low ? low : clamp(Math.round(value * 100) / 100, low, high);
    video.pause();
    if (part === "start") setStart(seconds);
    if (part === "end") setEnd(seconds);
    video.currentTime = seconds;
    setHead(seconds);
  }
  function timeAt(x: number) {
    const rect = track.current!.getBoundingClientRect();
    return clamp((x - rect.left) / rect.width, 0, 1) * duration;
  }
  function press(e: PointerEvent<HTMLDivElement>) {
    if (!duration || busy || e.button !== 0 || activeDrag.current) return;
    e.preventDefault();
    const control = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-trim-part]");
    const part: Part = (control?.dataset.trimPart as Part | undefined) ?? "head";
    const at = timeAt(e.clientX);
    const value = part === "start" ? start : part === "end" ? end : head;
    activeDrag.current = { id: e.pointerId, part, offset: control ? at - value : 0 };
    (control ?? track.current?.querySelector<HTMLButtonElement>('[data-trim-part="head"]'))?.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    adjust(part, control ? value : at);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const drag = activeDrag.current;
    if (drag?.id === e.pointerId) adjust(drag.part, timeAt(e.clientX) - drag.offset);
  }
  function release(e: PointerEvent<HTMLDivElement>) {
    if (activeDrag.current?.id === e.pointerId) activeDrag.current = null;
  }
  function keys(e: KeyboardEvent<HTMLButtonElement>, part: Part, value: number) {
    const [low, high] = bounds(part);
    const next = videoTimeKey(e.key, e.shiftKey, value, low, high);
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    adjust(part, next);
  }
  async function togglePlayback() {
    const video = source.current;
    if (!video || !duration || busy) return;
    if (!video.paused) { video.pause(); return; }
    if (video.currentTime < start || video.currentTime >= end - 0.005) video.currentTime = start;
    try {
      await video.play();
    } catch (cause) {
      if (source.current === video && !(cause instanceof DOMException && cause.name === "AbortError"))
        setError("无法播放此视频");
    }
  }
  async function confirm() {
    const video = source.current;
    if (!video || !supported || exporting.current) return;
    const controller = new AbortController();
    exporting.current = controller;
    video.pause();
    setBusy(true);
    setError("");
    const size = { width: video.videoWidth, height: video.videoHeight };
    try {
      const response = await fetch(workspaceURL("/api/assets/" + encodeURIComponent(media) + "/clip"), {
        method: "POST", credentials: "same-origin", signal: controller.signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ output: "video", start, end, preserveResolution: true }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || "视频修剪失败，请重试");
      const blob = await response.blob();
      controller.signal.throwIfAborted();
      await publish(new File([blob], title + " · 修剪.mp4", { type: "video/mp4" }), size);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "视频修剪失败，请重试");
    } finally {
      if (exporting.current === controller) {
        exporting.current = null;
        setBusy(false);
      }
    }
  }
  function slider(part: Part, value: number) {
    const [min, max] = bounds(part);
    return <button type="button" role="slider" aria-label={labels[part]} data-trim-part={part}
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={value.toFixed(2) + " 秒"}
      style={{ left: percent(value) }} disabled={!duration || busy}
      onKeyDown={e => keys(e, part, value)} />;
  }
  const warning = error || (duration > 0 && !supported ? "请选择 0.08 秒至 5 分钟的片段，结束点须在第 60 分钟以内。" : frameError);
  return <div className="wb-video-trim">
    <video key={media} ref={source} className="wb-trim-source" aria-label={title + " · 视频修剪预览"} src={url}
      style={{ "--trim-aspect": aspect } as CSSProperties}
      preload="auto" playsInline onLoadedMetadata={e => metadata(e.currentTarget)}
      onError={() => { setDuration(0); setError("无法读取源视频"); }}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onTimeUpdate={e => { if (e.currentTarget.paused) setHead(e.currentTarget.currentTime); }} />
    <div className="wb-trim-panel" aria-busy={busy}>
      <div className="wb-trim-strip" ref={track} role="group" aria-label="修剪时间轴"
        onPointerDown={press} onPointerMove={move} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}>
        <VideoFilmstrip url={url} className="wb-trim-frames" onError={setFrameError}/>
        <i className="wb-trim-shade" style={{ left: 0, width: percent(start) }} />
        <i className="wb-trim-shade" style={{ left: percent(end), right: 0 }} />
        <i className="wb-trim-span" style={{ left: percent(start), width: percent(span) }} />
        <span className="wb-trim-duration" aria-label="选中时长">{span.toFixed(1)}s</span>
        {slider("start", start)}{slider("end", end)}{slider("head", head)}
      </div>
      <div className="wb-trim-controls">
        <button className="wb-trim-play" type="button" aria-label={playing ? "暂停" : "播放"} disabled={!duration || busy}
          onClick={() => { void togglePlayback(); }}>{playing ? <Pause size={16}/> : <Play size={16}/>}</button>
        <span className="wb-trim-time">{videoClock(head)} <span>/ {videoClock(duration)}</span></span>
        <button className="wb-trim-confirm" type="button" aria-label="确认" disabled={!supported || busy}
          onClick={() => { void confirm(); }}>{busy ? "修剪中…" : "确认"}</button>
      </div>
    </div>
    {warning && <p className="wb-trim-error" role="alert">{warning}</p>}
  </div>;
}
