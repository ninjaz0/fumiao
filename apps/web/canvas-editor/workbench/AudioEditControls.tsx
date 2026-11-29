"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Pause, Play } from "lucide-react";
import { workspaceURL } from "../api";
import { paintAudioPeaks, readAudioPeaks } from "./audio-waveform";
import { videoClock, videoTimeKey } from "./VideoFilmstrip";
import "./video-trim.css";
import "./audio-edit-controls.css";

type AudioTool = "音频修剪" | "变速";
type Props = { media: string; title: string; tool: AudioTool; publish(file: File): Promise<void> };
type Part = "start" | "end" | "head";
const labels: Record<Part, string> = { start: "修剪起点", end: "修剪终点", head: "播放头" };
const minimumSpan = .08;
const speedOptions = [.25, .5, 1, 1.5, 2, 4];
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

function Waveform({ media, fail }: { media: string; fail(message: string): void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    async function paint() {
      const peaks = await readAudioPeaks(media, ctl.signal);
      ctl.signal.throwIfAborted();
      const output = canvas.current;
      if (!output) return;
      paintAudioPeaks(output, peaks, getComputedStyle(output).color);
      setReady(true);
    }
    void paint().catch(() => { if (!ctl.signal.aborted) fail("暂时无法读取音频波形"); });
    return () => ctl.abort();
  }, [media, fail]);
  return <canvas ref={canvas} className="wb-audio-edit-wave" role="img" aria-label="音频波形" data-ready={ready}
    width={924} height={80} />;
}

function AudioSession({ media, title, tool, publish }: Props) {
  const trimming = tool === "音频修剪";
  const url = workspaceURL("/media/" + encodeURIComponent(media));
  const source = useRef<HTMLAudioElement>(null), track = useRef<HTMLDivElement>(null);
  const exporting = useRef<AbortController | null>(null);
  const gesture = useRef<{ id: number; part: Part; offset: number } | null>(null);
  const [duration, setDuration] = useState(0), [end, setEnd] = useState(0), [start, setStart] = useState(0);
  const [head, setHead] = useState(0), [playing, setPlaying] = useState(false), [speed, setSpeed] = useState(1);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [waveError, setWaveError] = useState("");
  const span = end - start, actualLength = span / speed;
  const canSave = duration > 0 && Math.round(span * 1e6) >= 80_000 && span <= 300.05 &&
    Math.round(actualLength * 1e6) >= 80_000 && actualLength <= 300.05 && end <= 3600;

  useEffect(() => {
    const audio = source.current;
    if (!audio) return;
    let previousDuration = 0;
    function read() {
      if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
      if (audio.duration === previousDuration) return;
      const before = previousDuration, next = audio.duration;
      previousDuration = next;
      setDuration(next);
      setEnd(value => value === before ? next : Math.min(value, next));
    }
    for (const name of ["loadedmetadata", "durationchange", "loadeddata"]) audio.addEventListener(name, read);
    read();
    return () => {
      for (const name of ["loadedmetadata", "durationchange", "loadeddata"]) audio.removeEventListener(name, read);
      exporting.current?.abort();
      exporting.current = null;
      audio.pause();
      if (!audio.isConnected) { audio.removeAttribute("src"); audio.load(); }
    };
  }, []);

  useEffect(() => {
    const audio = source.current;
    if (!audio || !playing) return;
    let raf = 0;
    function follow() {
      if (!audio || audio.paused) return;
      if (audio.currentTime >= end) { audio.pause(); audio.currentTime = end; setHead(end); return; }
      setHead(audio.currentTime);
      raf = requestAnimationFrame(follow);
    }
    raf = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(raf);
  }, [playing, end]);

  const percent = (value: number) => (duration ? 100 * value / duration : 0) + "%";
  function bounds(part: Part): [number, number] {
    if (part === "start") return [0, Math.max(0, end - minimumSpan)];
    if (part === "end") return [Math.min(duration, start + minimumSpan), duration];
    return [start, end];
  }
  function adjust(part: Part, requested: number) {
    const audio = source.current;
    if (!audio || !duration || exporting.current) return;
    const [min, max] = bounds(part);
    const time = requested <= min ? min : requested >= max ? max : clamp(Math.round(requested * 100) / 100, min, max);
    audio.pause();
    if (part === "start") setStart(time);
    if (part === "end") setEnd(time);
    audio.currentTime = time;
    setHead(time);
  }
  function at(clientX: number) {
    const box = track.current!.getBoundingClientRect();
    return duration * clamp((clientX - box.left) / box.width, 0, 1);
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (!duration || busy || e.button !== 0 || gesture.current || !(e.target instanceof Element)) return;
    const button = e.target.closest<HTMLButtonElement>("button[data-trim-part]");
    const part = (button?.dataset.trimPart as Part | undefined) ?? "head";
    const value = part === "start" ? start : part === "end" ? end : head, point = at(e.clientX);
    e.preventDefault();
    gesture.current = { id: e.pointerId, part, offset: button ? point - value : 0 };
    (button ?? track.current?.querySelector<HTMLButtonElement>('[data-trim-part="head"]'))?.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    adjust(part, button ? value : point);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const active = gesture.current;
    if (active?.id === e.pointerId) adjust(active.part, at(e.clientX) - active.offset);
  }
  function keys(e: KeyboardEvent<HTMLButtonElement>, part: Part, time: number) {
    const [min, max] = bounds(part), next = videoTimeKey(e.key, e.shiftKey, time, min, max);
    if (next === undefined) return;
    e.preventDefault(); e.stopPropagation();
    adjust(part, next);
  }
  function handle(part: Part, time: number) {
    const [low, high] = bounds(part);
    return <button type="button" role="slider" data-trim-part={part} aria-label={labels[part]} style={{ left: percent(time) }}
      disabled={!duration || busy} aria-valuemin={low} aria-valuemax={high} aria-valuenow={time} aria-valuetext={time.toFixed(2) + " 秒"}
      onKeyDown={e => keys(e, part, time)} />;
  }
  async function play() {
    const audio = source.current;
    if (!audio || busy || !duration) return;
    if (!audio.paused) { audio.pause(); return; }
    if (audio.currentTime < start || audio.currentTime >= end - .005) audio.currentTime = start;
    audio.playbackRate = speed;
    try { await audio.play(); }
    catch (cause) {
      if (source.current === audio && !(cause instanceof DOMException && cause.name === "AbortError")) setError("无法播放原音频");
    }
  }
  async function confirm() {
    if (!canSave || exporting.current) return;
    const controller = new AbortController();
    exporting.current = controller;
    source.current?.pause(); setBusy(true); setError("");
    try {
      const response = await fetch(workspaceURL("/api/assets/" + encodeURIComponent(media) + "/clip"), {
        method: "POST", credentials: "same-origin", signal: controller.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ output: "audio", preserveAudio: true, ...(trimming ? { start, end } : { speed }) }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || "音频处理失败，请重试");
      const file = new File([await response.blob()], title + " · " + tool + ".wav", { type: "audio/wav" });
      controller.signal.throwIfAborted();
      await publish(file);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "音频处理失败，请重试");
    } finally {
      if (exporting.current === controller) { exporting.current = null; setBusy(false); }
    }
  }
  const warning = error || (duration && !canSave ? "原片段和输出时长需在 0.08 秒至 5 分钟之间。" : waveError);
  return <section className="wb-audio-edit wb-trim-panel" aria-label={tool} aria-busy={busy} data-tool={trimming ? "trim" : "speed"}>
    <audio ref={source} src={url} preload="auto" aria-label={title + " · 音频预听"} onPlay={() => setPlaying(true)}
      onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onError={() => setError("无法读取原音频")}
      onTimeUpdate={e => {
        const audio = e.currentTarget;
        if (!audio.paused && end > 0 && audio.currentTime >= end) { audio.pause(); audio.currentTime = end; }
        setHead(audio.currentTime);
      }} />
    {trimming ? <div className="wb-audio-edit-track wb-trim-strip" role="group" aria-label="音频修剪时间轴" ref={track}
      onPointerDown={down} onPointerMove={move} onPointerUp={e => { if (gesture.current?.id === e.pointerId) { move(e); gesture.current = null; } }}
      onPointerCancel={() => { gesture.current = null; }} onLostPointerCapture={() => { gesture.current = null; }}>
      <Waveform media={media} fail={setWaveError} />
      <i className="wb-trim-shade" style={{ left: 0, width: percent(start) }} />
      <i className="wb-trim-shade" style={{ left: percent(end), right: 0 }} />
      <i className="wb-trim-span" style={{ left: percent(start), width: percent(span) }} />
      <span aria-label="选中时长" className="wb-trim-duration" style={{ right: "calc(" + percent(duration - end) + " + 10px)" }}>{span.toFixed(1)}s</span>
      {handle("start", start)}{handle("end", end)}{handle("head", head)}
    </div> : <label className="wb-audio-edit-rate">播放速度<select aria-label="播放速度" value={speed} disabled={busy} onChange={e => {
      const next = Number(e.target.value); setSpeed(next); if (source.current) source.current.playbackRate = next;
    }}>{speedOptions.map(rate => <option key={rate} value={rate}>{rate}×</option>)}</select></label>}
    <div className="wb-trim-controls">
      <button className="wb-trim-play" type="button" aria-label={playing ? "暂停" : "播放"} disabled={!duration || busy}
        onClick={() => { void play(); }}>{playing ? <Pause size={16}/> : <Play size={16}/>}</button>
      <span className="wb-trim-time">{videoClock(head / speed)} <span>/ {videoClock(trimming ? duration : actualLength)}</span></span>
      <button className="wb-trim-confirm" type="button" aria-label="确认" disabled={!canSave || busy}
        onClick={() => { void confirm(); }}>{busy ? "处理中…" : "确认"}</button>
    </div>
    {warning && <p role="alert" className="wb-audio-edit-warning">{warning}</p>}
  </section>;
}

export function AudioEditControls(props: Props) {
  return <AudioSession key={props.media + ":" + props.tool} {...props} />;
}
