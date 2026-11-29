import type { SubtitleCue } from "@fumiao/web-compat/canvas-workbench";

function parseTime(time: string) {
  const parts = time.replace(",", ".").split(":").map(Number);
  return parts.reduce((seconds, n) => seconds * 60 + n, 0);
}
const clock = "(?:\\d{2,}:)?[0-5]\\d:[0-5]\\d[,.]\\d{3}";
const timing = new RegExp(
  "^(" + clock + ")\\s+-->\\s+(" + clock + ")(?:\\s.*)?$",
);
export function parseSubtitles(input: string): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  const blocks = input
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n[ \t]*\n+/);
  for (const block of blocks) {
    const lines = block.split("\n");
    if (/^(WEBVTT\b|NOTE\b|STYLE$|REGION$)/.test(lines[0])) continue;
    const index = lines[0].includes("-->") ? 0 : 1;
    const match = lines[index]?.trim().match(timing);
    if (!match) throw new Error("字幕时间码无效，请选择 SRT 或 WebVTT 文件");
    const start = parseTime(match[1]),
      end = parseTime(match[2]);
    const text = lines
      .slice(index + 1)
      .join("\n")
      .trim();
    if (end <= start || end > 7200 || !text || text.length > 500)
      throw new Error("字幕时段或文本长度超出范围");
    cues.push({ id: crypto.randomUUID(), start, end, text });
  }
  if (!cues.length || cues.length > 256)
    throw new Error("字幕文件应包含 1 至 256 段字幕");
  return cues;
}
function timestamp(t: number) {
  const ms = Math.round(t * 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return (
    pad(Math.floor(ms / 3600000)) +
    ":" +
    pad(Math.floor(ms / 60000) % 60) +
    ":" +
    pad(Math.floor(ms / 1000) % 60) +
    "," +
    pad(ms % 1000, 3)
  );
}
export function subtitleFile(cues: SubtitleCue[]) {
  return (
    [...cues]
      .sort((a, b) => a.start - b.start)
      .map(
        (c, i) =>
          i +
          1 +
          "\n" +
          timestamp(c.start) +
          " --> " +
          timestamp(c.end) +
          "\n" +
          c.text,
      )
      .join("\n\n") + "\n"
  );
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
