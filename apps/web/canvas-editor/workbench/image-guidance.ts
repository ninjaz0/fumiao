import { paintStroke, type Point } from "./raster-edit";

export type GuideMode = "标记" | "画笔" | "箭头" | "文字" | "橡皮擦";
export type GuideMark = {
  mode: GuideMode;
  path: Point[];
  weight: number;
  text?: string;
};
const blue = "#367df7";

export function drawGuidance(
  canvas: HTMLCanvasElement,
  marks: GuideMark[],
  preview: boolean,
) {
  const ctx = canvas.getContext("2d")!;
  const unit = Math.min(canvas.width, canvas.height);
  let number = 0;
  for (const mark of marks) {
    const first = mark.path[0],
      end = mark.path.at(-1);
    if (!first || !end) continue;
    ctx.save();
    if (mark.mode === "橡皮擦")
      ctx.globalCompositeOperation = "destination-out";
    if (mark.mode === "画笔" || mark.mode === "橡皮擦") {
      paintStroke(canvas, {
        kind: "stroke",
        path: mark.path,
        weight: mark.weight,
        color: blue,
      });
    } else {
      if (mark.mode === "标记") number++;
      const x = end.x * canvas.width,
        y = end.y * canvas.height;
      const radius = Math.max(3, unit * (preview ? 0.025 : mark.weight));
      ctx.fillStyle = ctx.strokeStyle = blue;
      if (preview && mark.mode === "箭头") {
        const startX = first.x * canvas.width,
          startY = first.y * canvas.height;
        const angle = Math.atan2(y - startY, x - startX);
        ctx.lineWidth = Math.max(2, unit * 0.008);
        ctx.lineCap = ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.lineTo(x, y);
        ctx.lineTo(
          x - radius * Math.cos(angle - 0.6),
          y - radius * Math.sin(angle - 0.6),
        );
        ctx.moveTo(x, y);
        ctx.lineTo(
          x - radius * Math.cos(angle + 0.6),
          y - radius * Math.sin(angle + 0.6),
        );
        ctx.stroke();
      } else if (preview && mark.mode === "文字") {
        ctx.font = "600 " + Math.max(12, unit * 0.038) + "px sans-serif";
        ctx.textBaseline = "middle";
        ctx.lineWidth = Math.max(2, unit * 0.006);
        ctx.strokeStyle = "white";
        ctx.strokeText(mark.text || "", x, y, canvas.width - x);
        ctx.fillText(mark.text || "", x, y, canvas.width - x);
      } else {
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, 2 * Math.PI);
        ctx.fill();
        if (preview) {
          ctx.fillStyle = "white";
          ctx.font = "600 " + Math.round(radius * 1.35) + "px sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(String(number), x, y);
        }
      }
    }
    ctx.restore();
  }
}

export function guidanceNotes(marks: GuideMark[], mask: HTMLCanvasElement) {
  const ctx = mask.getContext("2d")!;
  const notes: string[] = [];
  let number = 0;
  for (const { mode, path, text } of marks) {
    const p = path.at(-1);
    if (!p || mode === "画笔" || mode === "橡皮擦") continue;
    if (mode === "标记") number++;
    const x = Math.min(mask.width - 1, Math.floor(p.x * mask.width));
    const y = Math.min(mask.height - 1, Math.floor(p.y * mask.height));
    if (!ctx.getImageData(x, y, 1, 1).data[3]) continue;
    const label =
      mode === "标记"
        ? "标记 " + number
        : mode === "文字"
          ? "文字「" + text + "」"
          : "箭头指向";
    notes.push(
      label +
        "位于距左 " +
        Math.round(p.x * 100) +
        "%、距顶 " +
        Math.round(p.y * 100) +
        "% 的位置。",
    );
  }
  return notes.join("\n");
}
