import {
  canvasSizeMax,
  canvasSizeMin,
  canvasSizePixels,
  validCanvasImageSize,
  type CanvasImageSize,
} from "@fumiao/plugin-sdk/canvas-image-size.js";
import type { FormValues } from "@fumiao/plugin-sdk/model-form";
import type { MediaQuote } from "../../studio/state";
import { png } from "./raster-edit";
import { creditUnits } from "@fumiao/plugin-sdk/credit-amount.js";
import { api, canvasBatchKey, canvasBatchUid } from "../api";
import type { PrecheckResponse } from "../types";

export type SizePreset = CanvasImageSize & { id: string; name: string };
export const sizePresets: SizePreset[] = [
  { id: "1:1", name: "电商主图 1:1", width: 1200, height: 1200 },
  { id: "3:4", name: "电商长图 3:4", width: 1200, height: 1600 },
  { id: "9:16", name: "竖屏视频封面 9:16", width: 1080, height: 1920 },
  { id: "16:9", name: "横屏视频封面 16:9", width: 1920, height: 1080 },
  { id: "4:3", name: "横屏海报 4:3", width: 1600, height: 1200 },
  { id: "21:9", name: "宽屏电影画幅 21:9", width: 2520, height: 1080 },
  { id: "2:3", name: "2:3", width: 1200, height: 1800 },
  { id: "3:2", name: "3:2", width: 1800, height: 1200 },
];
export type SizeDelivery = {
  preset: SizePreset;
  params: FormValues;
  charge?: string;
  quote?: MediaQuote;
};
export type SizeBatch = {
  outputs: SizeDelivery[];
  model: string;
  total: string;
  revision: number;
  local: boolean;
  image: HTMLImageElement;
};
export async function submitImageBatch(
  project: string,
  workspace: number,
  revision: number,
  ids: string[],
  batch: Pick<SizeBatch, "model" | "total" | "revision"> & { outputs: Pick<SizeDelivery, "charge" | "quote">[] },
  verifyCurrent: () => void,
) {
  const path = "/api/canvases/" + project,
    payload = { expected_revision: revision, node_ids: ids, stages: ["image"] };
  const ticket = await api<PrecheckResponse>(path + "/batch-precheck", payload);
  const matches =
    ticket.items.length === ids.length &&
    ids.every((id, i) => {
      const actual = ticket.items.find(
        (item) => item.node_id === id && item.stage === "image",
      );
      const offered = batch.outputs[i];
      return (
        actual &&
        actual.status !== "blocked" &&
        actual.model === batch.model &&
        creditUnits(actual.exact_credits ?? String(actual.credits)) ===
          creditUnits(offered.charge!) &&
        (!offered.quote ||
          (offered.quote.route_revision === actual.route_revision &&
            offered.quote.price_revision_id === actual.price_revision_id))
      );
    });
  if (
    !ticket.precheck_token ||
    ticket.stale_revision ||
    ticket.revision !== revision ||
    ticket.price_revision !== batch.revision ||
    !ticket.summary.sufficient ||
    ticket.summary.budget_blocked ||
    !matches ||
    creditUnits(
      ticket.summary.exact_total_credits ??
        String(ticket.summary.total_credits),
    ) !== creditUnits(batch.total)
  )
    throw new Error("可用模型、积分或画布版本已变更，请核对最新报价");
  verifyCurrent();
  const key = canvasBatchKey(workspace, project, ids, payload.stages);
  const result = await api<{
    submitted: { node: string }[];
    skipped: { node: string; reason: string }[];
  }>(path + "/batch-runs", {
    ...payload,
    uid: canvasBatchUid(key),
    price_revision: ticket.price_revision,
    precheck_token: ticket.precheck_token,
    expected_total_credits: batch.total,
    executable_keys: ticket.executable_keys,
  });
  try {
    localStorage.removeItem(key);
  } catch {}
  return result;
}
export function readCustomSizes(key: string): SizePreset[] {
  try {
    const items: unknown = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(items)
      ? items.filter(
          (v): v is SizePreset =>
            v &&
            typeof v.id === "string" &&
            typeof v.name === "string" &&
            validCanvasImageSize(v),
        )
      : [];
  } catch {
    return [];
  }
}
export function constrainSize(value: number, other: number) {
  return Math.round(
    Math.max(
      canvasSizeMin,
      Math.min(canvasSizeMax, Math.floor(canvasSizePixels / other), value),
    ),
  );
}
export function fitCustomSize(width: number, height: number): CanvasImageSize {
  const ratio = Math.min(
    canvasSizeMax / canvasSizeMin,
    Math.max(canvasSizeMin / canvasSizeMax, width / height),
  );
  const minWidth = Math.max(canvasSizeMin, canvasSizeMin * ratio);
  const maxWidth = Math.min(
    canvasSizeMax,
    canvasSizeMax * ratio,
    Math.sqrt(canvasSizePixels * ratio),
  );
  const w = Math.round(Math.min(maxWidth, Math.max(minWidth, width)));
  return { width: w, height: constrainSize(w / ratio, w) };
}

// Integrate edge and colour detail across the cropped axis to keep the most informative strip.
export function cropAttention(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 80;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, 80, 80);
  const data = ctx.getImageData(0, 0, 80, 80).data,
    cols = new Float64Array(80),
    rows = new Float64Array(80);
  for (let y = 1; y < 79; y++)
    for (let x = 1; x < 79; x++) {
      const i = (y * 80 + x) * 4;
      let edge = 0;
      for (let channel = 0; channel < 3; channel++) {
        edge +=
          Math.abs(data[i + channel + 4] - data[i + channel - 4]) +
          Math.abs(data[i + channel + 320] - data[i + channel - 320]);
      }
      const contrast =
        Math.max(data[i], data[i + 1], data[i + 2]) -
        Math.min(data[i], data[i + 1], data[i + 2]);
      const weight = ((edge + contrast * 0.4 + 1) * data[i + 3]) / 255;
      cols[x] += weight;
      rows[y] += weight;
    }
  return { cols, rows };
}
function bestOffset(axis: Float64Array, fraction: number) {
  const n = Math.max(1, Math.round(axis.length * fraction));
  if (n >= axis.length) return 0;
  let score = 0,
    bestScore = -1,
    best = 0;
  const center = (axis.length - n) / 2;
  for (let i = 0; i < n; i++) score += axis[i];
  for (let start = 0; start <= axis.length - n; start++) {
    if (start) score += axis[start + n - 1] - axis[start - 1];
    const penalty = Math.abs(start - center) / (center + 1);
    const weighted = (1 + score) * (1 - 0.1 * penalty);
    if (weighted > bestScore) {
      bestScore = weighted;
      best = start;
    }
  }
  return best / (axis.length - n);
}
export async function renderSizedImage(
  image: HTMLImageElement,
  size: SizePreset,
  attention: ReturnType<typeof cropAttention>,
) {
  const scale = Math.max(
    size.width / image.naturalWidth,
    size.height / image.naturalHeight,
  );
  const w = size.width / scale,
    h = size.height / scale;
  const x =
    (image.naturalWidth - w) *
    bestOffset(attention.cols, w / image.naturalWidth);
  const y =
    (image.naturalHeight - h) *
    bestOffset(attention.rows, h / image.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, x, y, w, h, 0, 0, size.width, size.height);
  return new File(
    [await png(canvas)],
    size.name + " " + size.width + "×" + size.height + ".png",
    { type: "image/png" },
  );
}
