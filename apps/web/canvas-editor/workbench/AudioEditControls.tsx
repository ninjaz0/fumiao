"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ArrowRight, Pause, Play, RotateCcw } from "lucide-react";
import { workspaceURL } from "../api";
import { paintAudioPeaks, readAudioPeaks } from "./audio-waveform";
import { videoClock, videoTimeKey } from "./VideoFilmstrip";
import "./video-trim.css";
import "./audio-edit-controls.css";

type AudioTool = "音频修剪" | "变速";
type Props = { media: string; title: string; tool: AudioTool; onRate?(rate: number): void; publish(file: File, rate?: number): Promise<void>; onCancel?(): void };
type Part = "start" | "end" | "head";
const labels: Record<Part, string> = { start: "修剪起点", end: "修剪终点", head: "播放头" };
const minimumSpan = .08;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const speedAnchors = [.1, .5, 1, 2, 3, 4, 10];
const speedSegments = speedAnchors.length - 1;
const boundedRate = (rate: number) => clamp(Math.round(rate * 100) / 100, .1, 10);

function SpeedSettings({ speed, duration, change, canSave, busy, confirm, cancel }: {
  speed: number; duration: number; change(rate: number): void; canSave: boolean; busy: boolean; confirm(): void; cancel?(): void;
}) {
  type Field = "rate" | "duration";
  const [draft, setDraft] = useState<{ field: Field; text: string } | null>(null);
  const disabled = busy || !duration;
  const outputTime = duration / speed;
  const segment = Math.max(0, speedAnchors.findIndex(rate => speed <= rate) - 1);
  const withinSegment = (speed - speedAnchors[segment]) / (speedAnchors[segment + 1] - speedAnchors[segment]);
  const position = (segment + withinSegment) / speedSegments;
  function apply(rate: number) {
    setDraft(null);
    change(boundedRate(rate));
  }
  function trackPoint(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect(), fraction = clamp((e.clientX - box.left) / box.width, 0, 1);
    const offset = fraction * speedSegments;
    const index = Math.min(Math.floor(offset), speedSegments - 1);
    apply(speedAnchors[index] + (offset - index) * (speedAnchors[index + 1] - speedAnchors[index]));
  }
  function trackKey(e: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;
    let rate: number;
    switch (e.key) {
      case "Home": rate = .1; break;
      case "End": rate = 10; break;
      case "ArrowLeft": case "ArrowDown": rate = speed - .01; break;
      case "ArrowRight": case "ArrowUp": rate = speed + .01; break;
      case "PageDown": rate = speed - .1; break;
      case "PageUp": rate = speed + .1; break;
      default: return;
    }
    e.preventDefault(); e.stopPropagation(); apply(rate);
  }
  function amount(field: Field, text: string, finish: boolean) {
    const value = Number(text);
    setDraft(finish ? null : { field, text });
    if (!text.trim() || !Number.isFinite(value)) return;
    if (value <= 0) { if (finish) change(field === "rate" ? .1 : 10); return; }
    const rate = field === "rate" ? value : duration / value;
    if (finish || (rate >= .1 && rate <= 10)) change(boundedRate(rate));
  }
  function numeric(field: Field) {
    const isRate = field === "rate";
    const formatted = isRate ? speed.toFixed(2) : outputTime.toFixed(1);
    return <label className="wb-audio-speed-number"><input type="number" inputMode="decimal" aria-label={isRate ? "播放速度" : "输出时长"}
      min={isRate ? .1 : duration / 10} max={isRate ? 10 : duration * 10} step={isRate ? .01 : "any"}
      value={draft?.field === field ? draft.text : formatted} disabled={disabled}
      onChange={e => amount(field, e.target.value, false)}
      onBlur={() => { if (draft?.field === field) amount(field, draft.text, true); }}
      onKeyDown={e => {
        if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (draft?.field === field) amount(field, draft.text, true); return; }
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault(); e.stopPropagation();
        const step = e.key === "ArrowUp" ? 1 : -1;
        apply(isRate ? speed + step * .01 : duration / Math.max(duration / 10, Number(outputTime.toFixed(1)) + step));
      }}/><span aria-hidden="true">{isRate ? "x" : "s"}</span></label>;
  }
  return <>
    <header className="wb-audio-speed-header"><h3>变速</h3><button type="button" aria-label="重置" disabled={busy}
      onClick={() => apply(1)}>重置<RotateCcw size={14}/></button></header>
    <div className="wb-audio-speed-field"><span>倍数</span><div className="wb-audio-speed-row">
      <div role="slider" tabIndex={disabled ? -1 : 0} aria-label="调节倍速" aria-disabled={disabled}
        aria-valuemin={.1} aria-valuemax={10} aria-valuenow={speed} aria-valuetext={speed.toFixed(2) + " 倍"}
        className="wb-audio-speed-slider" onKeyDown={trackKey}
        onPointerDown={e => {
          if (disabled || e.button !== 0) return;
          e.preventDefault(); e.currentTarget.focus({ preventScroll: true }); e.currentTarget.setPointerCapture(e.pointerId); trackPoint(e);
        }}
        onPointerMove={e => { if (!disabled && e.currentTarget.hasPointerCapture(e.pointerId)) trackPoint(e); }}
        onPointerUp={e => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          if (!disabled) trackPoint(e);
          e.currentTarget.releasePointerCapture(e.pointerId);
        }}>
        <span className="wb-audio-speed-track" aria-hidden="true">{speedAnchors.slice(1).map(rate => <span key={rate}/>)}</span>
        <i aria-hidden="true" style={{ left: position * 100 + "%" }}/>
      </div>{numeric("rate")}</div></div>
    <div className="wb-audio-speed-field"><span>时长</span><div className="wb-audio-speed-row">
      <div className="wb-audio-speed-duration"><output aria-label="原始时长">{duration.toFixed(1)} s</output><ArrowRight aria-hidden="true" size={17}/></div>{numeric("duration")}
    </div></div>
    <div className="wb-audio-speed-actions">
      {cancel && <button type="button" className="wb-audio-edit-cancel" disabled={busy} onClick={cancel}>取消</button>}
      <button type="button" className="wb-audio-speed-confirm" aria-label="确认" disabled={!canSave || speed === 1 || busy}
        title={speed === 1 ? "先调整速度，再确认" : undefined}
        onClick={confirm}>{busy ? "处理中…" : "确认"}</button>
    </div>
  </>;
}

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

function AudioSession({ media, title, tool, onRate, publish, onCancel }: Props) {
  const trimming = tool === "音频修剪";
  const url = workspaceURL("/media/" + encodeURIComponent(media));
  const source = useRef<HTMLAudioElement>(null), track = useRef<HTMLDivElement>(null);
  const exporting = useRef<AbortController | null>(null);
  const gesture = useRef<{ id: number; part: Part; offset: number } | null>(null);
  const [duration, setDuration] = useState(0), [end, setEnd] = useState(0), [start, setStart] = useState(0);
  const [head, setHead] = useState(0), [playing, setPlaying] = useState(false), [speed, setSpeed] = useState(1);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [waveError, setWaveError] = useState("");
  const rateListener = useRef(onRate);
  const span = end - start, actualLength = span / speed;
  const canSave = duration > 0 && Math.round(span * 1e6) >= 80_000 && span <= 300.05 &&
    Math.round(actualLength * 1e6) >= 80_000 && actualLength <= 300.05 && end <= 3600;

  useEffect(() => { rateListener.current = onRate; }, [onRate]);
  useEffect(() => { if (!trimming) rateListener.current?.(speed); }, [trimming, speed]);
  useEffect(() => () => { if (!trimming) rateListener.current?.(1); }, [trimming]);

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
    if (!canSave || (!trimming && speed === 1) || exporting.current) return;
    const controller = new AbortController();
    exporting.current = controller;
    source.current?.pause(); setBusy(true); setError("");
    try {
      const response = await fetch(workspaceURL("/api/assets/" + encodeURIComponent(media) + "/clip"), {
        method: "POST", credentials: "same-origin", signal: controller.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ output: "audio", preserveAudio: true, ...(trimming ? { start, end } : { speed }) }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || "音频处理失败，请重试");
      const file = new File([await response.blob()], title + (trimming ? " · 音频修剪" : "_" + speed + "x") + ".wav", { type: "audio/wav" });
      controller.signal.throwIfAborted();
      await publish(file, trimming ? undefined : speed);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "音频处理失败，请重试");
    } finally {
      if (exporting.current === controller) { exporting.current = null; setBusy(false); }
    }
  }
  const warning = error || (duration && !canSave ? "原片段和输出时长需在 0.08 秒至 5 分钟之间。" : waveError);
  return <section className="wb-audio-edit wb-trim-panel" aria-label={tool} aria-busy={busy} data-tool={trimming ? "trim" : "speed"}>
    <audio ref={source} src={url} preload={trimming ? "auto" : "metadata"} aria-label={title + " · 音频预听"} onPlay={() => setPlaying(true)}
      onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onError={() => setError("无法读取原音频")}
      onTimeUpdate={e => {
        const audio = e.currentTarget;
        if (!audio.paused && end > 0 && audio.currentTime >= end) { audio.pause(); audio.currentTime = end; }
        setHead(audio.currentTime);
      }} />
    {trimming ? <><div className="wb-audio-edit-track wb-trim-strip" role="group" aria-label="音频修剪时间轴" ref={track}
      onPointerDown={down} onPointerMove={move} onPointerUp={e => { if (gesture.current?.id === e.pointerId) { move(e); gesture.current = null; } }}
      onPointerCancel={() => { gesture.current = null; }} onLostPointerCapture={() => { gesture.current = null; }}>
      <Waveform media={media} fail={setWaveError} />
      <i className="wb-trim-shade" style={{ left: 0, width: percent(start) }} />
      <i className="wb-trim-shade" style={{ left: percent(end), right: 0 }} />
      <i className="wb-trim-span" style={{ left: percent(start), width: percent(span) }} />
      <span aria-label="选中时长" className="wb-trim-duration" style={{ right: "calc(" + percent(duration - end) + " + 10px)" }}>{span.toFixed(1)}s</span>
      {handle("start", start)}{handle("end", end)}{handle("head", head)}
    </div>
    <div className="wb-trim-controls">
      <button className="wb-trim-play" type="button" aria-label={playing ? "暂停" : "播放"} disabled={!duration || busy}
        onClick={() => { void play(); }}>{playing ? <Pause size={16}/> : <Play size={16}/>}</button>
      <span className="wb-trim-time">{videoClock(head)} <span>/ {videoClock(duration)}</span></span>
      {onCancel && <button className="wb-audio-edit-cancel" type="button" disabled={busy} onClick={onCancel}>取消</button>}
      <button className="wb-trim-confirm" type="button" aria-label="确认" disabled={!canSave || busy}
        onClick={() => { void confirm(); }}>{busy ? "处理中…" : "确认"}</button>
    </div></> : <SpeedSettings speed={speed} duration={duration} change={setSpeed} canSave={canSave} busy={busy} confirm={() => { void confirm(); }} cancel={onCancel}/>}
    {warning && <p role="alert" className="wb-audio-edit-warning">{warning}</p>}
  </section>;
}

export function AudioEditControls(props: Props) {
  return <AudioSession key={props.media + ":" + props.tool} {...props} />;
}
