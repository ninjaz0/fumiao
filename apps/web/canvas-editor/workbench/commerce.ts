import {
  creditUnits,
  formatCredits,
} from "@fumiao/plugin-sdk/credit-amount.js";
import type { FormValues } from "@fumiao/plugin-sdk/model-form";
import { useEffect, useState } from "react";
import type { MediaQuote } from "../../studio/state";
import { api } from "../api";
import { canvasResolution, defaults, type Studio } from "../types";
import { imageEditSettings } from "./useImageEditGeneration";

export type CommerceTool = "电商主图" | "商品套图" | "商品替换";
export type CommerceRequest = {
  refs: string[];
  width: number;
  height: number;
  model: string;
  params: FormValues;
  outputs: { title: string; prompt: string }[];
  unit?: string;
  total?: string;
  quote?: MediaQuote;
  native4K?: boolean;
  generate: boolean;
};

type ModelOffer = { model: string; unit: string; quote?: MediaQuote };
type QuoteItem = {
  model?: string;
  allowed: boolean;
  priced: boolean;
  exact_credits: string;
  route_revision?: string;
  price_revision_id?: string;
  reason?: string;
};

function commerceCandidate(offer: ReturnType<typeof imageEditSettings>, refs: string[]) {
  if (!offer.model || offer.reason) return;
  if (offer.published)
    return offer.quoteItem && { published: true, item: offer.quoteItem };
  const { ratio, resolution, image_quality } = offer.params;
  let savedRatio = String(ratio ?? defaults.ratio);
  if (!["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"].includes(savedRatio)) {
    const [width, height] = savedRatio.split(":").map(Number);
    savedRatio = width > height ? "4:3" : height > width ? "3:4" : width === height ? "1:1" : defaults.ratio;
  }
  return { published: false, item: {
    kind: "image", model: offer.model, refs, count: 1, ratio: savedRatio,
    resolution: canvasResolution(resolution),
    image_quality: image_quality === "low" || image_quality === "high" ? image_quality : defaults.image_quality,
  } };
}

type Candidate = NonNullable<ReturnType<typeof commerceCandidate>>;

export function useCommerceQuote(
  studio: Studio,
  models: [string, string][],
  selection: {
    refs: string[];
    width: number;
    height: number;
    resolution: string;
    count: number;
    native4K?: boolean;
  },
) {
  const { refs, width, height, resolution, count } = selection;
  const settings = models.map(([id]) => {
    const values = studio.model_forms[id]?.fields.resolution?.enum;
    const size = values?.find(v => typeof v === "string" && v.toUpperCase() === resolution.toUpperCase());
    const settings = imageEditSettings(studio, id, refs, width, height, typeof size === "string" ? size : resolution);
    if (!selection.native4K) return settings;
    const nativeSize = /^(\d+)[x×](\d+)$/i.exec(String(settings.params.size ?? ""));
    // Legacy quotes and saved runs can only carry a canonical canvas resolution.
    // Published routes retain the provider's exact resolution or native pixel dimensions.
    const delivers4K = settings.published
      ? String(settings.params.resolution ?? "").toUpperCase() === "4K" ||
        (nativeSize && Math.max(Number(nativeSize[1]), Number(nativeSize[2])) >= 3840)
      : canvasResolution(settings.params.resolution) === "4K";
    return delivers4K ? settings : { ...settings, reason: "此模型不支持超清（4K）" };
  });
  const candidates = settings.flatMap(s => {
    const candidate = commerceCandidate(s, refs);
    return candidate ? [candidate] : [];
  });
  const request = count && refs.length && candidates.length
    ? JSON.stringify({ workspace: studio.workspace_id, revision: studio.pricing.revision, candidates }) : null;
  const [result, setResult] = useState<{ request: string; selected?: ModelOffer; error?: string }>();
  useEffect(() => {
    if (!request) return;
    let live = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const { candidates, revision } = JSON.parse(request) as { candidates: Candidate[]; revision: number };
          let reason: string | undefined;
          // The quote endpoint accepts at most 120 items and returns them in request order.
          for (let i = 0; i < candidates.length && live; i += 120) {
            const group = candidates.slice(i, i + 120);
            const response = await api<{ price_revision: number; items: QuoteItem[] }>("/api/quotes/batch", {
              items: group.map(candidate => candidate.item),
            });
            if (!live) return;
            for (const [index, candidate] of group.entries()) {
              const model = candidate.item.model;
              const item = response.items[index];
              if (!item || (item.model && item.model !== model) || !item.allowed || !item.priced) {
                reason ??= item?.reason;
                continue;
              }
              const unit = item.exact_credits;
              const quote = item.route_revision && item.price_revision_id ? {
                price_revision: response.price_revision, route_revision: item.route_revision,
                price_revision_id: item.price_revision_id, max_charge: unit,
              } : undefined;
              if (candidate.published && !quote) continue;
              if (!candidate.published && response.price_revision !== revision) {
                reason ??= "积分价格已更新，请刷新后重新确认";
                continue;
              }
              setResult({ request, selected: { model, unit, quote } });
              return;
            }
          }
          if (live) setResult({ request, error: reason ?? "无法取得当前线路报价" });
        } catch (error) {
          if (live) setResult({ request, error: (error as Error).message });
        }
      })();
    }, 160);
    return () => { live = false; clearTimeout(timer); };
  }, [request]);
  const current = result?.request === request ? result : undefined;
  const offer = settings.find(s => s.model === current?.selected?.model) ?? settings.find(s => !s.reason) ?? settings[0];
  const unit = current?.selected?.unit, quote = current?.selected?.quote;
  const total =
    unit !== undefined && count > 0
      ? formatCredits(creditUnits(unit) * BigInt(count))
      : undefined;
  const authorized =
    total !== undefined &&
    creditUnits(total) <=
      creditUnits(
        studio.credits.exact?.available ?? String(studio.credits.available),
      );
  return {
    model: offer?.model ?? "",
    params: offer?.params ?? {},
    quote,
    unit,
    total,
    authorized,
    canSaveDraft: !selection.native4K || Boolean(offer && !offer.reason),
    cost:
      total !== undefined
        ? (authorized ? "✦ " : "积分不足 · ") + total
        : current?.error ||
          offer?.reason ||
          (request ? "报价中…" : "暂无报价"),
  };
}
