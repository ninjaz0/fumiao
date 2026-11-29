import { useEffect, useRef } from "react";
import { waitMedia } from "./FrameStudy";

export function videoClock(time: number) {
  const seconds = Math.max(0, Math.floor(time));
  return String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
}

export function videoTimeKey(key: string, shift: boolean, value: number, min: number, max: number) {
  const step = shift ? 1 : 0.01;
  switch (key) {
    case "ArrowRight": case "ArrowUp": return value + step;
    case "ArrowLeft": case "ArrowDown": return value - step;
    case "PageUp": return value + 0.1;
    case "PageDown": return value - 0.1;
    case "Home": return min;
    case "End": return max;
    default: return undefined;
  }
}

export function VideoFilmstrip({ url, className, onError }: {
  url: string; className: string; onError(message: string): void;
}) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    const decoder = document.createElement("video");
    decoder.preload = "auto";
    decoder.muted = true;
    decoder.playsInline = true;
    onError("");
    async function thumbnails() {
      const loaded = waitMedia(decoder, "loadeddata", controller.signal);
      decoder.src = url;
      await loaded;
      if (!Number.isFinite(decoder.duration) || !decoder.videoWidth || !decoder.videoHeight)
        throw new Error("无法读取视频缩略图");
      const frames = row.current?.querySelectorAll("canvas");
      if (!frames) return;
      for (const [index, frame] of Array.from(frames).entries()) {
        const sought = waitMedia(decoder, "seeked", controller.signal);
        decoder.currentTime = decoder.duration * (index + 0.5) / frames.length;
        await sought;
        controller.signal.throwIfAborted();
        const ctx = frame.getContext("2d");
        if (!ctx) throw new Error("无法绘制视频缩略图");
        const scale = Math.max(frame.width / decoder.videoWidth, frame.height / decoder.videoHeight);
        const width = decoder.videoWidth * scale, height = decoder.videoHeight * scale;
        ctx.drawImage(decoder, (frame.width - width) / 2, (frame.height - height) / 2, width, height);
      }
    }
    const release = () => {
      decoder.removeAttribute("src");
      decoder.load();
    };
    void thumbnails().catch(cause => {
      if (!controller.signal.aborted) onError(cause instanceof Error ? cause.message : "无法读取视频缩略图");
    }).finally(release);
    return () => controller.abort();
  }, [url, onError]);
  return <div ref={row} className={className} aria-hidden="true">
    {Array.from({ length: 9 }, (_, i) => <canvas key={i} width={120} height={80} />)}
  </div>;
}
