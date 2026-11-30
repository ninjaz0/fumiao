import { useEffect, useRef, useState } from "react";
import { Check, Link, Link2Off, Pencil, Plus, Trash2 } from "lucide-react";
import {
  creditUnits,
  formatCredits,
} from "@fumiao/plugin-sdk/credit-amount.js";
import {
  canvasSizeMin,
  canvasSizeMax,
  validCanvasImageSize,
} from "@fumiao/plugin-sdk/canvas-image-size.js";
import type { Studio } from "../types";
import { useMediaQuotes } from "../useMediaQuote";
import { imageEditSettings } from "./useImageEditGeneration";
import {
  constrainSize,
  fitCustomSize,
  readCustomSizes,
  sizePresets,
  type SizeBatch,
  type SizePreset,
} from "./multi-size";
import "./multi-size.css";

function CustomSizeForm({
  initial,
  close,
  save,
}: {
  initial: SizePreset;
  close: () => void;
  save: (preset: SizePreset) => void;
}) {
  const [name, setName] = useState(initial.name),
    [width, setWidth] = useState(String(initial.width)),
    [height, setHeight] = useState(String(initial.height));
  const [ratio, setRatio] = useState<number | null>(null);
  function dimensions(axis: "width" | "height") {
    const w = Number(width) || initial.width,
      h = Number(height) || initial.height;
    if (ratio)
      return fitCustomSize(
        axis === "width" ? w : h * ratio,
        axis === "width" ? w / ratio : h,
      );
    const other = Math.round(
      Math.min(
        canvasSizeMax,
        Math.max(canvasSizeMin, axis === "width" ? h : w),
      ),
    );
    return axis === "width"
      ? { width: constrainSize(w, other), height: other }
      : { width: other, height: constrainSize(h, other) };
  }
  function commit(axis: "width" | "height") {
    const value = dimensions(axis);
    setWidth(String(value.width));
    setHeight(String(value.height));
  }
  return (
    <form
      className="wb-size-form"
      role="dialog"
      aria-label={initial.name ? "编辑自定义尺寸" : "新增自定义尺寸"}
      onSubmit={(e) => {
        e.preventDefault();
        if (
          name.trim() &&
          validCanvasImageSize({ width: Number(width), height: Number(height) })
        )
          save({
            ...initial,
            name: name.trim(),
            width: Number(width),
            height: Number(height),
          });
      }}
    >
      <label>
        尺寸名称
        <input
          autoFocus
          placeholder="输入尺寸名称"
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <span>尺寸</span>
      <div className="wb-size-inputs">
        <label>
          W
          <input
            aria-label="宽度"
            type="number"
            inputMode="numeric"
            value={width}
            onChange={(e) => setWidth(e.target.value)}
            onBlur={() => commit("width")}
          />
        </label>
        <button
          type="button"
          aria-label="约束比例"
          aria-pressed={ratio !== null}
          onClick={() => {
            if (ratio !== null) {
              setRatio(null);
              return;
            }
            const cur = dimensions("width");
            setRatio(cur.width / cur.height);
          }}
        >
          {ratio ? <Link size={16} /> : <Link2Off size={16} />}
        </button>
        <label>
          H
          <input
            aria-label="高度"
            type="number"
            inputMode="numeric"
            value={height}
            onChange={(e) => setHeight(e.target.value)}
            onBlur={() => commit("height")}
          />
        </label>
        <small>PX</small>
      </div>
      <div className="wb-size-form-actions">
        <button type="button" onClick={close}>
          取消
        </button>
        <button type="submit" disabled={!name.trim()}>
          保存
        </button>
      </div>
    </form>
  );
}

export function MultiSizeEdit({
  media,
  studio,
  models,
  save,
}: {
  media: string;
  studio: Studio;
  models: [string, string][];
  save: (batch: SizeBatch) => Promise<void>;
}) {
  const storageKey =
    "fm-canvas-custom-sizes-" + studio.me.id + "-" + studio.workspace_id;
  const [custom, setCustom] = useState(() => readCustomSizes(storageKey));
  const [selected, setSelected] = useState<string[]>([]);
  const [form, setForm] = useState<SizePreset | null>(null),
    [priceMenu, setPriceMenu] = useState(false);
  const [local, setLocal] = useState(!models.length),
    [model, setModel] = useState(models[0]?.[0] || "");
  const [image, setImage] = useState<HTMLImageElement>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const lock = useRef(false),
    footer = useRef<HTMLElement>(null);
  const active = [...sizePresets, ...custom].filter((p) =>
    selected.includes(p.id),
  );
  const settings = active.map((p) =>
    imageEditSettings(studio, model, media, p.width, p.height, "", [
      "2K",
      "1K",
      "4K",
    ]),
  );
  const batch = useMediaQuotes(
    image && !local && settings.every((s) => s.quoteItem)
      ? settings.flatMap((s) => (s.quoteItem ? [s.quoteItem] : []))
      : null,
    studio.workspace_id,
    studio.pricing.revision,
  );
  const outputs = active.map((preset, i) => ({
    preset,
    params: settings[i].params,
    quote: batch.quotes?.[i]?.authorization,
    charge: local
      ? "0"
      : settings[i].published
        ? batch.quotes?.[i]?.authorization?.max_charge
        : settings[i].price == null
          ? undefined
          : String(settings[i].price),
  }));
  const total = outputs.every((o) => o.charge !== undefined)
    ? formatCredits(
        outputs.reduce((sum, o) => sum + creditUnits(o.charge!), 0n),
      )
    : undefined;
  const funded =
    total !== undefined &&
    creditUnits(total) <=
      creditUnits(
        studio.credits.exact?.available ?? String(studio.credits.available),
      );
  const quoteIssue =
    settings.find((s) => s.reason)?.reason ||
    batch.error ||
    batch.quotes?.find((s) => s.error)?.error;
  const cost =
    total !== undefined
      ? (funded ? "✦ " : "积分不足 · ") + total
      : quoteIssue ||
        (model && settings.every((s) => s.quoteItem) ? "报价中…" : "暂无报价");
  useEffect(() => {
    if (!form && !priceMenu) return;
    function remove(e: PointerEvent) {
      if (!footer.current?.contains(e.target as Node)) {
        setForm(null);
        setPriceMenu(false);
      }
    }
    document.addEventListener("pointerdown", remove);
    return () => document.removeEventListener("pointerdown", remove);
  }, [form, priceMenu]);
  function setSizes(items: SizePreset[]) {
    setCustom(items);
    try {
      localStorage.setItem(storageKey, JSON.stringify(items));
    } catch {
      setError("自定义尺寸可在本次编辑中使用，浏览器未能保存设置");
    }
  }
  function toggle(id: string) {
    setSelected((s) =>
      s.includes(id) ? s.filter((v) => v !== id) : [...s, id],
    );
  }
  async function apply() {
    if (
      !image ||
      !active.length ||
      !funded ||
      total === undefined ||
      lock.current
    )
      return;
    lock.current = true;
    setBusy(true);
    setError("");
    setPriceMenu(false);
    try {
      await save({
        outputs,
        model,
        total,
        local,
        image,
        revision: outputs[0]?.quote?.price_revision ?? studio.pricing.revision,
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div
      className="wb-size-editor"
      onKeyDown={(e) => {
        if (e.key === "Escape" && (form || priceMenu)) {
          e.preventDefault();
          e.stopPropagation();
          setForm(null);
          setPriceMenu(false);
        }
      }}
    >
      <img
        className="wb-size-source"
        src={"/media/" + encodeURIComponent(media)}
        alt="多尺寸参考图"
        onLoad={(e) => setImage(e.currentTarget)}
        onError={() => setError("无法读取参考图")}
      />
      <section className="wb-size-panel">
        <h3>
          {active.length ? "选择画面比例（" + active.length + "）" : "选择尺寸"}
        </h3>
        <div className="wb-size-list" role="group" aria-label="选择尺寸">
          {[...sizePresets, ...custom].map((p) => {
            const checked = selected.includes(p.id),
              editable = custom.some((v) => v.id === p.id);
            const scale = 12 / Math.max(p.width, p.height);
            return (
              <div
                key={p.id}
                className="wb-size-row"
                data-selected={checked || undefined}
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  aria-label={p.name}
                  onClick={() => toggle(p.id)}
                  disabled={busy}
                >
                  <span className="wb-size-icon">
                    <i
                      style={{
                        width: p.width * scale,
                        height: p.height * scale,
                      }}
                    />
                  </span>
                  <span>{p.name}</span>
                  <small>
                    {p.width}x{p.height}px
                  </small>
                  {checked && <Check size={15} />}
                </button>
                {editable && (
                  <div className="wb-size-actions">
                    <button
                      aria-label={"编辑 " + p.name}
                      disabled={busy}
                      onClick={() => {
                        setPriceMenu(false);
                        setForm(p);
                      }}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      aria-label={"删除 " + p.name}
                      disabled={busy}
                      onClick={() => {
                        setSizes(custom.filter((item) => item.id !== p.id));
                        setSelected(selected.filter((id) => id !== p.id));
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <footer ref={footer}>
          <button
            className="wb-add-size"
            aria-expanded={!!form}
            disabled={busy || !image}
            onClick={() => {
              if (form) {
                setForm(null);
                return;
              }
              setPriceMenu(false);
              setForm({
                id: crypto.randomUUID(),
                name: "",
                ...fitCustomSize(image!.naturalWidth, image!.naturalHeight),
              });
            }}
          >
            <Plus size={16} />
            新增自定义尺寸
          </button>
          <button
            className="wb-size-price"
            aria-label={"生成方式与积分 " + cost}
            aria-expanded={priceMenu}
            onClick={() => {
              setForm(null);
              setPriceMenu(!priceMenu);
            }}
          >
            {cost}
          </button>
          <button
            className="primary"
            disabled={!image || !active.length || !funded || busy}
            onClick={() => void apply()}
          >
            {busy ? "处理中…" : "生成"}
          </button>
          {form && (
            <CustomSizeForm
              key={form.id}
              initial={form}
              close={() => setForm(null)}
              save={(p) => {
                const found = custom.some((i) => i.id === p.id);
                setSizes(
                  found
                    ? custom.map((i) => (i.id === p.id ? p : i))
                    : [...custom, p],
                );
                if (!selected.includes(p.id)) setSelected([...selected, p.id]);
                setForm(null);
              }}
            />
          )}
          {priceMenu && (
            <div className="wb-size-method" role="group" aria-label="生成方式">
              <button
                aria-pressed={!local}
                disabled={!models.length}
                onClick={() => {
                  setLocal(false);
                  setPriceMenu(false);
                }}
              >
                智能生成
              </button>
              {models.length > 1 && (
                <select
                  aria-label="多尺寸模型"
                  value={model}
                  onChange={(e) => {
                    setModel(e.target.value);
                    setLocal(false);
                    setPriceMenu(false);
                  }}
                >
                  {models.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              )}
              <button
                aria-pressed={local}
                onClick={() => {
                  setLocal(true);
                  setPriceMenu(false);
                }}
              >
                按原图适配 · 0 积分
              </button>
            </div>
          )}
        </footer>
        {error && <p role="alert">{error}</p>}
      </section>
    </div>
  );
}
