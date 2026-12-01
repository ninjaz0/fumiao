import {
  useRef,
  useState,
  type ComponentProps,
  type SyntheticEvent,
} from "react";
import { directMediaURL } from "@fumiao/web-compat/media-url";

export { directMediaURL };

export function useMediaPlayback(source: string, fragment = "") {
  const [fallback, setFallback] = useState<string>();
  const resume = useRef<{ source: string; time: number; play: boolean }>(
    undefined,
  );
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
    onLoadedMetadata: ({
      currentTarget: media,
    }: SyntheticEvent<HTMLMediaElement>) => {
      const retry = resume.current;
      if (!retry || retry.source !== source) return;
      resume.current = undefined;
      if (retry.time > 0) {
        media.currentTime = Number.isFinite(media.duration)
          ? Math.min(retry.time, media.duration)
          : retry.time;
      }
      if (retry.play) void media.play().catch(() => {});
    },
  };
}

export function DirectVideo({
  source,
  fragment = "",
  onError,
  onLoadedMetadata,
  ...props
}: Omit<ComponentProps<"video">, "src"> & {
  source: string;
  fragment?: string;
}) {
  const playback = useMediaPlayback(source, fragment);
  return (
    <video
      {...props}
      src={playback.src}
      onError={(event) => {
        if (playback.onError) playback.onError(event);
        else onError?.(event);
      }}
      onLoadedMetadata={(event) => {
        playback.onLoadedMetadata(event);
        onLoadedMetadata?.(event);
      }}
    />
  );
}

export function DirectAudio({
  source,
  fragment = "",
  onError,
  onLoadedMetadata,
  ...props
}: Omit<ComponentProps<"audio">, "src"> & {
  source: string;
  fragment?: string;
}) {
  const playback = useMediaPlayback(source, fragment);
  return (
    <audio
      {...props}
      src={playback.src}
      onError={(event) => {
        if (playback.onError) playback.onError(event);
        else onError?.(event);
      }}
      onLoadedMetadata={(event) => {
        playback.onLoadedMetadata(event);
        onLoadedMetadata?.(event);
      }}
    />
  );
}
