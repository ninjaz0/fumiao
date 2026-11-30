export type ClipTool =
  | "截取"
  | "裁剪"
  | "旋转"
  | "倒放"
  | "倍速"
  | "音频分离"
  | "光效"
  | "清晰度"
  | "超清"
  | "补帧"
  | "提取人声"
  | "提取背景音";

export const videoTools: ClipTool[] = [
  "截取",
  "裁剪",
  "旋转",
  "倒放",
  "倍速",
  "音频分离",
  "光效",
  "清晰度",
];

export const audioTools: ClipTool[] = ["截取", "倒放", "倍速"];

export const extraTrimTools = new Set<string>([
  "超清",
  "补帧",
  "提取人声",
  "提取背景音",
]);

export function clipToolbarTools(isVideo: boolean, initialTool: string): ClipTool[] {
  const base = isVideo ? videoTools : audioTools;
  if (extraTrimTools.has(initialTool) && !base.includes(initialTool as ClipTool)) {
    return [...base, initialTool as ClipTool];
  }
  return base;
}

export function effectiveClipAudioOnly(
  isVideo: boolean,
  activeTool: string,
  audioOnlyChecked: boolean,
): boolean {
  if (!isVideo) return true;
  if (activeTool === "提取人声" || activeTool === "提取背景音") return true;
  return activeTool === "音频分离" && audioOnlyChecked;
}

export function effectiveClipReverse(
  activeTool: string,
  reverseChecked: boolean,
): boolean {
  return activeTool === "倒放" && reverseChecked;
}

export function clipPublishedVideoSize(
  rawWidth: number,
  rawHeight: number,
  activeTool: string,
  upscaleFactor: number,
): { width: number; height: number } {
  if (activeTool !== "超清") return { width: rawWidth, height: rawHeight };
  const factor = Math.min(
    upscaleFactor,
    3840 / Math.max(rawWidth, rawHeight, 1),
  );
  return {
    width: Math.max(2, Math.round(rawWidth * factor)),
    height: Math.max(2, Math.round(rawHeight * factor)),
  };
}
