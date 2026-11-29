export const markLabels = {
  box: "框选",
  line: "线段",
  arrow: "箭头",
  text: "文字",
  pin: "地标点",
} as const;
export type MarkTool = keyof typeof markLabels;
export const markColors = {
  红色: "#ff7373",
  黄色: "#ffd66a",
  绿色: "#6de5a4",
  蓝色: "#75bfff",
  白色: "#fff",
} as const;
export type MarkColor = keyof typeof markColors;
export type MarkPoint = { x: number; y: number };
export type VideoEditMark = {
  number: number;
  time: number;
  at: MarkPoint;
  color: MarkColor;
  instruction: string;
} & ({ kind: "pin" } | { kind: "text"; text: string } | {
  kind: "box" | "line" | "arrow";
  to: MarkPoint;
});

export const videoEditMarkLimit = 24;
export const videoEditPromptLimit = 12000;

export function boundedPercent(value: number) {
  return Math.round(Math.max(0, Math.min(100, value)) * 10) / 10;
}

export function markBox(at: MarkPoint, to: MarkPoint) {
  return {
    left: Math.min(at.x, to.x),
    top: Math.min(at.y, to.y),
    right: Math.max(at.x, to.x),
    bottom: Math.max(at.y, to.y),
  };
}

export function hasMarkShape(mark: VideoEditMark) {
  if (mark.kind === "text") return Boolean(mark.text.trim());
  if (!("to" in mark)) return true;
  const dx = Math.abs(mark.to.x - mark.at.x);
  const dy = Math.abs(mark.to.y - mark.at.y);
  return mark.kind === "box" ? dx >= 0.5 && dy >= 0.5 : Math.hypot(dx, dy) >= 0.5;
}

function pointText({ x, y }: MarkPoint) {
  return `距左 ${x}%，距顶 ${y}%`;
}

function geometryText(mark: VideoEditMark) {
  if (mark.kind === "box") {
    const { left, top, right, bottom } = markBox(mark.at, mark.to);
    return `左上（${pointText({ x: left, y: top })}），右下（${pointText({ x: right, y: bottom })}）`;
  }
  if ("to" in mark) return `从（${pointText(mark.at)}）到（${pointText(mark.to)}）`;
  if (mark.kind === "text") return `${pointText(mark.at)}，标注文字「${mark.text.trim()}」`;
  return pointText(mark.at);
}

export function videoEditPrompt(instruction: string, marks: VideoEditMark[], start: number) {
  const text = instruction.trim();
  if (!marks.length) return text;
  if (!text && !marks.some(mark => mark.instruction.trim())) return "";
  return [
    text,
    "按以下画面标记修改参考片段。时间从片段开始计算，位置以画面左上角为原点。",
    ...marks.map(mark => {
      const description = mark.instruction.trim();
      return `标记 ${mark.number}（片段 ${(mark.time - start).toFixed(2)} 秒，${mark.color}${markLabels[mark.kind]}，${geometryText(mark)}）${description}`;
    }),
  ].filter(Boolean).join("\n");
}
