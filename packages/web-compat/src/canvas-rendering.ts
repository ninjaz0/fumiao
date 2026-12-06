import type { TrackItem } from "./canvas-workbench.js";

export function paintFrame(
  ctx: CanvasRenderingContext2D,
  media: CanvasImageSource,
  item: TrackItem,
) {
  const source = media as HTMLImageElement & HTMLVideoElement;
  const w = source.videoWidth || source.naturalWidth,
    h = source.videoHeight || source.naturalHeight;
  if (!w || !h) return;
  const frame = ctx.canvas,
    crop = item.crop ?? 0;
  const sw = w * (1 - 2 * crop),
    sh = h * (1 - 2 * crop);
  const factor = Math.min(frame.width / sw, frame.height / sh) * item.scale;
  ctx.save();
  ctx.globalAlpha = item.opacity;
  ctx.translate((0.5 + item.x) * frame.width, (0.5 + item.y) * frame.height);
  ctx.rotate(((item.rotation ?? 0) * Math.PI) / 180);
  ctx.scale(item.flipX ? -1 : 1, item.flipY ? -1 : 1);
  ctx.drawImage(
    media,
    w * crop,
    h * crop,
    sw,
    sh,
    (-sw * factor) / 2,
    (-sh * factor) / 2,
    sw * factor,
    sh * factor,
  );
  ctx.restore();
}

export function drawSubtitles(ctx: CanvasRenderingContext2D, lines: string[]) {
  if (!lines.length) return;
  const { width, height } = ctx.canvas;
  const size = Math.round(height * 0.052);
  ctx.save();
  ctx.font = "600 " + size + "px system-ui,sans-serif";
  ctx.textAlign = "center";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(2, height * 0.006);
  ctx.strokeStyle = "#151515";
  ctx.fillStyle = "#fff";
  const textLines = lines.flatMap((text) => text.split("\n"));
  textLines.forEach((line, i) => {
    const y = height * 0.9 - (textLines.length - 1 - i) * size * 1.18;
    ctx.strokeText(line, width / 2, y, width * 0.9);
    ctx.fillText(line, width / 2, y, width * 0.9);
  });
  ctx.restore();
}

export function png(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("图片导出失败"))),
      "image/png",
    ),
  );
}
