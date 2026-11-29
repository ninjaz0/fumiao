import { useRef, useState } from "react";
import { creditUnits } from "@fumiao/plugin-sdk/credit-amount.js";
import {
  defaultPosterSeconds,
  maxPosterSeconds,
} from "@fumiao/plugin-sdk/canvas-poster";
import type { FormValues } from "@fumiao/plugin-sdk/model-form";
import type { MediaQuote } from "../../studio/state";
import type { Studio } from "../types";
import { useMediaQuote } from "../useMediaQuote";
import { imageEditSettings } from "./useImageEditGeneration";
import "./animated-poster.css";

export type PosterRequest = {
  model: string;
  prompt: string;
  params: FormValues;
  sourceRatio: number;
  authorization?: MediaQuote | Pick<MediaQuote, "price_revision">;
};

export function AnimatedPoster({
  media,
  studio,
  models,
  save,
}: {
  media: string;
  studio: Studio;
  models: [string, string][];
  save: (request: PosterRequest) => Promise<void>;
}) {
  const [choice, setChoice] = useState("");
  const [resolution, setResolution] = useState("");
  const [image, setImage] = useState<HTMLImageElement>();
  const [motion, setMotion] = useState("");
  const [busy, setBusy] = useState(false),
    lock = useRef(false);
  const [error, setError] = useState("");
  const model =
    models.find(([id]) => id === choice)?.[0] ?? models[0]?.[0] ?? "";
  const form = studio.model_forms[model];
  const fieldName = form?.fields.resolution?.enum?.length
    ? "resolution"
    : "quality";
  const field = form?.fields[fieldName];
  const option =
    field?.enum?.find((v) => String(v) === resolution) ?? field?.default;
  const seconds = defaultPosterSeconds(
    form?.fields.seconds,
    studio.model_catalog?.[model]?.seconds,
  );
  const offer = imageEditSettings(
    studio,
    model,
    media,
    image?.naturalWidth ?? 1,
    image?.naturalHeight ?? 1,
    fieldName === "resolution" && option != null ? String(option) : "",
    undefined,
    model,
    "video",
    {
      ...(seconds !== undefined && { seconds }),
      ...(fieldName === "quality" && option != null && { quality: option }),
    },
  );
  const duration = Number(offer.params.seconds ?? seconds);
  const exportable = duration > 0 && duration <= maxPosterSeconds;
  const result = useMediaQuote(
    image && exportable ? offer.quoteItem : null,
    studio.workspace_id,
    studio.pricing.revision,
  );
  const charge = offer.published
    ? result.authorization?.max_charge
    : offer.price == null
      ? undefined
      : String(offer.price);
  const funded =
    exportable &&
    charge !== undefined &&
    creditUnits(charge) <=
      creditUnits(
        studio.credits.exact?.available ?? String(studio.credits.available),
      );
  const authorization = funded
    ? (result.authorization ?? { price_revision: studio.pricing.revision })
    : undefined;
  const waiting =
    exportable && !!offer.quoteItem && !result.authorization && !result.error;
  const cost =
    !exportable && model
      ? "当前参数不支持动态海报时长"
      : charge !== undefined
        ? (funded ? "✦ " : "积分不足 · ") + charge
        : result.error || offer.reason || (waiting ? "报价中…" : "暂无报价");
  async function submit(draft: boolean) {
    if (!image || lock.current || (!draft && !authorization)) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await save({
        model,
        params: { ...offer.params, seconds: exportable ? duration : 5 },
        sourceRatio: image.naturalWidth / image.naturalHeight,
        authorization: draft ? undefined : authorization,
        prompt: [
          "制作可无缝循环的动态海报。使用参考图片的原始比例、构图、文字和商品外观，固定首尾画面，使运动平滑衔接。",
          motion.trim() || "在前后景之间加入自然、细微的运动。",
        ].join("\n"),
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="wb-poster">
      <img
        className="wb-poster-source"
        src={"/media/" + encodeURIComponent(media)}
        alt="动态海报原图"
        onLoad={(e) => setImage(e.currentTarget)}
        onError={() => setError("无法读取原图")}
      />
      <form
        className="wb-poster-bar"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(false);
        }}
      >
        <input
          autoFocus
          aria-label="描述动态海报效果"
          placeholder="使用当前图片生成GIF，保持原图比例"
          maxLength={10000}
          value={motion}
          onChange={(e) => setMotion(e.target.value)}
        />
        {!!models.length && (
          <select
            aria-label="选择模型"
            value={model}
            onChange={(e) => {
              setChoice(e.target.value);
              setResolution("");
            }}
          >
            {models.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        )}
        {!!field?.enum?.length && (
          <select
            aria-label="分辨率"
            value={String(option ?? "")}
            onChange={(e) => setResolution(e.target.value)}
          >
            {field.enum.map((v) => (
              <option key={String(v)} value={String(v)}>
                {field.optionLabels?.[String(v)] ??
                  (/^\d{3,4}$/.test(String(v)) ? v + "P" : String(v))}
              </option>
            ))}
          </select>
        )}
        <small role="status">{cost}</small>
        <button
          type="submit"
          aria-label="生成动态海报"
          disabled={busy || !image || !authorization}
        >
          生成
        </button>
        {!authorization && !waiting && (
          <button
            className="wb-poster-draft"
            type="button"
            disabled={busy || !image}
            onClick={() => void submit(true)}
          >
            仅创建节点
          </button>
        )}
      </form>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
