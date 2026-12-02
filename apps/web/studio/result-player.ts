/** HTMLMediaElement.HAVE_METADATA: duration and dimensions are known. */
const haveMetadata = 1;

type FullscreenDocument = {
  fullscreenEnabled?: boolean;
  fullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
};
type FullscreenPlayer = {
  requestFullscreen?: unknown;
  webkitRequestFullscreen?: unknown;
};
type FullscreenVideo = {
  readyState: number;
  error: unknown;
  webkitEnterFullscreen?: unknown;
  webkitSupportsFullscreen?: boolean;
  webkitDisplayingFullscreen?: boolean;
};

export type FullscreenRoute =
  | "exit"
  | "player"
  | "video"
  | "loading"
  | "unavailable";

/**
 * What the player's fullscreen button does. The whole player, with its own
 * controls and captions, goes fullscreen wherever the page may. iPhone Safari
 * has no element fullscreen, only WebKit's own player for the <video>; before
 * the video's metadata has loaded that player opens on a frame it cannot play
 * (or throws), so the button waits for it instead.
 */
export function fullscreenRoute(
  doc: FullscreenDocument,
  player: FullscreenPlayer,
  video: FullscreenVideo,
): FullscreenRoute {
  if (
    doc.fullscreenElement ||
    doc.webkitFullscreenElement ||
    video.webkitDisplayingFullscreen
  )
    return "exit";
  if (
    (doc.fullscreenEnabled && typeof player.requestFullscreen === "function") ||
    (doc.webkitFullscreenEnabled &&
      typeof player.webkitRequestFullscreen === "function")
  )
    return "player";
  if (typeof video.webkitEnterFullscreen !== "function") return "unavailable";
  if (video.readyState < haveMetadata || video.error) return "loading";
  return video.webkitSupportsFullscreen === false ? "unavailable" : "video";
}

/**
 * "00:05 / 00:12". Videos of an hour or more show hours on both sides, so the
 * label keeps one length from the first frame to the last.
 */
export function playerClock(time: number, duration: number) {
  const hours = duration >= 3600;
  const pad = (value: number) => String(value).padStart(2, "0");
  const format = (value: number) => {
    const seconds = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
    return hours
      ? `${Math.floor(seconds / 3600)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`
      : `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
  };
  return `${format(time)} / ${format(duration)}`;
}
