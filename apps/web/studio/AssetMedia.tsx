import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type PointerEvent,
  type SyntheticEvent,
} from "react";
import { reducedMotion } from "../app/motion";
import { Icon } from "./Icon";
import { mediaURL, type Asset } from "./state";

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

function directMediaURL(source: string) {
  return source + (source.includes("?") ? "&" : "?") + "delivery=direct";
}

export function MediaImage({
  id,
  variant,
  onError,
  ...props
}: Omit<ComponentProps<"img">, "src"> & {
  id: string;
  variant?: "poster" | "thumb";
}) {
  const source = mediaURL(id) + (variant ? "?variant=" + variant : "");
  const [fallback, setFallback] = useState<string>();
  return (
    <img
      {...props}
      src={fallback === source ? source : directMediaURL(source)}
      onError={(event) => {
        if (fallback !== source) setFallback(source);
        else onError?.(event);
      }}
    />
  );
}

export function useMediaPlayback(source: string, fragment = "") {
  const [fallback, setFallback] = useState<string>();
  const resume = useRef<{ source: string; time: number; play: boolean }>(undefined);
  const direct = fallback !== source;
  return {
    src: (direct ? directMediaURL(source) : source) + fragment,
    onError: direct
      ? ({ currentTarget: media }: SyntheticEvent<HTMLMediaElement>) => {
          resume.current = {
            source,
            time: media.currentTime,
            play: !media.paused && !media.ended,
          };
          setFallback(source);
        }
      : undefined,
    onLoadedMetadata: ({ currentTarget: media }: SyntheticEvent<HTMLMediaElement>) => {
      const retry = resume.current;
      if (!retry || retry.source !== source) return;
      resume.current = undefined;
      if (retry.time > 0) media.currentTime = Math.min(retry.time, media.duration);
      if (retry.play) void media.play().catch(() => {});
    },
  };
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
    <span className="asset-video-cover">
      {state !== "loaded" && (
        <span className="placeholder-media" aria-hidden="true">
          <Icon name="film" />
        </span>
      )}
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
    controllerRef.current = createHoverDelayController(() => setHovering(true));
  }
  useEffect(() => {
    const controller = controllerRef.current!;
    if (!enabled) controller.cancel();
    return () => controller.cancel();
  }, [enabled]);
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
