import { openSceneDetector } from "./detect-stage";
import { waitMedia } from "./FrameStudy";
import { loadRaster } from "./raster-edit";

function palette(frame: HTMLCanvasElement) {
  const context = frame.getContext("2d")!;
  const pixels = context.getImageData(0, 0, frame.width, frame.height).data;
  const colors = new Map<string, number>();
  let light = 0,
    samples = 0;
  for (let i = 0; i < pixels.length; i += 20) {
    if (pixels[i + 3] < 64) continue;
    const r = pixels[i],
      g = pixels[i + 1],
      b = pixels[i + 2];
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    light += luminance;
    samples++;
    const color =
      "#" +
      [r, g, b]
        .map((v) => (Math.round(v / 51) * 51).toString(16).padStart(2, "0"))
        .join("");
    colors.set(color, (colors.get(color) || 0) + 1);
  }
  if (!samples) return "画面透明";
  const top = [...colors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  return (
    "主色 " +
    top.map(([color]) => color).join("、") +
    "，平均亮度 " +
    Math.round((light / samples / 255) * 100) +
    "%"
  );
}

export async function describeCanvasMedia(
  id: string,
  kind: "image" | "video",
  signal: AbortSignal,
) {
  let player: HTMLVideoElement | undefined;
  let detector: Awaited<ReturnType<typeof openSceneDetector>> | undefined;
  try {
    let source: HTMLImageElement | HTMLVideoElement,
      width: number,
      height: number;
    if (kind === "video") {
      player = document.createElement("video");
      player.muted = true;
      player.preload = "auto";
      const decoded = waitMedia(player, "loadeddata", signal);
      player.src = "/media/" + encodeURIComponent(id);
      await decoded;
      if (!Number.isFinite(player.duration))
        throw new Error("无法读取视频时长");
      source = player;
      width = player.videoWidth;
      height = player.videoHeight;
    } else {
      const image = await loadRaster(id);
      source = image;
      width = image.naturalWidth;
      height = image.naturalHeight;
    }
    signal.throwIfAborted();
    // Pixel measurements are available even on browsers without the detection runtime.
    try {
      detector = await openSceneDetector();
    } catch {
      /* Keep the measured color and luminance. */
    }
    signal.throwIfAborted();
    const frame = document.createElement("canvas");
    const scale = Math.min(1, 480 / Math.max(width, height));
    frame.width = Math.max(1, Math.round(width * scale));
    frame.height = Math.max(1, Math.round(height * scale));
    const ctx = frame.getContext("2d", { willReadFrequently: true })!;
    const lines = [
      "画面采样（" +
        width +
        " × " +
        height +
        (player ? "，" + player.duration.toFixed(2) + " 秒" : "") +
        "）",
    ];
    for (const time of player
      ? [0, player.duration / 2, Math.max(0, player.duration - 0.03)]
      : [0]) {
      signal.throwIfAborted();
      if (player && Math.abs(player.currentTime - time) > 0.001) {
        const moved = waitMedia(player, "seeked", signal);
        player.currentTime = time;
        await moved;
      }
      ctx.clearRect(0, 0, frame.width, frame.height);
      ctx.drawImage(source, 0, 0, frame.width, frame.height);
      const labels: string[] = [];
      for (const { categories, boundingBox: box } of detector
        ?.detect(frame)
        .detections.slice(0, 6) ?? []) {
        const name = categories[0]?.categoryName;
        if (!name || !box) continue;
        const x = (box.originX + box.width / 2) / frame.width,
          y = (box.originY + box.height / 2) / frame.height;
        labels.push(
          name +
            "（" +
            (x < 0.33 ? "左" : x > 0.67 ? "右" : "中") +
            (y < 0.33 ? "上" : y > 0.67 ? "下" : "部") +
            "）",
        );
      }
      lines.push(
        (player ? time.toFixed(2) + " 秒 · " : "") +
          palette(frame) +
          (labels.length ? "，检测到 " + labels.join("、") : ""),
      );
    }
    return lines.join("\n");
  } finally {
    detector?.close();
    if (player) {
      player.pause();
      player.removeAttribute("src");
      player.load();
    }
  }
}
