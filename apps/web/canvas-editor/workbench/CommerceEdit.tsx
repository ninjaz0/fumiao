"use client";

import { useContext, useEffect, useRef, useState, type MouseEvent } from "react";
import {
  Check, ChevronDown, ImagePlus, LayoutGrid, Link, Link2Off, Pencil,
  Plus, Sparkles, Upload, X,
} from "lucide-react";
import { canvasSizeMax, canvasSizeMin, type CanvasImageSize } from "@fumiao/plugin-sdk/canvas-image-size.js";
import type { Studio } from "../types";
import { DismissModal } from "../dismiss-modal";
import type { WorkAsset } from "./CompositionEditor";
import { useCommerceQuote, type CommerceRequest, type CommerceTool } from "./commerce";
import { constrainSize, fitCustomSize } from "./multi-size";
import "./commerce-edit.css";

type Props = {
  tool: CommerceTool;
  media: string;
  assets: WorkAsset[];
  upload(file: File): Promise<WorkAsset>;
  studio: Studio;
  models: [string, string][];
  save(input: CommerceRequest): Promise<void>;
  close(): void;
};
const ratios = ["16:9", "4:3", "1:1", "3:4", "9:16"] as const;
type Ratio = (typeof ratios)[number] | "自定义";
const qualities = { "1.5K": "标准 1.5K", "2K": "高清 2K" } as const;
type Quality = keyof typeof qualities;
const views = ["默认", "正视", "侧视", "俯视"] as const;
const platforms = ["淘宝", "天猫", "京东", "Temu", "抖音电商", "国内其他", "亚马逊", "TikTok Shop", "Shopify", "海外其他"];
const languages = ["简体中文", "英语", "西班牙语", "韩语", "日语", "法语", "德语"];
const templates = [
  { name: "白底图", direction: "使用纯白背景，将完整商品居中展示，保留自然接触阴影。" },
  { name: "产品海报", direction: "以完整商品作视觉主体，给标题留出空间，文字与商品轮廓错开。" },
  { name: "商品摄影", direction: "使用摄影棚布光，呈现商品的真实颜色、轮廓和表面质感。" },
  { name: "场景展示", direction: "将商品置于符合实际用途的场景，保持合理的比例、光照和透视。" },
  { name: "细节特写", direction: "放大参考图中可见的关键局部，清晰表现材质、接缝或表面纹理。" },
  { name: "成分解析", direction: "依据商品描述和参考图已有的成分信息安排图文，仅标注有依据的内容。" },
  { name: "效果对比", direction: "根据提供的实际效果，用一致的角度和光照并列展示对比，保留原始条件。" },
  { name: "尺寸", direction: "用清晰的引线标注描述或参考图给出的商品尺寸，保留原单位。" },
  { name: "规格表", direction: "将描述和参考图中已知的型号、规格或选项排成易读的表格，保持单位一致。" },
] as const;
type Template = (typeof templates)[number]["name"];
const groups = [{ label: "主图", items: templates.slice(0, 3) }, { label: "卖点图", items: templates.slice(3) }];
type Menu = "refs" | "scene" | "templates" | "size" | "ratio" | "quality";
const descriptionLimit = 3000;
const mediaUrl = (id: string) => "/media/" + encodeURIComponent(id);
const thumbUrl = (id: string) => mediaUrl(id) + "?variant=thumb";

function presetSize(ratio: (typeof ratios)[number], quality: Quality) {
  const [width, height] = {
    "16:9": [2560, 1440], "4:3": [2304, 1728], "1:1": [2048, 2048],
    "3:4": [1728, 2304], "9:16": [1440, 2560],
  }[ratio];
  const scale = quality === "2K" ? 1 : 0.75;
  return { width: width * scale, height: height * scale };
}

function CustomDimensions({ size, change }: { size: CanvasImageSize; change(v: CanvasImageSize): void }) {
  const [locked, setLocked] = useState(false);
  const [draft, setDraft] = useState<{ axis: keyof CanvasImageSize; value: string }>();
  function commit() {
    if (!draft) return;
    const { axis, value } = draft;
    const next = Number(value);
    if (value.trim() && Number.isFinite(next) && next > 0) {
      const factor = next / size[axis];
      const other = axis === "width" ? size.height : size.width;
      change(locked ? fitCustomSize(size.width * factor, size.height * factor)
        : { ...size, [axis]: constrainSize(next, other) });
    }
    setDraft(undefined);
  }
  function field(axis: keyof CanvasImageSize) {
    return <label><span>{axis === "width" ? "W" : "H"}</span>
      <input aria-label={axis === "width" ? "宽度" : "高度"} type="number" inputMode="numeric"
        min={canvasSizeMin} max={canvasSizeMax} value={draft?.axis === axis ? draft.value : size[axis]}
        onChange={e => setDraft({ axis, value: e.target.value })} onBlur={commit}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} />
      <span>px</span></label>;
  }
  return <div className="wb-commerce-dimensions">
    {field("width")}
    <button type="button" aria-label="锁定比例" aria-pressed={locked} onClick={() => setLocked(!locked)}>
      {locked ? <Link size={15} /> : <Link2Off size={15} />}
    </button>
    {field("height")}
  </div>;
}

function SizeControls({ ratio, quality, size, chooseRatio, chooseQuality, changeSize, custom, show }: {
  ratio: Ratio; quality: Quality; size: CanvasImageSize; custom?: boolean; show?: Menu;
  chooseRatio(v: Ratio): void; chooseQuality(v: Quality): void; changeSize(v: CanvasImageSize): void;
}) {
  return <>
    {show !== "quality" && <fieldset className="wb-commerce-field"><legend>尺寸</legend>
      <div className="wb-commerce-options">
        {(custom ? [...ratios, "自定义" as const] : ratios).map(r =>
          <button type="button" key={r} aria-label={r} aria-pressed={ratio === r} onClick={() => chooseRatio(r)}>
            <span>{r}</span>{r !== "自定义" && <small>{presetSize(r, quality).width} × {presetSize(r, quality).height}</small>}
          </button>
        )}
      </div>
      {ratio === "自定义" && <CustomDimensions size={size} change={changeSize} />}
    </fieldset>}
    {show !== "ratio" && <fieldset className="wb-commerce-field"><legend>清晰度</legend>
      <div className="wb-commerce-options">
        {(Object.keys(qualities) as Quality[]).map(q =>
          <button type="button" key={q} aria-pressed={quality === q} onClick={() => chooseQuality(q)}>{qualities[q]}</button>
        )}
      </div>
    </fieldset>}
  </>;
}

function ChoiceSelect({ label, value, options, change }: {
  label: string; value: string; options: string[]; change(value: string): void;
}) {
  return <label className="wb-commerce-select">
    <select aria-label={label} value={value} onChange={e => change(e.target.value)}>
      {options.map(option => <option key={option}>{option}</option>)}
    </select>
    <ChevronDown size={11} aria-hidden="true" />
  </label>;
}

export function CommerceEdit({ tool, media, assets, upload, studio, models, save, close }: Props) {
  const dismiss = useContext(DismissModal) ?? close;
  const suite = tool === "商品套图";
  const replace = tool === "商品替换";
  const [extraRefs, setExtraRefs] = useState<WorkAsset[]>([]);
  const [scene, setScene] = useState<WorkAsset>();
  const [view, setView] = useState<(typeof views)[number]>("默认");
  const [ratio, setRatio] = useState<Ratio>("1:1");
  const [quality, setQuality] = useState<Quality>("2K");
  const [replacementQuality, setReplacementQuality] = useState<"2K" | "4K">("2K");
  const [customSize, setCustomSize] = useState<CanvasImageSize>({ width: 2048, height: 2048 });
  const [original, setOriginal] = useState<CanvasImageSize>();
  const [selected, setSelected] = useState<Template[]>(["白底图"]);
  const [platform, setPlatform] = useState(platforms[0]);
  const [language, setLanguage] = useState(languages[0]);
  const [description, setDescription] = useState("");
  const expansion = useRef("");
  const [menu, setMenu] = useState<Menu | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const popover = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const locked = useRef(false);
  const maxRefs = replace ? 2 : 6;
  const sceneId = replace && scene ? scene.id : media;
  const refs = [sceneId, ...extraRefs.map(asset => asset.id)];
  const sourceTitle = scene?.title || assets.find(a => a.id === media)?.title || (replace ? "原场景" : "原商品图");
  const excluded = menu === "scene" ? extraRefs[0]?.id : sceneId;
  const library = assets.filter(a => a.kind === "image" && a.id !== excluded);
  const native4K = replace && replacementQuality === "4K";
  const ratioScale = original ? (native4K ? 4096 : 2048) / Math.max(original.width, original.height) : 1;
  const size = replace && original ? (native4K ?
    { width: Math.max(1, Math.round(original.width * ratioScale)), height: Math.max(1, Math.round(original.height * ratioScale)) } :
    fitCustomSize(original.width * ratioScale, original.height * ratioScale))
    : ratio === "自定义" ? customSize : presetSize(ratio, quality);
  const chosen = templates.filter(t => selected.includes(t.name));
  const quote = useCommerceQuote(studio, models, { refs, ...size, resolution: replace ? replacementQuality : quality, native4K,
    count: suite ? chosen.length : replace && !extraRefs.length ? 0 : 1 });
  const ready = !!original && (!replace || extraRefs.length === 1) && (!suite || (chosen.length > 0 && !!description.trim()));
  const busy = saving || loading;
  const generateLabel = suite ? "生成商品套图" : replace ? "生成商品替换图" : "生成商品主图";

  useEffect(() => {
    if (!menu) return;
    const outside = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && !popover.current?.contains(target) && !trigger.current?.contains(target)) setMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setMenu(null);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [menu]);

  function toggle(which: Menu, event: MouseEvent<HTMLButtonElement>) {
    trigger.current = event.currentTarget;
    setMenu(menu === which ? null : which);
  }
  function finishMenu() {
    setMenu(null);
    trigger.current?.focus();
  }
  function chooseAsset(asset: WorkAsset) {
    if (asset.id === excluded || asset.kind !== "image") return;
    if (menu === "scene") {
      if (asset.id !== sceneId) { setOriginal(undefined); setScene(asset); }
      setError("");
      finishMenu();
      return;
    }
    setExtraRefs(current => {
      if (replace) return [asset];
      if (current.some(a => a.id === asset.id)) return current.filter(a => a.id !== asset.id);
      return current.length < maxRefs - 1 ? [...current, asset] : current;
    });
    setError("");
    if (replace) finishMenu();
  }
  async function importRefs(files: File[]) {
    if (!files.length || locked.current) return;
    locked.current = true;
    setLoading(true);
    setError("");
    try {
      const free = replace ? 1 : maxRefs - refs.length;
      if (files.length > free) throw new Error(replace ? "请选择一张商品参考图" : "最多添加 6 张商品参考图");
      for (const file of files) {
        if (!file.type.startsWith("image/") && !/\.(jpe?g|png|webp|heic|heif|avif|tiff?|bmp|gif)$/i.test(file.name))
          throw new Error("请选择图片文件");
        const asset = await upload(file);
        if (asset.kind !== "image" || asset.id === excluded) throw new Error("场景原图和商品图需使用不同的图片");
        if (menu === "scene") {
          if (asset.id !== sceneId) { setOriginal(undefined); setScene(asset); }
        } else {
          setExtraRefs(current => replace ? [asset] : current.some(a => a.id === asset.id) ? current : [...current, asset]);
        }
      }
      setMenu(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "商品参考图上传失败");
    } finally {
      locked.current = false;
      setLoading(false);
    }
  }
  function expand() {
    const base = expansion.current && description.endsWith(expansion.current)
      ? description.slice(0, -expansion.current.length).trim() : description.trim();
    if (!base) return;
    const brief = "\n\n面向" + platform + "的商品详情页，保持参考图中的商品造型、配色与包装一致。" +
      chosen.map(t => "制作「" + t.name + "」时，" + t.direction).join("") + "画面中的文案使用" + language + "。";
    expansion.current = brief.slice(0, descriptionLimit - base.length);
    setDescription(base + expansion.current);
  }
  async function submit(generate: boolean) {
    if (!ready || locked.current || !quote.canSaveDraft || (generate && !quote.authorized)) return;
    locked.current = true;
    setSaving(true);
    setError("");
    const details = description.trim();
    const outputs = suite ? chosen.map(t => ({
      title: "商品套图 · " + t.name,
      prompt: "为" + platform + "制作商品套图中的「" + t.name + "」，图中文案使用" + language +
        "。商品描述为「" + details + "」。\n" + t.direction + "整组保持参考商品的外观、包装和色彩一致。",
    })) : replace ? [{
      title: "商品替换",
      prompt: "第一张参考图是原场景，第二张是要替换进去的商品。将场景中的原商品替换成第二张图中的商品，保持其外观、标识和包装，与原场景的尺度、透视、光照和接触阴影匹配。保留其余背景和构图。" +
        (details ? "\n按以下要求替换商品。\n" + details : ""),
    }] : [{
      title: "商品主图",
      prompt: "依据参考图制作一张电商主图，保持商品的外形、材质、颜色、包装与标识。让完整商品清晰可辨，背景简洁。" +
        (view === "默认" ? "沿用适合展示商品的自然视角。" : "从" + view + "视角拍摄。"),
    }];
    try {
      await save({ refs, ...size, model: quote.model, params: quote.params, outputs,
        unit: quote.unit, total: quote.total, quote: quote.quote, native4K, generate });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存商品图节点失败");
    } finally {
      locked.current = false;
      setSaving(false);
    }
  }

  const controls = <SizeControls ratio={ratio} quality={quality} size={size} custom={!suite} show={menu ?? undefined}
    chooseRatio={next => {
      if (next === "自定义" && ratio !== next) setCustomSize(size);
      setRatio(next);
      if (!suite && next !== "自定义") finishMenu();
    }}
    chooseQuality={next => { setQuality(next); if (!suite) finishMenu(); }} changeSize={setCustomSize} />;
  const refStrip = <div className="wb-commerce-thumbs">
    {!replace && <img src={thumbUrl(media)} alt={sourceTitle} title={sourceTitle} />}
    {extraRefs.map(asset => <span className="wb-commerce-thumb" key={asset.id}>
      <img src={thumbUrl(asset.id)} alt={asset.title} title={asset.title} />
      <button type="button" aria-label={"移除参考图 " + asset.title} disabled={busy}
        onClick={() => setExtraRefs(current => current.filter(a => a.id !== asset.id))}><X size={10} /></button>
    </span>)}
    {!suite && (replace || refs.length < maxRefs) && <button type="button" className="wb-commerce-add" aria-label="添加商品参考图"
      aria-expanded={menu === "refs"} disabled={busy} onClick={e => toggle("refs", e)}><Plus size={19} /></button>}
  </div>;
  const actions = <div className="wb-commerce-actions">
    <span className="wb-commerce-cost" role="status" title={quote.cost}>{quote.cost}</span>
    <button type="button" className="wb-commerce-draft" disabled={!ready || !quote.canSaveDraft || busy} onClick={() => { void submit(false); }}>仅创建节点</button>
    <button type="submit" className="wb-commerce-generate" aria-label={generateLabel} disabled={!ready || !quote.authorized || busy}>
      {saving ? "保存中…" : suite && chosen.length > 1 ? "生成 " + chosen.length + " 张" : "生成"}
    </button>
  </div>;
  const preview = <img key={sceneId} src={mediaUrl(sceneId)} alt={replace ? "场景原图" : sourceTitle} onLoad={e => {
        const image = e.currentTarget;
        setOriginal({ width: image.naturalWidth, height: image.naturalHeight });
      }} onError={() => { setOriginal(undefined); setError("原图加载失败，请重新打开"); }} />;
  return <div className={"wb-commerce " + (suite ? "wb-commerce-suite" : replace ? "wb-commerce-replace" : "wb-commerce-hero")}>
    {!replace && <figure className="wb-commerce-source">{preview}</figure>}
    <form className="wb-commerce-panel" onSubmit={e => { e.preventDefault(); void submit(true); }}>
      {suite ? <>
        <div className="wb-commerce-suite-top">
          <button type="button" aria-label="编辑商品参考" aria-expanded={menu === "refs"} onClick={e => toggle("refs", e)}>
            <img src={thumbUrl(media)} alt="" /><span>编辑商品参考</span>
            {refs.length > 1 && <span className="wb-commerce-count">{refs.length}</span>}<Pencil size={12} />
          </button>
          <button type="button" aria-label="套图模板" aria-expanded={menu === "templates"} onClick={e => toggle("templates", e)}>
            <LayoutGrid size={14} />套图模板 <span className="wb-commerce-count">{chosen.length}</span><ChevronDown size={12} />
          </button>
        </div>
        <textarea aria-label="商品描述" placeholder="描述商品及卖点，生成配套商品图" value={description}
          maxLength={descriptionLimit} onChange={e => setDescription(e.target.value)} />
        <footer className="wb-commerce-suite-bar">
          <ChoiceSelect label="电商平台" value={platform} options={platforms} change={setPlatform} />
          <ChoiceSelect label="套图语言" value={language} options={languages} change={setLanguage} />
          <button type="button" className="wb-commerce-chip" aria-label="尺寸与清晰度" aria-expanded={menu === "size"}
            onClick={e => toggle("size", e)}>{ratio} · {quality}<ChevronDown size={11} /></button>
          <button type="button" className="wb-commerce-expand" aria-label="扩写" disabled={!description.trim() || busy || !chosen.length}
            onClick={expand}><Sparkles size={13} />扩写</button>
          {actions}
        </footer>
      </> : <>
        {replace ? <>
          <fieldset className="wb-commerce-field wb-replacement-images"><legend>商品替换</legend>
            <button type="button" className="wb-commerce-source wb-replacement-slot" aria-label="更换场景原图"
              aria-expanded={menu === "scene"} disabled={busy} onClick={e => toggle("scene", e)}>
              {preview}<span>场景原图</span>
            </button>
            <button type="button" className="wb-replacement-slot" aria-label="添加商品图" aria-expanded={menu === "refs"}
              disabled={busy} onClick={e => toggle("refs", e)}>
              {extraRefs[0] ? <><img src={thumbUrl(extraRefs[0].id)} alt={extraRefs[0].title}/><span>商品图</span></> : <>
                <i><ImagePlus size={19}/></i><b>添加商品图</b><small>选择需要替换进去的商品图片</small>
              </>}
            </button>
          </fieldset>
          <label className="wb-commerce-notes">补充要求
            <textarea aria-label="补充要求" placeholder="描述希望调整的内容（选填）" maxLength={descriptionLimit}
              value={description} onChange={e => setDescription(e.target.value)} />
          </label>
          <label className="wb-commerce-select wb-replacement-quality">
            <select aria-label="替换图清晰度" value={replacementQuality} onChange={e => setReplacementQuality(e.target.value as "2K" | "4K")}>
              <option value="2K">高清（2K）</option><option value="4K">超清（4K）</option>
            </select><ChevronDown size={12} aria-hidden="true"/>
          </label>
        </> : <>
          <fieldset className="wb-commerce-field"><legend>参考图<small>{refs.length}/6</small></legend>{refStrip}</fieldset>
          <fieldset className="wb-commerce-field"><legend>视角</legend><div className="wb-commerce-options wb-commerce-perspectives">
            {views.map(v => <button type="button" key={v} aria-pressed={view === v} onClick={() => setView(v)}>{v}</button>)}
          </div></fieldset>
          <div className="wb-commerce-specs">
            <div><span>尺寸</span><button type="button" aria-label="尺寸" aria-expanded={menu === "ratio"}
              onClick={e => toggle("ratio", e)}><span>{ratio}</span><small>{size.width} × {size.height}</small><ChevronDown size={12} /></button></div>
            <div><span>清晰度</span><button type="button" aria-label="清晰度" aria-expanded={menu === "quality"}
              onClick={e => toggle("quality", e)}>{qualities[quality]}<ChevronDown size={12} /></button></div>
          </div>
        </>}
        <footer className="wb-commerce-submit"><button type="button" className="wb-commerce-cancel" onClick={dismiss}>取消</button>{actions}</footer>
      </>}
      {error && <p className="wb-commerce-error" role="alert">{error}</p>}
      {menu && <div className={"wb-commerce-popover is-" + menu} ref={popover}>
        {menu === "templates" ? <>
          {groups.map(({ label, items }) =>
            <fieldset className="wb-commerce-field" key={label}><legend>{label}</legend>
              <div className="wb-commerce-checks">{items.map(t =>
                <label key={t.name}><input type="checkbox" checked={selected.includes(t.name)}
                  onChange={e => {
                    const checked = e.currentTarget.checked;
                    setSelected(current => checked ? [...current, t.name] : current.filter(name => name !== t.name));
                  }} />
                  {t.name}</label>)}</div>
            </fieldset>)}
        </> : menu !== "refs" && menu !== "scene" ? controls : <>
          <div className="wb-commerce-picker-head"><strong>{menu === "scene" ? "场景原图" : "商品参考图"}</strong>
            <button type="button" aria-label="完成选择" onClick={finishMenu}><Check size={16} />完成</button>
          </div>
          {suite && <div className="wb-commerce-chosen">{refStrip}</div>}
          <button type="button" className="wb-commerce-upload" disabled={busy || (!replace && refs.length >= maxRefs)}
            onClick={() => fileInput.current?.click()}><Upload size={16} />{loading ? "上传中…" : menu === "scene" ? "上传场景原图" : "上传商品参考图"}</button>
          <input type="file" aria-label={menu === "scene" ? "上传场景原图" : "上传商品参考图"} accept="image/*,.heic,.heif,.tif,.tiff" multiple={!replace}
            ref={fileInput} hidden disabled={busy} onChange={e => {
              const files = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              void importRefs(files);
            }} />
          <div className="wb-commerce-library" role="group" aria-label="私有图片素材">
            {library.map(asset => {
              const active = menu === "scene" ? sceneId === asset.id : extraRefs.some(a => a.id === asset.id);
              return <button type="button" key={asset.id} aria-label={asset.title} aria-pressed={active}
                disabled={busy || (!replace && !active && refs.length >= maxRefs)} onClick={() => chooseAsset(asset)}>
                <img src={thumbUrl(asset.id)} alt="" loading="lazy" />
                {active && <span><Check size={12} /></span>}<small>{asset.title}</small>
              </button>;
            })}
          </div>
        </>}
      </div>}
    </form>
  </div>;
}
