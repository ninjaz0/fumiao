import {
  fusionLimits,
  stageRatios,
  type Workbench,
} from "@fumiao/web-compat/canvas-workbench";
import { creditUnits } from "@fumiao/plugin-sdk/credit-amount.js";
import { normalizeForm } from "@fumiao/plugin-sdk/model-form";
import type { Studio } from "../types";
import { api } from "../api";
import type { PreparedImage } from "./useImageEditGeneration";

export function fusionDimensions(width: number, height: number) {
  const scale = Math.min(
    1,
    fusionLimits.maxSize / Math.max(width, height),
    Math.sqrt(fusionLimits.pixels / (width * height)),
  );
  return {
    width: Math.max(fusionLimits.minSize, Math.floor(width * scale)),
    height: Math.max(fusionLimits.minSize, Math.floor(height * scale)),
  };
}

export function fusionRatio(width: number, height: number) {
  const distance = (ratio: string) => {
    const [w, h] = ratio.split(":").map(Number);
    return Math.abs(Math.log((w * height) / (h * width)));
  };
  return stageRatios.reduce((best, ratio) =>
    distance(ratio) < distance(best) ? ratio : best,
  );
}

// A prompt changes generation instructions without invalidating the composed pixels.
export function fusionPixels(tool?: Workbench) {
  const board = tool?.fusion;
  if (!board) return undefined;
  const layers = (tool.items ?? []).map((i) => [
    i.id,
    i.media,
    i.x,
    i.y,
    i.scale,
    i.opacity,
    i.hidden,
    i.rotation ?? 0,
    i.flipX ?? false,
    i.flipY ?? false,
    i.crop ?? 0,
    i.caption ?? "",
  ]);
  const marks = (board.marks ?? []).map((m) => [
    m.id,
    m.kind,
    m.points,
    m.color,
    m.width,
    m.text ?? "",
  ]);
  return JSON.stringify([board.width, board.height, layers, marks]);
}

export async function confirmFusionQuote(
  studio: Studio,
  prepared: PreparedImage,
  media: string,
) {
  const offer = prepared.authorization;
  if (!offer || !("max_charge" in offer)) return offer;
  const form = studio.model_forms[prepared.model ?? ""];
  if (!form) throw new Error("融合模型已变更，请重新核对报价");
  const params = normalizeForm(form, prepared.params ?? {});
  const response = await api<{
    price_revision: number;
    items: {
      allowed: boolean;
      priced: boolean;
      exact_credits: string;
      route_revision?: string;
      price_revision_id?: string;
      reason?: string;
    }[];
  }>("/api/quotes/batch", {
    items: [
      { kind: "image", model: prepared.model, params, refs: [media], count: 1 },
    ],
  });
  const item = response.items[0];
  if (
    !item?.allowed ||
    !item.priced ||
    offer.route_revision !== item.route_revision ||
    offer.price_revision_id !== item.price_revision_id ||
    offer.price_revision !== response.price_revision ||
    creditUnits(offer.max_charge) !== creditUnits(item.exact_credits)
  ) {
    throw new Error(item?.reason || "融合参考图的报价已变更，请核对后再生成");
  }
  return offer;
}
