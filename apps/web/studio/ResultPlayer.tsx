import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMediaPlayback } from "./AssetMedia";
import { Icon } from "./Icon";
import { fullscreenRoute, playerClock } from "./result-player";
import { mediaURL, type Job } from "./state";

/** Prefixed fullscreen: older iPadOS Safari, and the video-only player that
 *  iPhone Safari offers instead of element fullscreen. */
type WebKitDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type WebKitPlayer = HTMLDivElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};
type WebKitVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitSupportsFullscreen?: boolean;
  webkitDisplayingFullscreen?: boolean;
};

/** Runs a fullscreen call that may throw, return nothing or return a promise. */
function attempt(call: () => Promise<void> | void): Promise<void> {
  try {
    return Promise.resolve(call());
  } catch (error) {
    return Promise.reject(error as Error);
  }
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
  const [[muted, silent], setSound] = useState([false, false]);
  const [fullscreen, setFullscreen] = useState(false);
  const src = mediaURL(job.result!);
  const videoPlayback = useMediaPlayback(src);
  const subtitles = job.actual?.storyboard_export;

  /** Moves the bar and its thumb to the current position. */
  function paint() {
    const media = video.current!;
    const duration = Number.isFinite(media.duration) ? media.duration : 0;
    const slider = seek.current!;
    slider.max = String(duration || 1);
    slider.value = String(media.currentTime);
    slider.style.setProperty(
      "--progress",
      (duration ? (media.currentTime / duration) * 100 : 0) + "%",
    );
    return duration;
  }
  function update() {
    const media = video.current!;
    setPlayback([media.currentTime, paint(), !media.paused]);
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

  // timeupdate arrives about four times a second, which moves the bar of a
  // five-second clip in 5% jumps; while playing the bar follows every frame.
  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function follow() {
      paint();
      frame = requestAnimationFrame(follow);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  // Fullscreen can also end through Esc, the browser or WebKit's own video
  // player, whose play, seek and mute controls change the video meanwhile.
  useEffect(() => {
    const doc = document as WebKitDocument;
    const node = player.current!;
    const media = video.current!;
    const elementChange = () => {
      const element =
        doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
      setFullscreen(element === node);
      if (!element) fit();
    };
    const videoChange = (event: Event) => {
      setFullscreen(event.type === "webkitbeginfullscreen");
      update();
      sound();
    };
    document.addEventListener("fullscreenchange", elementChange);
    document.addEventListener("webkitfullscreenchange", elementChange);
    media.addEventListener("webkitbeginfullscreen", videoChange);
    media.addEventListener("webkitendfullscreen", videoChange);
    return () => {
      document.removeEventListener("fullscreenchange", elementChange);
      document.removeEventListener("webkitfullscreenchange", elementChange);
      media.removeEventListener("webkitbeginfullscreen", videoChange);
      media.removeEventListener("webkitendfullscreen", videoChange);
    };
  }, []);

  function toggle() {
    const media = video.current!;
    if (media.paused)
      void media.play().catch(() => notify("视频加载中，请稍后播放"));
    else media.pause();
  }
  function sound() {
    const media = video.current!;
    setSound([media.muted, media.muted || media.volume === 0]);
  }
  // Every request starts inside the click: one made after an await has lost
  // the user activation that fullscreen needs.
  function toggleFullscreen() {
    const doc = document as WebKitDocument;
    const node = player.current as WebKitPlayer;
    const media = video.current as WebKitVideo;
    const enterVideo = () => {
      try {
        media.webkitEnterFullscreen!();
        return true;
      } catch {
        return false;
      }
    };
    const refused = () => notify("请使用浏览器的全屏功能");
    switch (fullscreenRoute(doc, node, media)) {
      case "exit":
        void attempt(() => {
          if (media.webkitDisplayingFullscreen && media.webkitExitFullscreen)
            return media.webkitExitFullscreen();
          if (document.fullscreenElement) return document.exitFullscreen();
          return doc.webkitExitFullscreen?.();
        }).catch(refused);
        return;
      case "player":
        void attempt(() =>
          document.fullscreenEnabled && node.requestFullscreen
            ? node.requestFullscreen()
            : node.webkitRequestFullscreen?.(),
        ).catch(() => {
          const route = fullscreenRoute(doc, {}, media);
          if (route === "loading") notify("视频加载中，请稍后全屏");
          else if (route !== "video" || !enterVideo()) refused();
        });
        return;
      case "video":
        if (!enterVideo()) refused();
        return;
      case "loading":
        notify("视频加载中，请稍后全屏");
        return;
      default:
        refused();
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
        onVolumeChange={sound}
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
            <Icon name={playing ? "pause" : "play"} />
          </button>
          <span className="player-time">{playerClock(time, length)}</span>
          <span className="player-fill"></span>
          <div className="volume-control">
            <button
              className="player-mute"
              aria-label={muted ? "取消静音" : "静音"}
              onClick={() => {
                video.current!.muted = !video.current!.muted;
                sound();
              }}
            >
              <Icon name={silent ? "muted" : "volume"} />
            </button>
            <input
              type="range"
              min="0"
              max="1"
              step=".05"
              defaultValue="1"
              aria-label="视频音量"
              onInput={(event) => {
                video.current!.volume = Number(event.currentTarget.value);
                video.current!.muted = false;
                sound();
              }}
            />
          </div>
          <span className="player-quality">原画</span>
          <button
            className="player-fullscreen"
            aria-label={fullscreen ? "退出全屏" : "在浏览器中全屏显示"}
            onClick={toggleFullscreen}
          >
            <Icon name="fullscreen" />
          </button>
        </div>
      </div>
    </div>
  );
}
