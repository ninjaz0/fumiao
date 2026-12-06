import {
  canvasAttentionCrop,
  canvasAttentionSize,
  canvasCropAttention,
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
import { api } from "../api";
import { ownedLegacyClaim, quotedBatch, readClaimedReceipt, submitCanvasBatch, type BatchSelection } from "../batch-submission";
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
  userId: number,
  revision: number,
  ids: string[],
  batch: Pick<SizeBatch, "model" | "total" | "revision"> & { outputs: Pick<SizeDelivery, "charge" | "quote">[] },
  verifyCurrent: () => void,
) {
  const path = "/api/canvases/" + project,
    payload = { expected_revision: revision, node_ids: ids, stages: ["image"] };
  const selection: BatchSelection = { projectId: project, workspace, userId, nodeIds: ids, stages: ["image"] };
  const legacy = await ownedLegacyClaim(selection);
  if (legacy) {
    verifyCurrent();
    return readClaimedReceipt(selection, legacy.uid, legacy.expected_revision ?? revision);
  }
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
  const body = quotedBatch(selection, ticket);
  verifyCurrent();
  return submitCanvasBatch(selection, body);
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

export function cropAttention(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  const size = canvasAttentionSize;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, size, size);
  return canvasCropAttention(ctx.getImageData(0, 0, size, size).data);
}
export async function renderSizedImage(
  image: HTMLImageElement,
  size: SizePreset,
  attention: ReturnType<typeof cropAttention>,
) {
  const crop = canvasAttentionCrop(
    { width: image.naturalWidth, height: image.naturalHeight },
    size,
    attention,
  );
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    image, crop.x, crop.y, crop.width, crop.height, 0, 0, size.width, size.height,
  );
  return new File(
    [await png(canvas)],
    size.name + " " + size.width + "×" + size.height + ".png",
    { type: "image/png" },
  );
}
