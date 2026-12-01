import React, { memo, useEffect, useRef, useState } from "react";
import {
  canvasVideoThumbnails,
  type VideoThumbnailScheduler,
} from "./videoThumbnails";

export const PosterLoop = memo(function PosterLoop({ mediaId, title }: { mediaId: string; title: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    const sync = () => {
      if (visible && !document.hidden && !motion.matches) void video.play().catch(() => {});
      else video.pause();
    };
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    observer.observe(video);
    motion.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      video.pause();
    };
  }, [mediaId]);
  const url = "/media/" + encodeURIComponent(mediaId);
  return <video ref={ref} aria-label={title} src={url} poster={url + "?variant=poster"} muted loop playsInline preload="none" />;
});

export const VideoThumb = memo(function VideoThumb({
  mediaId,
  alt = "",
  className = "video-poster",
  placeholderClassName = "video-thumb-placeholder",
  placeholderStyle,
  scheduler = canvasVideoThumbnails,
  observeVisibility = true,
}: {
  mediaId: string;
  alt?: string;
  className?: string;
  placeholderClassName?: string;
  placeholderStyle?: React.CSSProperties;
  scheduler?: VideoThumbnailScheduler;
  observeVisibility?: boolean;
}) {
  const placeholderRef = useRef<HTMLSpanElement | null>(null);
  const [posterFailed, setPosterFailed] = useState(false);
  const [url, setUrl] = useState<string | null>(() => scheduler.peek(mediaId));
  const [visible, setVisible] = useState(
    () =>
      !observeVisibility ||
      typeof IntersectionObserver === "undefined" ||
      scheduler.peek(mediaId) !== null,
  );

  // Sync immediately when mediaId or scheduler changes.
  useEffect(() => {
    setPosterFailed(false);
    const cached = scheduler.peek(mediaId);
    setUrl(cached);
    if (
      cached !== null ||
      !observeVisibility ||
      typeof IntersectionObserver === "undefined"
    ) {
      setVisible(true);
    }
  }, [mediaId, scheduler, observeVisibility]);

  // Only observe intersection while waiting for client-side fallback extraction.
  useEffect(() => {
    if (
      !posterFailed ||
      !observeVisibility ||
      url !== null ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }
    const target = placeholderRef.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setVisible(entry.isIntersecting);
      },
      { rootMargin: "120px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [posterFailed, observeVisibility, url, mediaId]);

  const shouldSubscribe = posterFailed && (visible || url !== null);
  useEffect(() => {
    if (!shouldSubscribe) return;
    const getPriority = () => {
      const el = placeholderRef.current;
      if (!el || typeof window === "undefined") return 1e9;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2 - window.innerWidth / 2;
      const cy = rect.top + rect.height / 2 - window.innerHeight / 2;
      return cx * cx + cy * cy;
    };
    return scheduler.subscribe(mediaId, getPriority, (next) => {
      setUrl(next);
    });
  }, [mediaId, scheduler, shouldSubscribe]);

  // F038: Prefer server-side derived poster JPEG; falls back automatically to client frame extraction
  // if the server returns video/* (derivative still pending) or errors.
  if (!posterFailed) {
    return (
      <img
        className={className}
        src={`/media/${mediaId}?variant=poster`}
        alt={alt}
        draggable={false}
        loading="lazy"
        decoding="async"
        onError={() => setPosterFailed(true)}
      />
    );
  }

  if (url) {
    return (
      <img
        className={className}
        src={url}
        alt={alt}
        draggable={false}
        decoding="async"
      />
    );
  }
  return (
    <span
      ref={placeholderRef}
      className={placeholderClassName}
      style={placeholderStyle}
      aria-hidden="true"
    />
  );
});
