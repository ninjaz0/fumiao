import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type PointerEvent,
} from "react";
import { directMediaURL, useMediaPlayback } from "../app/media-playback";
import { reducedMotion, reducedMotionQuery } from "../app/motion";
import { Icon } from "./Icon";
import { mediaURL, type Asset } from "./state";

export { useMediaPlayback };

export function useCardClasses(
  saved: boolean,
  selected = false,
  highlight = false,
  avUpload = false,
  referenceAdded = false,
) {
  const card = useRef<HTMLElement>(null);
  const initialSaved = useRef(saved);
  const lastSaved = useRef(saved);
  const className = avUpload
    ? "asset-card"
    : `asset-card ${initialSaved.current ? "is-favorite" : ""}`;
  useLayoutEffect(() => {
    const element = card.current!;
    if (!avUpload || saved !== lastSaved.current)
      element.classList.toggle("is-favorite", saved);
    lastSaved.current = saved;
    element.classList.toggle("is-selected", selected);
    element.classList.toggle("new-result", highlight);
    element.classList.toggle("is-reference-added", referenceAdded);
  }, [saved, selected, highlight, avUpload, referenceAdded]);
  return { ref: card, className };
}

export function Favorite({
  id,
  saved,
  change,
  detail = false,
}: {
  id: string;
  saved: boolean;
  change: (id: string, saved: boolean) => void;
  detail?: boolean;
}) {
  const label = saved ? "取消收藏" : "收藏";
  const initialSaved = useRef(saved);
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    button.current!.classList.toggle("is-favorite", saved);
  }, [saved]);
  return (
    <button
      ref={button}
      className={`favorite-button ${initialSaved.current ? "is-favorite" : ""} ${detail ? "detail-favorite" : ""}`}
      data-act="favorite"
      data-key={id}
      aria-label={label}
      aria-pressed={saved}
      title={label}
      onClick={() => change(id, !saved)}
    >
      <Icon name="star" />
      {detail && <span>{saved ? "已收藏" : "收藏"}</span>}
    </button>
  );
}

export function Download({
  id,
  filename,
  detail = false,
}: {
  id: string;
  filename?: string;
  detail?: boolean;
}) {
  return (
    <a
      className={detail ? "download-action" : undefined}
      href={mediaURL(id) + "?download=true"}
      download={filename || true}
      title={detail ? undefined : "下载"}
    >
      <Icon name="download" />
      {detail && "下载"}
    </a>
  );
}

/** Marks an image loaded before paint when it is already cached, so only media
 *  that actually arrives over the network fades in (see .fm-media-fade). */
export function useMediaFade<T extends HTMLImageElement | HTMLVideoElement>() {
  const media = useRef<T>(null);
  useLayoutEffect(() => {
    const element = media.current;
    if (!element) return;
    const ready =
      element instanceof HTMLImageElement
        ? element.complete && element.naturalWidth > 0
        : element.readyState >= 2;
    if (ready) element.dataset.loaded = "";
  }, []);
  return media;
}

export function MediaImage({
  id,
  variant,
  onError,
  onLoad,
  className,
  ...props
}: Omit<ComponentProps<"img">, "src"> & {
  id: string;
  variant?: "poster" | "thumb";
}) {
  const source = mediaURL(id) + (variant ? "?variant=" + variant : "");
  const [fallback, setFallback] = useState<string>();
  const image = useMediaFade<HTMLImageElement>();
  return (
    <img
      {...props}
      ref={image}
      className={className ? className + " fm-media-fade" : "fm-media-fade"}
      src={fallback === source ? source : directMediaURL(source)}
      onLoad={(event) => {
        event.currentTarget.dataset.loaded = "";
        onLoad?.(event);
      }}
      onError={(event) => {
        if (fallback !== source) setFallback(source);
        else {
          // Leave the failed image visible so the browser's broken-image cue shows.
          event.currentTarget.dataset.loaded = "";
          onError?.(event);
        }
      }}
    />
  );
}

export function MediaAudio({
  id,
  ...props
}: Omit<ComponentProps<"audio">, "src" | "onError" | "onLoadedMetadata"> & {
  id: string;
}) {
  const playback = useMediaPlayback(mediaURL(id));
  return <audio {...props} {...playback} />;
}

function VideoPoster({ id }: { id: string }) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  const [retries, setRetries] = useState(0);
  useEffect(() => {
    if (state !== "failed" || retries === 2) return;
    const timer = window.setTimeout(() => {
      setRetries(retries + 1);
      setState("loading");
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [state, retries]);

  return (
    <span className="asset-video-cover" data-poster={state}>
      {/* Stays under the poster so the poster dissolves over it on arrival. */}
      <span className="placeholder-media" aria-hidden="true">
        <Icon name="film" />
      </span>
      {state !== "failed" && (
        <MediaImage
          id={id}
          variant="poster"
          loading="lazy"
          decoding="async"
          alt=""
          onLoad={() => setState("loaded")}
          onError={() => setState("failed")}
        />
      )}
    </span>
  );
}

function HoverVideo({ id, loop }: { id: string; loop: boolean }) {
  const playback = useMediaPlayback(mediaURL(id), "#t=0.05");
  return (
    <video
      {...playback}
      className="asset-video-hover"
      autoPlay
      muted
      loop={loop}
      playsInline
      aria-hidden="true"
      ref={(video) => video?.setAttribute("muted", "")}
      onPlaying={({ currentTarget }) => currentTarget.classList.add("is-playing")}
      onError={(event) => {
        event.currentTarget.classList.remove("is-playing");
        playback.onError?.(event);
      }}
    />
  );
}

export function VideoCardPreview({
  id,
  active = false,
  loop = false,
}: {
  id: string;
  active?: boolean;
  loop?: boolean;
}) {
  return (
    <>
      <VideoPoster key={id} id={id} />
      {active && <HoverVideo key={"hover:" + id} id={id} loop={loop} />}
    </>
  );
}

export const HOVER_VIDEO_DELAY_MS = 300;

export function createHoverDelayController(
  onActivate: () => void,
  delayMs = HOVER_VIDEO_DELAY_MS,
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  return {
    enter() {
      cancel();
      timer = setTimeout(() => {
        timer = null;
        onActivate();
      }, delayMs);
    },
    leave: cancel,
    cancel,
  };
}

export function useHoverVideo(enabled: boolean) {
  const [hovering, setHovering] = useState(false);
  const controllerRef = useRef<ReturnType<typeof createHoverDelayController> | null>(
    null,
  );
  if (!controllerRef.current) {
    controllerRef.current = createHoverDelayController(() => {
      if (!document.hidden && !reducedMotion()) setHovering(true);
    });
  }
  useEffect(() => {
    const controller = controllerRef.current!;
    if (!enabled) {
      controller.cancel();
      setHovering(false);
    }
    return () => controller.cancel();
  }, [enabled]);
  useEffect(() => {
    if (!hovering) return;
    const preference = matchMedia(reducedMotionQuery);
    const stop = () => {
      if (document.hidden || preference.matches) setHovering(false);
    };
    stop();
    preference.addEventListener("change", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      preference.removeEventListener("change", stop);
      document.removeEventListener("visibilitychange", stop);
    };
  }, [hovering]);
  return {
    active: enabled && hovering,
    onPointerEnter: (event: PointerEvent<HTMLButtonElement>) => {
      if (enabled && event.pointerType === "mouse" && !reducedMotion())
        controllerRef.current!.enter();
    },
    onPointerLeave: () => {
      controllerRef.current!.leave();
      setHovering(false);
    },
  };
}

function ReferenceVideo({ id }: { id: string }) {
  const playback = useMediaPlayback(mediaURL(id), "#t=0.1");
  return <video {...playback} preload="metadata" controls playsInline />;
}

export function ReferenceMedia({
  id,
  kind,
  controls = false,
}: {
  id: string;
  kind: Asset["kind"];
  controls?: boolean;
}) {
  if (kind === "ref_video")
    return controls ? (
      <ReferenceVideo id={id} />
    ) : (
      <VideoPoster key={id} id={id} />
    );
  if (kind === "ref_audio")
    return controls ? (
      <MediaAudio id={id} controls />
    ) : (
      <span className="h3-audio-thumb">
        <Icon name="voice" />
      </span>
    );
  return (
    <MediaImage
      id={id}
      variant={controls ? undefined : "thumb"}
      loading={controls ? undefined : "lazy"}
      alt=""
    />
  );
}
