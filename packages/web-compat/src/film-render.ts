import type { CreativeToolId, ToolFilm } from "./creative-tools.ts";
import { recordCanvas, recordingFormat } from "./record-canvas.ts";
import { loadRaster, waitMedia } from "./browser-media.ts";
import { prepareFilmMotion } from "./film-motion.ts";

type SourceMedia = { video?: string; audio?: string; portrait?: string };
export const filmFramesPerSecond = 24;

export function filmRenderSize(ratio: number, resolution: number) {
  const longEdge = Math.round((resolution * 16) / 9);
  const width = Math.max(
    2,
    Math.round(
      (ratio >= 1
        ? Math.min(longEdge, resolution * ratio)
        : Math.min(resolution, longEdge * ratio)) / 2,
    ) * 2,
  );
  const height = Math.max(2, Math.round(width / ratio / 2) * 2);
  return { width, height };
}

function surface(w: number, h: number) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas;
}
function aspectBox(w: number, h: number, sourceW: number, sourceH: number) {
  const k = Math.min(w / sourceW, h / sourceH);
  return [
    (w - sourceW * k) / 2,
    (h - sourceH * k) / 2,
    sourceW * k,
    sourceH * k,
  ] as const;
}
function tile(
  ctx: CanvasRenderingContext2D,
  sheet: HTMLImageElement,
  index: number,
  zoom = 1,
  gridSide: 2 | 4 = 2,
) {
  const { width, height } = ctx.canvas;
  const cellW = sheet.naturalWidth / gridSide,
    cellH = sheet.naturalHeight / gridSide;
  const scale = Math.max(width / cellW, height / cellH) * zoom;
  const w = width / scale,
    h = height / scale;
  ctx.drawImage(
    sheet,
    (index % gridSide) * cellW + (cellW - w) / 2,
    Math.floor(index / gridSide) * cellH + (cellH - h) / 2,
    w,
    h,
    0,
    0,
    width,
    height,
  );
}
function sequence(
  ctx: CanvasRenderingContext2D,
  sheet: HTMLImageElement,
  t: number,
  total: number,
  pan: boolean,
  gridSide: 2 | 4,
  motion?: ReturnType<typeof prepareFilmMotion>,
) {
  const last = gridSide * gridSide - 1;
  const progress = Math.max(
      0,
      Math.min(last, (t / Math.max(0.01, total)) * last),
    ),
    i = Math.floor(progress),
    f = progress - i;
  if (motion?.draw(ctx, progress, pan)) return;
  tile(ctx, sheet, i, pan ? 1 + 0.035 * f : 1, gridSide);
  if (i < last && f > 0) {
    ctx.save();
    ctx.globalAlpha = f * f * (3 - 2 * f);
    tile(ctx, sheet, i + 1, pan ? 1 + 0.035 * (1 - f) : 1, gridSide);
    ctx.restore();
  }
}
function feather(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
) {
  ctx.save();
  ctx.globalCompositeOperation = "destination-in";
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, "white");
  gradient.addColorStop(0.72, "white");
  gradient.addColorStop(1, "transparent");
  ctx.fillStyle = gradient;
  ctx.fillRect(
    -ctx.canvas.width / rx,
    -ctx.canvas.height / ry,
    (ctx.canvas.width * 2) / rx,
    (ctx.canvas.height * 2) / ry,
  );
  ctx.restore();
}
export async function renderToolFilm(
  id: CreativeToolId,
  film: ToolFilm,
  grid: string,
  sources: SourceMedia,
  signal: AbortSignal,
  progress: (v: number) => void,
  resolution: 480 | 720 | 1080 = 720,
  gridSide: 2 | 4 = 2,
  encodeStoryboard?: (
    canvas: HTMLCanvasElement,
    seconds: number,
    draw: (time: number) => void,
    signal: AbortSignal,
    fps: number,
  ) => Promise<File>,
  storyboardSize?: ReturnType<typeof filmRenderSize>,
) {
  const storyboard = id === "video-generate" ? encodeStoryboard : undefined;
  if (
    !storyboard &&
    (!recordingFormat() || !HTMLCanvasElement.prototype.captureStream)
  )
    throw new Error(
      "当前浏览器无法录制视频，请用支持 MediaRecorder 的浏览器打开画布",
    );
  if (
    (id === "avatar" && (!sources.audio || !sources.portrait)) ||
    ([
      "video-edit",
      "smart-edit",
      "reshoot",
      "extend",
      "video-remake",
      "reframe",
    ].includes(id) &&
      !sources.video)
  )
    throw new Error("原始素材已从画布移除");
  const player = sources.video
    ? document.createElement("video")
    : sources.audio
      ? document.createElement("audio")
      : undefined;
  const audio = player ? new AudioContext() : undefined;
  let track: MediaStreamTrack | undefined;
  let motion: ReturnType<typeof prepareFilmMotion>;
  try {
    // Resume inside the creator's export gesture. Playback is routed only to the recording.
    if (audio) await audio.resume();
    const [sheet, portrait] = await Promise.all([
      loadRaster(grid),
      id === "avatar" && sources.portrait
        ? loadRaster(sources.portrait)
        : undefined,
    ]);
    if (sheet.naturalWidth < 4 || sheet.naturalHeight < 4)
      throw new Error("关键帧图片太小");
    let analyser: AnalyserNode | undefined;
    const bands = new Uint8Array(256);
    if (player && audio) {
      const ready = waitMedia(player, "loadeddata", signal);
      player.preload = "auto";
      player.src =
        "/media/" + encodeURIComponent((sources.video || sources.audio)!);
      await ready;
      if (
        !Number.isFinite(player.duration) ||
        player.duration <= 0 ||
        player.duration + (id === "extend" ? film.seconds : 0) > 300.05
      )
        throw new Error("成片时长需要在 5 分钟以内");
      const input = audio.createMediaElementSource(player),
        dest = audio.createMediaStreamDestination();
      input.connect(dest);
      track = dest.stream.getAudioTracks()[0];
      if (id === "avatar") {
        analyser = audio.createAnalyser();
        analyser.fftSize = 512;
        input.connect(analyser);
      }
    }
    const raw = player instanceof HTMLVideoElement ? player : undefined;
    const [rw, rh] = film.ratio.split(":").map(Number);
    const preserve =
      raw && ["reshoot", "extend", "video-edit", "smart-edit"].includes(id);
    const ratio = preserve
      ? raw.videoWidth / raw.videoHeight
      : portrait
        ? portrait.naturalWidth / portrait.naturalHeight
        : rw / rh;
    const { width, height } =
      (storyboard && storyboardSize) || filmRenderSize(ratio, resolution);
    const cv = surface(width, height),
      ctx = cv.getContext("2d")!;
    const layer = surface(width, height),
      fx = layer.getContext("2d")!;
    const original = player?.duration || 0,
      seconds =
        id === "extend"
          ? original + film.seconds
          : id === "video-generate"
            ? film.seconds
            : original || film.seconds;
    const start = id === "reshoot" ? Math.min(film.start, original) : 0;
    const end = id === "reshoot" ? Math.min(film.end, original) : seconds;
    if (id === "reshoot" && start >= end)
      throw new Error("重拍区间与当前原片不匹配");
    if (id !== "avatar")
      motion = prepareFilmMotion(sheet, width, height, gridSide);
    let posted = -1;
    signal.throwIfAborted();
    const draw = (t: number) => {
      if (
        raw &&
        ((id === "reshoot" && (t < start || t >= end)) ||
          (id === "extend" && t < original))
      ) {
        ctx.drawImage(raw, 0, 0, width, height);
      } else if (portrait && analyser) {
        analyser.getByteFrequencyData(bands);
        const energy = (from: number, to: number) =>
          bands.slice(from, to).reduce((a, b) => a + b, 0) / (to - from) / 255;
        const voice = energy(2, 34),
          mid = energy(10, 27),
          low = energy(2, 9);
        const pose =
          voice < 0.07 ? 0 : voice < 0.18 ? 1 : low > mid * 1.5 ? 2 : 3;
        ctx.drawImage(portrait, 0, 0, width, height);
        tile(fx, sheet, pose);
        feather(
          fx,
          width * film.x,
          height * film.y,
          width * 0.18,
          height * 0.11,
        );
        ctx.drawImage(layer, 0, 0);
      } else if (raw && (id === "video-edit" || id === "smart-edit")) {
        ctx.drawImage(raw, 0, 0, width, height);
        sequence(fx, sheet, t, seconds, false, gridSide, motion);
        feather(
          fx,
          width * film.x,
          height * film.y,
          width * 0.33,
          height * 0.33,
        );
        ctx.drawImage(layer, 0, 0);
      } else {
        sequence(
          ctx,
          sheet,
          id === "extend" ? t - original : t - start,
          id === "extend" ? film.seconds : end - start,
          id !== "reframe" && gridSide === 2,
          gridSide,
          motion,
        );
        if (raw && id === "reframe")
          ctx.drawImage(
            raw,
            ...aspectBox(width, height, raw.videoWidth, raw.videoHeight),
          );
      }
      const percent = Math.min(100, Math.floor((100 * t) / seconds));
      if (percent !== posted) {
        posted = percent;
        progress(percent);
      }
    };
    const fps = filmFramesPerSecond;
    if (storyboard) return await storyboard(cv, seconds, draw, signal, fps);
    const blob = await recordCanvas(
      cv,
      seconds,
      draw,
      signal,
      track,
      fps,
      player,
    );
    if (!blob.size) throw new Error("视频录制为空，请重试");
    return new File(
      [blob],
      `创作短片.${blob.type === "video/mp4" ? "mp4" : "webm"}`,
      { type: blob.type },
    );
  } finally {
    player?.pause();
    if (player) {
      player.removeAttribute("src");
      player.load();
    }
    track?.stop();
    motion?.release();
    if (audio && audio.state !== "closed") await audio.close();
  }
}
