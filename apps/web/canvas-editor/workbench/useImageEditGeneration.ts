import { useState } from "react";
import { creditUnits } from "@fumiao/plugin-sdk/credit-amount.js";
import {
  evaluateFormConstraints,
  matches,
  normalizeForm,
  type FormValues,
  type Value,
} from "@fumiao/plugin-sdk/model-form";
import type { MediaQuote } from "../../studio/state";
import { defaults, type Studio } from "../types";
import { useMediaQuote } from "../useMediaQuote";

export type PreparedImage = {
  file?: File;
  fullSizeTemplate?: File;
  referenceOnly?: boolean;
  label?: string;
  panoramic?: boolean;
  width: number;
  height: number;
  prompt?: string;
  model?: string;
  params?: FormValues;
  authorization?: MediaQuote | Pick<MediaQuote, "price_revision">;
};

function closestGeometry(
  values: readonly Value[] | undefined,
  units: "ratio" | "pixels",
  width: number,
  height: number,
) {
  const dimensions = units === "ratio"
    ? /^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\s*$/
    : /^\s*(\d+)\s*[x×]\s*(\d+)\s*$/i;
  let best: { value: string; width: number; height: number } | undefined;
  let bestAspect = Infinity;
  let bestScale = Infinity;
  for (const value of values ?? []) {
    if (typeof value !== "string") continue;
    const pair = dimensions.exec(value);
    if (!pair) continue;
    const w = Number(pair[1]);
    const h = Number(pair[2]);
    if (!(w > 0 && Number.isFinite(w) && h > 0 && Number.isFinite(h))) continue;
    const aspect = Math.abs(Math.log((w / h) / (width / height)));
    const scale = units === "pixels" ? Math.abs(Math.log((w * h) / (width * height))) : 0;
    if (aspect < bestAspect || (aspect === bestAspect && scale < bestScale)) {
      best = { value, width: w, height: h };
      bestAspect = aspect;
      bestScale = scale;
    }
  }
  return best;
}

export function imageEditSettings(
  studio: Studio,
  model: string,
  media: string | string[],
  width: number,
  height: number,
  size = "",
  preferredSizes?: readonly string[],
  fallbackModel = model,
  kind: "image" | "video" = "image",
  overrides?: FormValues,
) {
  const inputs = Array.isArray(media) ? media : [media];
  const form = studio.model_forms[model || fallbackModel];
  const field = form?.fields.resolution;
  const effectiveSize =
    size ||
    (!form?.nativeResolution &&
      preferredSizes?.find((option) => field?.enum?.includes(option))) ||
    "";
  const nativeRatio = closestGeometry(form?.fields.aspect_ratio?.enum, "ratio", width, height);
  const resolutionExcludesSize = form?.mutuallyExclusive?.field === "size" &&
    form.mutuallyExclusive.alternatives.includes("resolution") && field?.enum?.includes(effectiveSize);
  const pixelSize = !nativeRatio && !form?.fields.ratio && !resolutionExcludesSize
    ? closestGeometry(form?.fields.size?.enum, "pixels", width, height)
    : undefined;
  const composition = nativeRatio ?? pixelSize;
  const ratio = closestGeometry(
    form?.fields.ratio?.enum ?? studio.ratios,
    "ratio",
    composition?.width ?? width,
    composition?.height ?? height,
  )?.value ?? "1:1";
  const params = form
    ? normalizeForm(
        form,
        {
          ratio,
          ...(nativeRatio && { aspect_ratio: nativeRatio.value }),
          ...(pixelSize && { size: pixelSize.value }),
          ...(effectiveSize && { resolution: effectiveSize }),
          ...overrides,
        },
        overrides?.quality !== undefined ? "quality" : effectiveSize ? "resolution" : undefined,
      )
    : { ratio };
  const rules = form && evaluateFormConstraints(form, params);
  const resolutions =
    !form?.nativeResolution && rules?.fields.resolution?.visible
      ? (field?.enum ?? []).map((value) => ({
          value: String(value),
          label: field?.optionLabels?.[String(value)] ?? String(value),
          disabled: Boolean(
            rules.fields.resolution.disabled ||
            rules.fields.resolution.disabledOptions[JSON.stringify(value)],
          ),
        }))
      : [];
  const refs = rules?.references;
  const incompatible = refs && (
    refs.min > inputs.length || refs.max < inputs.length || (refs.counts?.image ?? refs.max) < inputs.length
  );
  const published = studio.pricing.published?.some(
    (entry) => entry.model === model && entry.price.kind === kind,
  );
  const quoteItem =
    model && form && published && !incompatible
      ? { model, kind, params, refs: inputs, count: 1 }
      : null;
  const tiers = form?.tiers.filter((tier) =>
    matches(tier.when, {
      ratio,
      resolution: defaults.resolution,
      image_quality: defaults.image_quality,
      quality: defaults.quality,
      seconds: defaults.seconds,
      ...params,
    }),
  );
  const price =
    !published && model && tiers?.length === 1 && !incompatible
      ? studio.pricing.items.find((p) => p.key === model + "|" + tiers[0].tier)
          ?.amount
      : null;
  return {
    model,
    params: { ratio, ...params } as FormValues,
    published,
    resolutions,
    native: Boolean(form?.nativeResolution),
    quoteItem,
    price,
    reason: incompatible
      ? refs.reason || "当前模型不支持所选参考图数量"
      : undefined,
  };
}

export function useImageEditGeneration(
  studio: Studio,
  models: [string, string][],
  media: string,
  width: number,
  height: number,
  enabled: boolean,
  preferredSizes?: readonly string[],
) {
  const [selection, setSelection] = useState<string>();
  const [size, setSize] = useState("");
  const model =
    selection === ""
      ? ""
      : (models.find(([id]) => id === selection)?.[0] ?? models[0]?.[0] ?? "");
  const settings = imageEditSettings(
    studio,
    model,
    media,
    width,
    height,
    size,
    preferredSizes,
    models[0]?.[0],
  );
  const { published, price } = settings;
  const quote = useMediaQuote(
    enabled ? settings.quoteItem : null,
    studio.workspace_id,
    studio.pricing.revision,
  );
  const charge = published
    ? quote.authorization?.max_charge
    : price != null
      ? String(price)
      : undefined;
  const insufficient =
    charge !== undefined &&
    creditUnits(charge) >
      creditUnits(
        studio.credits.exact?.available ?? String(studio.credits.available),
      );
  const authorization = insufficient
    ? undefined
    : published
      ? quote.authorization
      : price != null
        ? { price_revision: studio.pricing.revision }
        : undefined;
  return {
    model,
    params: settings.params,
    authorization,
    resolutions: settings.resolutions,
    native: settings.native,
    setModel(id: string) {
      setSelection(id);
      setSize("");
    },
    setSize,
    cost:
      settings.reason ||
      (charge !== undefined
        ? (insufficient ? "积分不足 · " : "✦ ") + charge
        : quote.error || (published ? "报价中…" : "暂无报价")),
  };
}
