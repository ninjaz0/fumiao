import { useLayoutEffect, useRef, useState } from "react";
import { useMediaPlayback } from "./AssetMedia";
import { Icon } from "./Icon";
import { mediaURL, type Job } from "./state";

function timestamp(value: number) {
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
}

export function ResultPlayer({
  job,
  notify,
}: {
  job: Job;
  notify: (message: string) => void;
}) {
  const player = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const seek = useRef<HTMLInputElement>(null);
  const [[time, length, playing], setPlayback] = useState<
    [number, number, boolean]
  >([0, 0, false]);
  const [sound, setSound] = useState({ muted: false, volume: 1 });
  const lastVolume = useRef(1);
  const silent = sound.muted || sound.volume === 0;
  const [fullscreenActive, setFullscreenActive] = useState(false);
  const src = mediaURL(job.result!);
  const videoPlayback = useMediaPlayback(src);
  const subtitles = job.actual?.storyboard_export;

  function update() {
    const media = video.current!;
    const duration = Number.isFinite(media.duration) ? media.duration : 0;
    const slider = seek.current!;
    slider.max = String(duration || 1);
    slider.value = String(media.currentTime);
    slider.style.setProperty(
      "--progress",
      (duration ? (media.currentTime / duration) * 100 : 0) + "%",
    );
    setPlayback([media.currentTime, duration, !media.paused]);
  }
  function fit() {
    const node = player.current!;
    const media = video.current!;
    const stage = node.parentElement!.getBoundingClientRect();
    const ratio =
      (media.videoWidth || Number(job.width)) /
      (media.videoHeight || Number(job.height));
    const limit = parseFloat(getComputedStyle(node).maxHeight);
    const height = Math.min(
      stage.height,
      Number.isFinite(limit) ? limit : stage.height,
    );
    const width = Math.min(stage.width, height * ratio);
    if (!Number.isFinite(width) || width <= 0) return;
    node.style.width = width + "px";
    node.style.height = width / ratio + "px";
  }
  useLayoutEffect(() => {
    fit();
    update();
    const observer = new ResizeObserver(fit);
    observer.observe(player.current!.parentElement!);
    return () => observer.disconnect();
  }, [job.width, job.height]);
  useLayoutEffect(() => {
    const sync = () => setFullscreenActive(document.fullscreenElement === player.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  function toggle() {
    const media = video.current!;
    if (media.paused)
      void media.play().catch(() => notify("视频加载中，请稍后播放"));
    else media.pause();
  }
  function syncSound() {
    const media = video.current!;
    if (media.volume > 0) lastVolume.current = media.volume;
    setSound({ muted: media.muted, volume: media.volume });
  }
  function toggleMute() {
    const media = video.current!;
    if (media.volume === 0) {
      media.volume = lastVolume.current;
      media.muted = false;
    } else media.muted = !media.muted;
  }
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await player.current!.requestFullscreen();
    } catch {
      notify("请使用浏览器的全屏功能");
    }
  }

  return (
    <div
      className={`player${playing ? " is-playing" : ""}`}
      data-src={src}
      data-width={job.width ?? "null"}
      data-height={job.height ?? "null"}
      data-wired="1"
      ref={player}
    >
      <video
        className="detail-video"
        playsInline
        preload="auto"
        {...videoPlayback}
        aria-label="视频"
        ref={video}
        onClick={toggle}
        onTimeUpdate={update}
        onLoadedMetadata={(event) => {
          videoPlayback.onLoadedMetadata(event);
          update();
          fit();
        }}
        onPlay={update}
        onPause={update}
        onVolumeChange={syncSound}
      >
        {job.model === "storyboard" &&
          subtitles &&
          /^[a-f0-9]{32}$/.test(subtitles) && (
            <track
              kind="captions"
              label="旁白字幕"
              srcLang="zh"
              src={`/api/storyboard-exports/${subtitles}/subtitles?format=vtt`}
              default
            />
          )}
      </video>
      <div className="player-controls">
        <input
          className="seek-slider"
          type="range"
          min="0"
          max="1"
          step="0.01"
          defaultValue="0"
          aria-label="调整视频的播放进度"
          disabled={!length}
          aria-valuetext={`${timestamp(time)} / ${timestamp(length)}`}
          ref={seek}
          onInput={(event) => {
            video.current!.currentTime = Number(event.currentTarget.value);
            update();
          }}
        />
        <div className="player-bottom">
          <button
            className="player-toggle"
            aria-label={playing ? "暂停" : "播放"}
            onClick={toggle}
          >
            <Icon key={String(playing)} name={playing ? "pause" : "play"} className="fm-icon-swap" />
          </button>
          <span className="player-time fm-number">
            {timestamp(time) + " / " + timestamp(length)}
          </span>
          <span className="player-fill"></span>
          <div className="volume-control">
            <button
              className="player-mute"
              aria-label={silent ? "取消静音" : "静音"}
              onClick={toggleMute}
            >
              <Icon key={String(silent)} name={silent ? "muted" : "volume"} className="fm-icon-swap" />
            </button>
            <input
              type="range"
              min="0"
              max="1"
              step=".05"
              value={sound.muted ? 0 : sound.volume}
              aria-label="视频音量"
              onChange={(event) => {
                video.current!.volume = Number(event.currentTarget.value);
                video.current!.muted = false;
                syncSound();
              }}
            />
          </div>
          <span className="player-quality">原画</span>
          <button
            className="player-fullscreen"
            aria-label={fullscreenActive ? "退出全屏" : "在浏览器中全屏显示"}
            onClick={fullscreen}
          >
            <Icon key={String(fullscreenActive)} name={fullscreenActive ? "exitFullscreen" : "fullscreen"} className="fm-icon-swap" />
          </button>
        </div>
      </div>
    </div>
  );
}
