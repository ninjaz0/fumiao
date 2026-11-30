import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Camera, Maximize, Minimize, Pause, Play, Volume2, VolumeX, X } from "lucide-react";
import { workspaceURL } from "../api";
import { waitMedia } from "./FrameStudy";
import { png } from "./raster-edit";
import { videoClock, VideoFilmstrip, videoTimeKey } from "./VideoFilmstrip";
import "./video-frame-capture.css";

type Frame = { file: File; time: number };
type SelectedFrame = Frame & { id: string; thumbnail: string };
type Props = {
  media: string;
  title: string;
  publish(frames: ReadonlyArray<Frame>, size: { width: number; height: number }): Promise<void>;
};

export function VideoFrameCapture(props: Props) {
  return <CaptureSession key={props.media} {...props}/>;
}

function CaptureSession({ media, title, publish }: Props) {
  const source = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const session = useRef<AbortController | null>(null);
  const working = useRef<"capture" | "publish" | null>(null);
  const freezing = useRef(false);
  const deferredSeek = useRef<number | null>(null);
  const url = workspaceURL("/media/" + encodeURIComponent(media));
  const [size, setSize] = useState({ width: 16, height: 9 });
  const [duration, setDuration] = useState(0);
  const [head, setHead] = useState(0);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState<"capture" | "publish" | null>(null);
  const [frames, setFrames] = useState<SelectedFrame[]>([]);
  const [error, setError] = useState("");
  const [filmError, setFilmError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    session.current = controller;
    const video = source.current;
    if (video && video.readyState >= HTMLMediaElement.HAVE_METADATA) loaded(video);
    const onFull = () => setFull(document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", onFull);
    return () => {
      controller.abort();
      document.removeEventListener("fullscreenchange", onFull);
      video?.pause();
      if (video && !video.isConnected) {
        video.removeAttribute("src");
        video.load();
      }
    };
  }, []);

  useEffect(() => {
    const video = source.current;
    if (!playing || !video) return;
    let paint: number;
    function update() {
      if (!video || video.paused) return;
      setHead(video.currentTime);
      paint = requestAnimationFrame(update);
    }
    paint = requestAnimationFrame(update);
    return () => cancelAnimationFrame(paint);
  }, [playing]);

  function loaded(video: HTMLVideoElement) {
    if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration) || video.duration <= 0) {
      setReady(false);
      setError("无法读取视频画面或时长");
      return;
    }
    setSize({ width: video.videoWidth, height: video.videoHeight });
    setDuration(video.duration);
    setReady(video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA);
  }
  function seek(value: number) {
    const video = source.current;
    if (!video || !duration || working.current === "publish") return;
    video.pause();
    const time = Math.max(0, Math.min(duration, value));
    setHead(time);
    if (freezing.current) deferredSeek.current = time;
    else video.currentTime = time;
  }
  function keys(e: KeyboardEvent<HTMLInputElement>) {
    const next = videoTimeKey(e.key, e.shiftKey, e.currentTarget.valueAsNumber, 0, duration);
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    seek(next >= duration ? duration : Math.round(next * 100) / 100);
  }
  async function play() {
    const video = source.current;
    if (!video || !duration || working.current) return;
    if (!video.paused) { video.pause(); return; }
    if (video.ended || video.currentTime >= duration) video.currentTime = 0;
    try {
      await video.play();
    } catch (cause) {
      if (!session.current?.signal.aborted && !(cause instanceof DOMException && cause.name === "AbortError"))
        setError("无法播放视频");
    }
  }
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (stage.current?.requestFullscreen) await stage.current.requestFullscreen();
      else {
        const player = source.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
        if (!player?.webkitEnterFullscreen) throw new Error("当前浏览器不支持全屏播放");
        player.webkitEnterFullscreen();
      }
    } catch (cause) {
      if (!session.current?.signal.aborted) setError(cause instanceof Error ? cause.message : "无法进入全屏");
    }
  }
  async function capture() {
    const video = source.current, signal = session.current?.signal;
    if (!video || !signal || !ready || working.current) return;
    working.current = "capture";
    freezing.current = true;
    setBusy("capture");
    setError("");
    video.pause();
    const canvas = document.createElement("canvas");
    const releaseFrame = () => {
      freezing.current = false;
      const next = deferredSeek.current;
      deferredSeek.current = null;
      if (!signal.aborted && next !== null) { video.currentTime = next; setHead(next); }
    };
    try {
      if (video.seeking) await waitMedia(video, "seeked", signal);
      signal.throwIfAborted();
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) throw new Error("画面加载中，请稍后截取");
      const time = video.currentTime;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("当前浏览器无法截取画面");
      ctx.drawImage(video, 0, 0);
      releaseFrame();
      const thumb = document.createElement("canvas");
      const scale = Math.min(1, 96 / Math.max(canvas.width, canvas.height));
      thumb.width = Math.max(1, Math.round(canvas.width * scale));
      thumb.height = Math.max(1, Math.round(canvas.height * scale));
      const thumbContext = thumb.getContext("2d");
      if (!thumbContext) throw new Error("当前浏览器无法生成缩略图");
      thumbContext.drawImage(canvas, 0, 0, thumb.width, thumb.height);
      const thumbnail = thumb.toDataURL("image/jpeg", 0.85);
      const blob = await png(canvas);
      signal.throwIfAborted();
      const file = new File([blob], title + " · " + time.toFixed(2) + "s.png", { type: "image/png" });
      const frame = { id: crypto.randomUUID(), time, file, thumbnail };
      setFrames(current => [...current, frame]);
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : "截帧失败，请重试");
    } finally {
      canvas.width = canvas.height = 0;
      if (freezing.current) releaseFrame();
      if (!signal.aborted) { working.current = null; setBusy(null); }
    }
  }
  async function finish() {
    const signal = session.current?.signal;
    if (!signal || !frames.length || working.current) return;
    working.current = "publish";
    setBusy("publish");
    setError("");
    source.current?.pause();
    try {
      await publish(frames.map(({ file, time }) => ({ file, time })), size);
      if (!signal.aborted) setFrames([]);
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : "截帧保存失败，请重试");
    } finally {
      if (!signal.aborted) { working.current = null; setBusy(null); }
    }
  }
  return <div className="wb-video-capture">
    <div className="wb-capture-stage" ref={stage} style={{ "--capture-aspect": size.width / size.height } as CSSProperties}>
      <video className="wb-capture-source" ref={source} src={url} playsInline preload="auto" muted={muted}
        aria-label={title + " · 截帧预览"} onLoadedMetadata={e => loaded(e.currentTarget)}
        onLoadedData={e => loaded(e.currentTarget)} onCanPlay={e => loaded(e.currentTarget)}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onTimeUpdate={e => {
          if (e.currentTarget.paused && deferredSeek.current === null) setHead(e.currentTarget.currentTime);
        }}
        onError={() => { setReady(false); setError("无法读取源视频"); }} />
      <div className="wb-capture-preview-tools">
        <button type="button" aria-label={muted ? "取消静音" : "静音"} aria-pressed={muted} onClick={() => setMuted(!muted)}>
          {muted ? <VolumeX size={15}/> : <Volume2 size={15}/>}
        </button>
        <button type="button" aria-label={full ? "退出全屏" : "全屏"} onClick={() => { void fullscreen(); }}>
          {full ? <Minimize size={15}/> : <Maximize size={15}/>}
        </button>
      </div>
    </div>
    <div className="wb-capture-panel" aria-busy={!!busy}>
      <div className="wb-capture-strip" role="group" aria-label="截帧时间轴">
        <VideoFilmstrip url={url} className="wb-capture-film" onError={setFilmError}/>
        <i className="wb-capture-playhead" style={{ left: (duration ? head / duration * 100 : 0) + "%" }} />
        <input type="range" min={0} max={duration || 1} step="any" value={head} aria-label="播放头"
          aria-valuetext={head.toFixed(2) + " 秒"} disabled={!duration || busy === "publish"}
          onPointerDown={() => source.current?.pause()} onChange={e => seek(e.currentTarget.valueAsNumber)} onKeyDown={keys}/>
      </div>
      <div className="wb-capture-footer">
        <div className="wb-capture-playback">
          <button className="wb-capture-play" type="button" aria-label={playing ? "暂停" : "播放"}
            disabled={!duration || !!busy} onClick={() => { void play(); }}>{playing ? <Pause size={16}/> : <Play size={16}/>}</button>
          <span>{videoClock(head)} <span>/ {videoClock(duration)}</span></span>
        </div>
        <div className="wb-capture-actions">
          {frames.length > 0 && <div className="wb-capture-shots" role="list" aria-label="已截取的帧">
            {frames.map((shot, index) => <div key={shot.id} role="listitem">
              <button type="button" className="wb-capture-thumb" aria-label={"跳至第 " + (index + 1) + " 帧"} title={shot.time.toFixed(2) + " 秒"}
                disabled={!!busy} onClick={() => seek(shot.time)}><img src={shot.thumbnail} alt=""/></button>
              <button type="button" className="wb-capture-remove" aria-label={"移除第 " + (index + 1) + " 帧"} disabled={!!busy}
                onClick={() => setFrames(current => current.filter(f => f.id !== shot.id))}><X size={10}/></button>
            </div>)}
          </div>}
          <button type="button" className="wb-capture-add" aria-label="截取帧" disabled={!ready || !!busy}
            onClick={() => { void capture(); }}><Camera size={17}/>{!frames.length && <span>截取帧</span>}</button>
        </div>
        <button type="button" className="wb-capture-confirm" aria-label="确认" disabled={!frames.length || !!busy}
          onClick={() => { void finish(); }}>{busy === "publish" ? "保存中…" : "确认"}</button>
      </div>
    </div>
    {(error || filmError) && <p role="alert" className="wb-capture-error">{error || filmError}</p>}
  </div>;
}
