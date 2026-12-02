import { readPose } from "./pose";
import { waitMedia } from "../../canvas-editor/workbench/FrameStudy";
import type { ToolFilm } from "@fumiao/web-compat/creative-tools";

export async function sampleFilm(
  media: string,
  film: ToolFilm,
  extend: boolean,
  signal: AbortSignal,
  grid = 2,
) {
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  try {
    const loading = waitMedia(video, "loadeddata", signal);
    video.src = "/media/" + encodeURIComponent(media);
    await loading;
    const cap = Math.min(
      1,
      (grid === 2 ? 768 : 400) / Math.max(video.videoWidth, video.videoHeight),
    );
    const w = Math.max(1, Math.round(video.videoWidth * cap)),
      h = Math.max(1, Math.round(video.videoHeight * cap));
    const canvas = document.createElement("canvas");
    canvas.width = w * grid;
    canvas.height = h * grid;
    const ctx = canvas.getContext("2d")!;
    const end = Math.min(video.duration, film.end || video.duration);
    const start = extend ? Math.max(0, end - 1.5) : film.start;
    if (!Number.isFinite(end) || end <= start)
      throw new Error("无法读取选定的视频片段");
    for (let i = 0; i < grid * grid; i++) {
      signal.throwIfAborted();
      const time = Math.min(
        start + ((end - start) * i) / (grid * grid - 1),
        Math.max(start, video.duration - 0.04),
      );
      if (Math.abs(video.currentTime - time) > 0.001) {
        const moved = waitMedia(video, "seeked", signal);
        video.currentTime = time;
        await moved;
      }
      ctx.drawImage(video, (i % grid) * w, Math.floor(i / grid) * h, w, h);
    }
    const blob = await new Promise<Blob | null>((r) =>
      canvas.toBlob(r, "image/jpeg", 0.92),
    );
    if (!blob) throw new Error("无法保存参考帧");
    return new File([blob], "视频关键帧.jpg", { type: "image/jpeg" });
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
  }
}

export async function poseStage(reply: string, media: string) {
  const video = document.createElement("video");
  const controller = new AbortController();
  try {
    const ready = waitMedia(video, "loadedmetadata", controller.signal);
    video.preload = "metadata";
    video.src = "/media/" + encodeURIComponent(media);
    await ready;
    return readPose(reply, video.duration);
  } finally {
    controller.abort();
    video.removeAttribute("src");
    video.load();
  }
}
