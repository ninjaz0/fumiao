import { DomainError, requireValue } from "@fumiao/platform/security.js";
import type { EvaluatedReferences } from "@fumiao/plugin-sdk/model-form.js";

export type H3ReferenceMediaKind = "image" | "video" | "audio";

export interface H3ReferenceValidationItem {
  id: string;
  kind: H3ReferenceMediaKind;
  pending?: boolean;
  width?: number;
  height?: number;
  seconds?: number | null;
  fps?: number | null;
  hasAudio?: boolean | null;
}

interface ReferenceTimingRow {
  original_kind?: string;
  metadata?: { duration?: unknown; audio?: unknown } | null;
  seconds?: number | null;
  fps?: number | null;
  has_audio?: boolean | null;
  drv_seconds?: number | null;
  drv_fps?: number | null;
  drv_has_audio?: boolean | null;
}

export function referenceMediaTiming(row: ReferenceTimingRow) {
  const duration = Number(row.metadata?.duration);
  const video = row.original_kind === "video";
  const seconds = row.seconds ?? row.drv_seconds ?? (Number.isFinite(duration) && duration > 0 ? duration : null);
  const fps = row.fps ?? row.drv_fps ?? (video ? 24 : null);
  const hasAudio = row.has_audio ?? row.drv_has_audio ?? (video
    ? row.metadata?.audio === undefined || Boolean(row.metadata.audio)
    : row.original_kind === "audio" ? true : null);
  return {
    seconds: seconds === null ? null : Number(seconds),
    fps: fps === null ? null : Number(fps),
    hasAudio: hasAudio === null ? null : Boolean(hasAudio),
  };
}

const defaultCounts = { image: 9, video: 3, audio: 3 } as const;
const kindLabels: Record<H3ReferenceMediaKind, string> = {
  image: "图片",
  video: "视频",
  audio: "音频",
};

export function validateH3References(
  options: {
    mode: "reference" | "frames";
    targetSeconds: number;
    videoAudio?: readonly string[];
    limits?: Partial<EvaluatedReferences>;
    requireNormalizedFps?: boolean;
  },
  items: readonly H3ReferenceValidationItem[],
) {
  const videoAudio = options.videoAudio ?? [];
  const min = options.limits?.min ?? 0;
  const max = options.limits?.max ?? 12;
  const counts = options.limits?.counts ?? defaultCounts;
  const minSeconds = options.limits?.minSeconds ?? 2;
  const maxSeconds = options.limits?.maxSeconds ?? 15;

  if (options.mode === "frames") {
    requireValue(!videoAudio.length, 400, "首尾帧模式只接收图片");
    for (const item of items) {
      requireValue(item.kind === "image", 400, "首尾帧模式只接收图片");
    }
    if (items.length === 2 && !items[0].pending && !items[1].pending) {
      const [a, b] = items;
      if (
        !a.width ||
        !a.height ||
        !b.width ||
        !b.height ||
        Math.abs(Math.log(a.width / a.height / (b.width / b.height))) > 0.035
      ) {
        throw new DomainError(400, "请使用比例相同的首尾帧图片");
      }
    }
  }

  requireValue(items.length >= min, 400, `至少选择 ${min} 个参考素材`);
  requireValue(
    items.length <= max,
    400,
    `参考素材合计 ${items.length} 个，超过上限 ${max} 个`,
  );

  for (const kind of ["image", "video", "audio"] as const) {
    const selected = items.filter((item) => item.kind === kind);
    requireValue(
      selected.length <= counts[kind],
      400,
      `参考${kindLabels[kind]}超出上限 ${counts[kind]}`,
    );
    if (kind === "image") continue;

    const ready = selected.filter((item) => !item.pending);
    for (const item of ready) {
      if (item.seconds === null || item.seconds === undefined) {
        throw new DomainError(400, "参考素材信息缺失，请重新上传");
      }
      if (
        !(
          item.seconds >= minSeconds - 0.01 &&
          item.seconds <= maxSeconds + 0.05
        )
      ) {
        throw new DomainError(
          400,
          `参考${kindLabels[kind]}单段时长需为 ${minSeconds}–${maxSeconds} 秒`,
        );
      }
    }
    const totalSeconds = ready.reduce(
      (sum, item) => sum + Number(item.seconds),
      0,
    );
    if (totalSeconds > maxSeconds + 0.05) {
      throw new DomainError(400, "同类参考视频或音频的总时长不能超过 15 秒");
    }
    if (kind === "video") {
      if (
        ready.some((item) => Number(item.seconds) > options.targetSeconds + 0.05)
      ) {
        throw new DomainError(
          400,
          "生成时长不能短于参考视频，请调整时长或裁短参考视频",
        );
      }
      if (
        options.requireNormalizedFps &&
        ready.some((item) => Number(item.fps) !== 24)
      ) {
        throw new DomainError(400, "参考视频帧率需为 24fps");
      }
    }
  }

  if (options.mode === "reference" && videoAudio.length) {
    const byId = new Map(items.map((item) => [item.id, item]));
    for (const rawId of videoAudio) {
      const target = byId.get(rawId) ?? byId.get(rawId.toLowerCase());
      if (
        !target ||
        target.kind !== "video" ||
        (!target.pending && !target.hasAudio)
      ) {
        throw new DomainError(400, "所选视频没有可引用的声音");
      }
    }
  }
}
