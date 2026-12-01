import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { useMediaPlayback } from "../../app/media-playback";
import { paintAudioPeaks, readAudioPeaks } from "./audio-waveform";
import "./AudioNodePreview.css";

type Props = { media: string; title: string; rate?: number };
const columns = 160;
const pending = new Set<() => void>();
let reading = 0;

function pump() {
  for (const start of pending) {
    if (reading >= 2) break;
    pending.delete(start);
    reading++;
    start();
  }
}

function audioClock(seconds: number) {
  const whole = Math.floor(seconds);
  return [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60]
    .map(part => String(part).padStart(2, "0")).join(":");
}

export function AudioNodePreview(props: Props) {
  return <AudioCard key={props.media} {...props}/>;
}

function AudioCard({ media, title, rate = 1 }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<HTMLAudioElement>(null);
  const [visible, setVisible] = useState(false);
  const [activated, setActivated] = useState(false);
  const [peaks, setPeaks] = useState<Float32Array>();
  const [duration, setDuration] = useState(0);
  const [head, setHead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [waveError, setWaveError] = useState(false);
  const [playError, setPlayError] = useState(false);
  const playback = useMediaPlayback(media);
  useEffect(() => {
    const audio = player.current;
    if (audio) {
      audio.defaultPlaybackRate = rate;
      audio.playbackRate = rate;
    }
  }, [rate, activated]);

  useEffect(() => {
    if (!host.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting);
      if (entry.isIntersecting) setActivated(true);
    });
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || peaks) return;
    const controller = new AbortController();
    const start = () => {
      const url = new URL(media, window.location.href);
      const id = decodeURIComponent(url.pathname.slice(url.pathname.lastIndexOf("/") + 1));
      void readAudioPeaks(id, controller.signal, columns).then(data => {
        if (!controller.signal.aborted) { setPeaks(data); setWaveError(false); }
      }).catch(() => {
        if (!controller.signal.aborted) setWaveError(true);
      }).finally(() => { reading--; pump(); });
    };
    pending.add(start);
    pump();
    return () => { pending.delete(start); controller.abort(); };
  }, [media, visible, peaks]);

  const fraction = duration ? Math.min(1, head / duration) : 0;
  useEffect(() => {
    if (canvas.current && peaks) paintAudioPeaks(canvas.current, peaks, "#c9cbd0", fraction);
  }, [peaks, fraction]);

  useEffect(() => {
    if (!activated || !player.current) return;
    const audio = player.current;
    function metadata() {
      if (Number.isFinite(audio.duration) && audio.duration > 0) setDuration(audio.duration);
    }
    audio.addEventListener("loadedmetadata", metadata);
    audio.addEventListener("durationchange", metadata);
    metadata();
    return () => {
      audio.removeEventListener("loadedmetadata", metadata);
      audio.removeEventListener("durationchange", metadata);
      audio.pause();
      if (!audio.isConnected) { audio.removeAttribute("src"); audio.load(); }
    };
  }, [activated]);

  async function toggle() {
    const audio = player.current;
    if (!audio) return;
    if (!audio.paused) { audio.pause(); return; }
    if (!audio.hasAttribute("src")) audio.src = playback.src;
    setActivated(true);
    setPlayError(false);
    try { await audio.play(); }
    catch (error) {
      if (player.current === audio && !(error instanceof DOMException && error.name === "AbortError") && !playback.onError)
        setPlayError(true);
    }
  }

  return <div ref={host} className="wb-audio-node-preview">
    <audio ref={player} src={activated ? playback.src : undefined} preload="metadata" aria-label={title}
      onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
      onLoadedMetadata={playback.onLoadedMetadata}
      onTimeUpdate={e => setHead(e.currentTarget.currentTime)}
      onError={e => { if (playback.onError) playback.onError(e); else setPlayError(true); }}/>
    <div className="wb-audio-node-controls">
      <div className="wb-audio-node-wave nodrag nowheel" onDoubleClick={e => e.stopPropagation()}>
        <canvas ref={canvas} width={columns * 2} height={72} aria-hidden="true"/>
        <span aria-hidden="true" style={{ left: fraction * 100 + "%" }}/>
        <input type="range" aria-label={title + " 播放进度"} min={0} max={duration || 1} step={0.01}
          disabled={!duration} value={Math.min(head, duration)} aria-valuetext={audioClock(head)}
          onKeyDown={e => { if (e.key !== "Escape") e.stopPropagation(); }} onChange={e => {
            if (player.current) player.current.currentTime = e.currentTarget.valueAsNumber;
            setHead(e.currentTarget.valueAsNumber);
          }}/>
      </div>
      <div className="wb-audio-node-footer"><time>{duration ? audioClock(duration) : "--:--:--"}</time>
        <button className="nodrag nowheel" type="button" aria-label={(playing ? "暂停 " : "播放 ") + title}
          onKeyDown={e => { if (e.key !== "Escape") e.stopPropagation(); }} onDoubleClick={e => e.stopPropagation()}
          onClick={() => { void toggle(); }}>{playing ? <Pause size={15}/> : <Play size={15}/>}</button>
      </div>
      {(playError || waveError) && <small role="status">{playError ? "无法播放音频" : "无法读取波形"}</small>}
    </div>
  </div>;
}
