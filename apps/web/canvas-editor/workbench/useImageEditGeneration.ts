import { useState } from "react";
import { creditUnits } from "@fumiao/plugin-sdk/credit-amount.js";
import {
  evaluateFormConstraints,
  matches,
  normalizeForm,
  type FormValues,
} from "@fumiao/plugin-sdk/model-form";
import type { MediaQuote } from "../../studio/state";
import { defaults, type Studio } from "../types";
import { useMediaQuote } from "../useMediaQuote";

export type PreparedImage = {
  file?: File;
  label?: string;
  panoramic?: boolean;
  width: number;
  height: number;
  prompt?: string;
  model?: string;
  params?: FormValues;
  authorization?: MediaQuote | Pick<MediaQuote, "price_revision">;
};

export function imageEditSettings(
  studio: Studio,
  model: string,
  media: string,
  width: number,
  height: number,
  size = "",
  preferredSizes?: readonly string[],
  fallbackModel = model,
) {
  const form = studio.model_forms[model || fallbackModel];
  const ratios = (form?.fields.ratio?.enum ?? studio.ratios)
    .map(String)
    .filter((r) => /^\d+:\d+$/.test(r));
  const distance = (r: string) => {
    const [w, h] = r.split(":").map(Number);
    return Math.abs(Math.log((w * height) / (h * width)));
  };
  const ratio = ratios.reduce(
    (best, r) => (distance(r) < distance(best) ? r : best),
    ratios[0] || "1:1",
  );
  const field = form?.fields.resolution;
  const effectiveSize =
    size ||
    (!form?.nativeResolution &&
      preferredSizes?.find((option) => field?.enum?.includes(option))) ||
    "";
  const params = form
    ? normalizeForm(
        form,
        effectiveSize ? { ratio, resolution: effectiveSize } : { ratio },
        effectiveSize ? "resolution" : undefined,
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
  const incompatible =
    refs && (refs.min > 1 || refs.max < 1 || (refs.counts?.image ?? 1) < 1);
  const published = studio.pricing.published?.some(
    (entry) => entry.model === model && entry.price.kind === "image",
  );
  const quoteItem =
    model && form && published && !incompatible
      ? { model, kind: "image", params, refs: [media], count: 1 }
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
      ? refs.reason || "当前模型不支持单张参考图"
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
