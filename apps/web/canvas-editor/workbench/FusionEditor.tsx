import {
  useEffect, useLayoutEffect, useRef, useState,
  type CSSProperties, type KeyboardEvent, type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import { useDialogExit } from "../../app/dialog-motion";
import {
  ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, Brush, Check, ChevronDown,
  Copy, Crop, Download, Ellipsis, Eraser, Eye, EyeOff, FlipHorizontal2,
  FlipVertical2, FolderOpen, Frame, ImagePlus, Layers, Maximize, Minus,
  MousePointer2, MoveUpRight, Plus, Redo2, RotateCw, Scissors, Search,
  SlidersHorizontal, Sparkles, Trash2, Type, Undo2, Upload, WandSparkles, X,
  type LucideIcon,
} from "lucide-react";
import { fusionLimits, truncateCanvasLabel, type TrackItem, type Workbench } from "@fumiao/web-compat/canvas-workbench";
import type { CanvasExportFormat } from "../api";
import type { Studio } from "../types";
import type { WorkAsset } from "./CompositionEditor";
import { FusionSurface, type FusionSurfaceHandle, type FusionTool } from "./FusionSurface";
import { clamp, layerBox, rotatedSize } from "./fusion-render";
import { fusionDimensions, fusionPixels, fusionRatio } from "./fusion-snapshot";
import { assetClip } from "./sequence";
import { loadRaster } from "./raster-edit";
import { useImageEditGeneration, type PreparedImage } from "./useImageEditGeneration";
import "./fusion-editor.css";

const ImageEditor = dynamic(() => import("./ImageEditor").then(m => m.ImageEditor), { ssr: false });
const CutoutEditor = dynamic(() => import("./CutoutEditor"), { ssr: false });
const GuidedImageEdit = dynamic(() => import("./GuidedImageEdit").then(m => m.GuidedImageEdit), { ssr: false });
const maxLayers = 64;
const rasterExtension = /\.(avif|bmp|gif|hei[cf]|jpe?g|png|tiff?|webp)$/i;
const promptPlaceholder = "请描述融合后的构图、风格与光影";
const needsTwoImages = "请添加至少 2 张图片，才能生成融图";
const zoomSteps = [.25, .5, .75, 1, 1.25, 1.5, 2, 3, 4];
const drawingTools = [
  ["pen", "画笔", Brush], ["arrow", "箭头", MoveUpRight],
  ["text", "文字", Type], ["erase", "橡皮擦", Eraser],
] as const;
type Menu = "center-add" | "toolbar-add" | "import" | "layer" | "output" | "mode" | "style" | "model" | "zoom";
type LayerEdit = { item: TrackItem; tool: "智能改图" | "抠图" | "裁剪" };
type Props = {
  signal: AbortSignal;
  data: Workbench;
  assets: WorkAsset[];
  change: (value: Workbench) => void;
  upload: (file: File, format?: CanvasExportFormat) => Promise<WorkAsset>;
  studio: Studio;
  models: [string, string][];
  onMerge: (file: File, stillOpen: () => boolean) => Promise<void>;
  onGenerate: (prepared: PreparedImage, stillOpen: () => boolean) => Promise<void>;
  close: () => void;
  deferRemoteRefresh: () => () => void;
  compact: { width: number; height: number };
  initialFull?: boolean;
};

function Action({ label, icon: Icon, caption, onClick, disabled, pressed, expanded, className }: {
  label: string;
  icon: LucideIcon;
  caption?: boolean;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  expanded?: boolean;
  className?: string;
}) {
  return <button type="button" className={className} aria-label={label} title={label}
    disabled={disabled} aria-pressed={pressed} aria-expanded={expanded} onClick={onClick}>
    <Icon size={16} strokeWidth={1.7} aria-hidden="true" />{caption && <span>{label}</span>}
  </button>;
}

function FusionDialog({ title, className, close, locked, onDismiss, children }: {
  title: string; className: string; close(): void; locked?: boolean; onDismiss?(): void;
  children(dismiss: () => void): ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { dismiss } = useDialogExit(ref, close, { locked, onDismiss });
  useEffect(() => {
    const dialog = ref.current;
    // The canvas dialog must enter the top layer before its nested editor.
    const frame = requestAnimationFrame(() => {
      if (dialog?.isConnected && !dialog.open) dialog.showModal();
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return <dialog ref={ref} data-motion-exit="" className={className} aria-label={title} onCancel={e => {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    e.stopPropagation();
    dismiss();
  }}>{children(dismiss)}</dialog>;
}

function download(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sameBoard(a: Workbench, b: Workbench) {
  return a === b || (a.ratio === b.ratio && a.fusion?.prompt === b.fusion?.prompt &&
    (a.items ?? []).every((item, index) => item.name === b.items?.[index]?.name) &&
    fusionPixels(a) === fusionPixels(b));
}

export default function FusionEditor({
  signal, data, assets, change, upload, studio, models, onMerge, onGenerate, close, compact, deferRemoteRefresh, initialFull = false,
}: Props) {
  const items = data.items ?? [];
  const board = data.fusion;
  const width = board?.width ?? 1, height = board?.height ?? 1;
  const [full, setFull] = useState(initialFull);
  const [selection, select] = useState<string | null>(null);
  const [tool, setTool] = useState<FusionTool>("select");
  const [color, setColor] = useState("#ff4038"), [strokeWidth, setStrokeWidth] = useState(.015);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [mode, setMode] = useState<"generate" | "merge">("generate");
  const [picking, setPicking] = useState(false), [search, setSearch] = useState("");
  const [editing, setEditing] = useState<LayerEdit | null>(null);
  const [showPrompt, setShowPrompt] = useState(false), [zoom, setZoom] = useState(1);
  const [sidebar, setSidebar] = useState(() => typeof window === "undefined" || window.innerWidth > 580);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const surface = useRef<FusionSurfaceHandle>(null), fileInput = useRef<HTMLInputElement>(null);
  const dragged = useRef("");
  const history = useRef<{ undo: Workbench[]; redo: Workbench[]; typing: boolean }>({ undo: [], redo: [], typing: false });
  const live = useRef(data), activeEdit = useRef(editing), working = useRef(false);
  const editor = useRef<HTMLElement>(null);
  const chosen = items.find(i => i.id === selection);
  const selected = chosen?.id ?? board?.marks?.find(m => m.id === selection)?.id ?? null;
  const currentHistory = sameBoard(live.current, data) ? history.current : undefined;
  const canUndo = Boolean(currentHistory?.undo.length), canRedo = Boolean(currentHistory?.redo.length);
  const visibleImages = items.filter(i => !i.hidden && i.kind === "image").length;
  const empty = items.length === 0 && !board?.marks?.length;
  const canExport = visibleImages > 0 || Boolean(board?.marks?.length);
  const canGenerate = visibleImages >= 2;
  const firstImage = items.find(i => i.kind === "image")?.media ?? "";
  const generation = useImageEditGeneration(studio, models, firstImage, width, height, !!firstImage);

  useLayoutEffect(() => {
    if (!sameBoard(live.current, data)) history.current = { undo: [], redo: [], typing: false };
    live.current = data;
  }, [data]);
  function isOpen() {
    // The native dialog closes before its exit animation unmounts the editor.
    return !signal.aborted && editor.current?.closest("dialog")?.open === true;
  }
  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 580px)");
    const resize = () => setSidebar(!mobile.matches);
    mobile.addEventListener("change", resize);
    return () => mobile.removeEventListener("change", resize);
  }, []);
  useEffect(() => {
    if (!menu) return;
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest("[data-fusion-popover]")) setMenu(null);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [menu]);

  function update(next: Workbench, typing = false) {
    if (next === live.current) return;
    const steps = history.current;
    if (!typing || !steps.typing) {
      steps.undo.push(live.current);
      if (steps.undo.length > 60) steps.undo.shift();
    }
    steps.typing = typing;
    steps.redo = [];
    live.current = next;
    change(next);
  }
  function travel(forward: boolean) {
    if (working.current) return;
    const steps = history.current;
    const next = (forward ? steps.redo : steps.undo).pop();
    if (!next) return;
    (forward ? steps.undo : steps.redo).push(live.current);
    steps.typing = false;
    live.current = next;
    change(next);
    setMenu(null);
    setError("");
  }
  function choose(id: string | null) {
    select(id);
    setMenu(null);
  }
  function setLayerEdit(value: LayerEdit | null) {
    activeEdit.current = value;
    setEditing(value);
    setMenu(null);
  }
  function switchView() {
    if (working.current) return;
    setMenu(null);
    setShowPrompt(false);
    if (full && initialFull) close();
    else setFull(!full);
  }
  function toggle(name: Menu) {
    setMenu(current => current === name ? null : name);
  }
  async function run(action: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMenu(null);
    setError("");
    try {
      await action();
    } catch (e) {
      if (isOpen()) setError(e instanceof Error ? e.message : "操作失败，请重试");
    } finally {
      working.current = false;
      if (isOpen()) setBusy(false);
    }
  }
  function ensureSpace(count: number) {
    if ((live.current.items?.length ?? 0) + count > maxLayers) throw new Error("最多可添加 64 个图层");
  }
  async function addAssets(added: WorkAsset[], picker?: HTMLDialogElement) {
    if (!added.length) return;
    if (added.some(a => a.kind !== "image")) throw new Error("融合画板仅支持图片");
    ensureSpace(added.length);
    let size;
    if (!live.current.items?.length && !live.current.fusion?.marks?.length) {
      const image = await loadRaster(added[0].id);
      if (!isOpen() || (picker && !picker.open)) return;
      size = fusionDimensions(image.naturalWidth, image.naturalHeight);
    }
    ensureSpace(added.length);
    const current = live.current;
    const existing = current.items ?? [];
    const layers = added.map((a, i) => ({ ...assetClip(a), scale: existing.length + i ? .8 : 1 }));
    const first = !existing.length && !current.fusion?.marks?.length;
    update({
      ...current, items: [...existing, ...layers],
      ...(first && size && {
        fusion: { ...current.fusion, ...size },
        ratio: fusionRatio(size.width, size.height),
      }),
    });
    choose(first && layers.length === 1 ? null : layers[layers.length - 1].id);
    setTool("select");
  }
  function importFiles(files: File[]) {
    if (!files.length) return;
    void run(async () => {
      ensureSpace(files.length);
      if (files.some(f => /^(audio|video)\//.test(f.type) || (!f.type.startsWith("image/") && !rasterExtension.test(f.name))))
        throw new Error("融合画板仅支持图片");
      const added: WorkAsset[] = [];
      for (const file of files) {
        if (!isOpen()) return;
        added.push(await upload(file));
      }
      if (isOpen()) await addAssets(added);
    });
  }
  function patchLayer(id: string, patch: Partial<TrackItem>) {
    const current = live.current.items ?? [];
    if (current.some(i => i.id === id))
      update({ ...live.current, items: current.map(i => i.id === id ? { ...i, ...patch } : i) });
  }
  function remove(id: string) {
    const current = live.current;
    if (current.items?.some(i => i.id === id))
      update({ ...current, items: current.items.filter(i => i.id !== id) });
    else if (current.fusion?.marks?.some(m => m.id === id))
      update({ ...current, fusion: { ...current.fusion, marks: current.fusion.marks.filter(m => m.id !== id) } });
    choose(null);
  }
  function reorder(id: string, to: number) {
    const layers = [...live.current.items ?? []];
    const from = layers.findIndex(i => i.id === id);
    if (from < 0 || from === to || to < 0 || to >= layers.length) return;
    layers.splice(to, 0, layers.splice(from, 1)[0]);
    update({ ...live.current, items: layers });
    setMenu(null);
  }
  function duplicate(item: TrackItem) {
    if ((live.current.items?.length ?? 0) >= maxLayers) {
      setError("最多可添加 64 个图层");
      return;
    }
    const copy = { ...item, id: crypto.randomUUID(), name: truncateCanvasLabel(item.name, 76) + " 副本" };
    update({ ...live.current, items: (live.current.items ?? []).flatMap(i => i.id === item.id ? [i, copy] : [i]) });
    choose(copy.id);
  }
  function fit(item: TrackItem) {
    void run(async () => {
      const im = await loadRaster(item.media);
      if (!isOpen()) return;
      const current = live.current;
      const layer = current.items?.find(i => i.id === item.id && i.media === item.media);
      if (!layer || !current.fusion) return;
      const frame = current.fusion;
      const bounds = rotatedSize(layerBox(frame, { ...layer, scale: 1 }, im));
      patchLayer(item.id, { x: 0, y: 0, scale: clamp(Math.min(frame.width / bounds.width, frame.height / bounds.height), .05, 10) });
    });
  }
  function exportBoard(mode: "download" | "merge" | "generate" | "draft") {
    if (!canExport || ((mode === "generate" || mode === "draft") && !canGenerate) ||
      (mode === "generate" && !generation.authorization)) return;
    void run(async () => {
      const before = live.current;
      if (!surface.current || !before.fusion) throw new Error("画板尚未就绪");
      const file = await surface.current.flatten();
      if (!isOpen()) return;
      if (!sameBoard(live.current, before)) throw new Error("画板已更新，请重新导出");
      if (mode === "download") download(file);
      else if (mode === "merge") await onMerge(file, isOpen);
      else await onGenerate({
        file, width: before.fusion.width, height: before.fusion.height,
        prompt: before.fusion.prompt?.trim() || "融合参考图中的图层，保持当前构图，统一色调、光影和质感。",
        model: generation.model || undefined, params: generation.params,
        authorization: mode === "draft" ? undefined : generation.authorization,
      }, isOpen);
    });
  }
  function downloadLayer(item: TrackItem) {
    void run(async () => {
      if (!surface.current) throw new Error("画板尚未就绪");
      const file = await surface.current.layerFile(item.id);
      if (isOpen()) download(file);
    });
  }
  async function replaceLayer(target: LayerEdit, file: File, dismiss: () => void) {
    const asset = await upload(file, "canvas-png");
    if (!isOpen() || activeEdit.current !== target) return;
    if (asset.kind !== "image") throw new Error("融合画板仅支持图片");
    if (!live.current.items?.some(i => i.id === target.item.id && i.media === target.item.media))
      throw new Error("图层已更改，请重新编辑");
    patchLayer(target.item.id, { media: asset.id });
    dismiss();
  }
  async function smartEdit(target: LayerEdit, prepared: PreparedImage, dismiss: () => void) {
    const isCurrent = () => isOpen() && activeEdit.current === target;
    if (!isCurrent()) return;
    if (!live.current.items?.some(i => i.id === target.item.id && i.media === target.item.media))
      throw new Error("图层已更改，请重新编辑");
    if (!prepared.file) throw new Error("未能生成图层参考图");
    await onGenerate({ ...prepared, label: "智能改图" }, isCurrent);
    if (isCurrent()) dismiss();
  }
  function keyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.defaultPrevented || e.nativeEvent.isComposing || editing || picking) return;
    if (e.key === "Escape" && (menu || (full && showPrompt))) {
      e.preventDefault();
      e.stopPropagation();
      if (menu) setMenu(null);
      else setShowPrompt(false);
      return;
    }
    if (e.target instanceof Element && e.target.closest("input,textarea,select,[contenteditable=true]")) return;
    const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
    if (mod && (key === "z" || key === "y")) {
      e.preventDefault();
      e.stopPropagation();
      travel(key === "y" || e.shiftKey);
    } else if ((key === "delete" || key === "backspace") && selected && !working.current) {
      e.preventDefault();
      e.stopPropagation();
      remove(selected);
    }
  }

  function addMenu() {
    return <div className="wb-fusion-menu" role="group" aria-label="添加图片方式">
      <Action icon={Upload} label="上传图片" caption onClick={() => { setMenu(null); fileInput.current?.click(); }} />
      <Action icon={FolderOpen} label="从资产库添加" caption onClick={() => { setMenu(null); setSearch(""); setPicking(true); }} />
    </div>;
  }
  function chosenTools(item: TrackItem) {
    const index = items.findIndex(i => i.id === item.id);
    const rotation = (item.rotation ?? 0) + 90;
    return <div role="toolbar" aria-label="图层操作" className="wb-fusion-layer-tools wb-fusion-bar">
      <Action icon={WandSparkles} label="智能改图" onClick={() => setLayerEdit({ item, tool: "智能改图" })} />
      <Action icon={Scissors} label="抠图" onClick={() => setLayerEdit({ item, tool: "抠图" })} />
      <Action icon={Crop} label="裁剪" onClick={() => setLayerEdit({ item, tool: "裁剪" })} />
      <i className="wb-fusion-separator" />
      <Action icon={RotateCw} label="旋转90°" onClick={() => patchLayer(item.id, { rotation: rotation > 180 ? rotation - 360 : rotation })} />
      <Action icon={FlipHorizontal2} label="水平翻转" pressed={!!item.flipX} onClick={() => patchLayer(item.id, { flipX: !item.flipX })} />
      <Action icon={FlipVertical2} label="垂直翻转" pressed={!!item.flipY} onClick={() => patchLayer(item.id, { flipY: !item.flipY })} />
      <Action icon={Frame} label="适应画板" onClick={() => fit(item)} />
      {!full && <Action icon={Maximize} label="全屏编辑" caption onClick={switchView} />}
      <i className="wb-fusion-separator" />
      <Action icon={Trash2} label="删除图层" onClick={() => remove(item.id)} />
      <Action icon={Download} label="下载图层" onClick={() => downloadLayer(item)} />
      {full && <div className="wb-fusion-anchor" data-fusion-popover>
        <Action icon={Ellipsis} label="更多图层操作" expanded={menu === "layer"} onClick={() => toggle("layer")} />
        {menu === "layer" && <div className="wb-fusion-menu" role="group" aria-label="更多图层操作">
          <Action icon={ArrowUpToLine} label="置于顶层" caption disabled={index === items.length - 1} onClick={() => reorder(item.id, items.length - 1)} />
          <Action icon={ArrowUp} label="上移一层" caption disabled={index === items.length - 1} onClick={() => reorder(item.id, index + 1)} />
          <Action icon={ArrowDown} label="下移一层" caption disabled={index === 0} onClick={() => reorder(item.id, index - 1)} />
          <Action icon={ArrowDownToLine} label="置于底层" caption disabled={index === 0} onClick={() => reorder(item.id, 0)} />
          <hr />
          <Action icon={EyeOff} label="隐藏图层" caption onClick={() => { patchLayer(item.id, { hidden: true }); choose(null); }} />
          <Action icon={Copy} label="复制图层" caption disabled={items.length >= maxLayers} onClick={() => duplicate(item)} />
          <Action icon={Trash2} label="删除图层" caption onClick={() => remove(item.id)} />
          <Action icon={Download} label="下载图层" caption onClick={() => downloadLayer(item)} />
        </div>}
      </div>}
    </div>;
  }
  function boardPreview() {
    const style = full ? undefined : { width: compact.width, height: compact.height };
    return <div className="wb-fusion-preview" style={style} data-empty={empty || undefined}>
      <FusionSurface data={data} selected={selected} select={choose} tool={empty ? "select" : tool} color={color}
        strokeWidth={strokeWidth} change={update} surfaceRef={surface} deferRemoteRefresh={deferRemoteRefresh}>
        {chosen && tool === "select" && !chosen.hidden && chosenTools(chosen)}
      </FusionSurface>
      {(empty || (!full && !selected && items.length === 1 && tool === "select")) &&
        <div className={"wb-fusion-center-add" + (empty ? " wb-fusion-empty" : "")} data-fusion-popover>
          {empty && <span>添加图片，创作融合画面</span>}
          <Action icon={Plus} label="添加图片" caption={empty} expanded={menu === "center-add"} onClick={() => toggle("center-add")} />
          {menu === "center-add" && addMenu()}
        </div>}
    </div>;
  }
  function annotationBar() {
    if (empty && !canUndo && !canRedo) return null;
    const zoomIndex = zoomSteps.indexOf(zoom);
    return <div className="wb-fusion-bar wb-fusion-annotation" role="toolbar" aria-label="融合画板工具">
      {!empty && <>{full ? <Action icon={MousePointer2} label="选择" pressed={tool === "select"} onClick={() => { setTool("select"); setMenu(null); }} /> :
        <div className="wb-fusion-anchor" data-fusion-popover>
          <Action icon={ImagePlus} label="添加图片" caption expanded={menu === "toolbar-add"} onClick={() => toggle("toolbar-add")} />
          {menu === "toolbar-add" && addMenu()}
        </div>}
      <i className="wb-fusion-separator" />
      {drawingTools.map(([id, label, icon]) => <Action key={id} icon={icon} label={label} pressed={tool === id} onClick={() => {
        setTool(current => current === id ? "select" : id);
        setMenu(null);
      }} />)}
      {tool !== "select" && tool !== "erase" && <div className="wb-fusion-anchor" data-fusion-popover>
        <button type="button" className="wb-fusion-color" aria-label="标注样式" title="标注样式" aria-expanded={menu === "style"}
          onClick={() => toggle("style")}><i style={{ background: color }} /></button>
        {menu === "style" && <div className="wb-fusion-menu wb-fusion-settings">
          <label>颜色<input type="color" aria-label="标注颜色" value={color} onChange={e => setColor(e.currentTarget.value)} /></label>
          <label>粗细<input type="range" aria-label="笔画粗细" min=".001" max=".2" step=".001" value={strokeWidth}
            onChange={e => setStrokeWidth(e.currentTarget.valueAsNumber)} /></label>
        </div>}
      </div>}
      <i className="wb-fusion-separator" /></>}
      <Action icon={Undo2} label="撤销" disabled={!canUndo} onClick={() => travel(false)} />
      <Action icon={Redo2} label="重做" disabled={!canRedo} onClick={() => travel(true)} />
      {!empty && <><i className="wb-fusion-separator" />
      {full ? <>
        <Action icon={Minus} label="缩小画板" disabled={zoomIndex <= 0} onClick={() => setZoom(zoomSteps[zoomIndex - 1])} />
        <div className="wb-fusion-anchor" data-fusion-popover>
          <button type="button" className="wb-fusion-zoom" aria-label="画板缩放" aria-expanded={menu === "zoom"} onClick={() => toggle("zoom")}>
            {Math.round(zoom * 100)}%<ChevronDown size={11} />
          </button>
          {menu === "zoom" && <div className="wb-fusion-menu wb-fusion-zoom-menu">
            {zoomSteps.map(step => <button type="button" key={step} aria-pressed={step === zoom} onClick={() => { setZoom(step); setMenu(null); }}>
              {Math.round(step * 100)}%{step === zoom && <Check size={14} />}</button>)}
          </div>}
        </div>
        <Action icon={Plus} label="放大画板" disabled={zoomIndex === zoomSteps.length - 1} onClick={() => setZoom(zoomSteps[zoomIndex + 1])} />
      </> : <Action icon={Maximize} label="全屏编辑" caption onClick={switchView} />}</>}
    </div>;
  }
  function promptPanel() {
    if (empty) return null;
    const merge = !full && mode === "merge";
    return <div className="wb-fusion-prompt" role="group" aria-label="融合生成设置">
      {!full && <div className="wb-fusion-anchor wb-fusion-mode" data-fusion-popover>
        <button type="button" aria-label="生成方式" title="生成方式" aria-expanded={menu === "mode"} onClick={() => toggle("mode")}>
          {merge ? <Layers size={16} /> : <Sparkles size={16} />}<ChevronDown size={12} />
        </button>
        {menu === "mode" && <div className="wb-fusion-menu" role="group" aria-label="生成方式">
          <Action icon={Sparkles} label="融合图片" caption pressed={!merge} onClick={() => { setMode("generate"); setMenu(null); }} />
          <Action icon={Layers} label="合并图层" caption pressed={merge} onClick={() => { setMode("merge"); setMenu(null); }} />
        </div>}
      </div>}
      {merge ? <button type="button" className="wb-fusion-primary wb-fusion-merge" disabled={!canExport || busy} onClick={() => exportBoard("merge")}>合并图层</button> : <>
      <textarea rows={1} aria-label={promptPlaceholder} placeholder={promptPlaceholder}
        value={board?.prompt ?? ""} maxLength={fusionLimits.prompt} onBlur={() => { history.current.typing = false; }}
        onChange={e => { if (live.current.fusion) update({ ...live.current, fusion: { ...live.current.fusion, prompt: e.currentTarget.value } }, true); }} />
      {(models.length > 1 || generation.resolutions.length > 1) && <div className="wb-fusion-anchor" data-fusion-popover>
        <Action icon={SlidersHorizontal} label="融合模型设置" expanded={menu === "model"} onClick={() => toggle("model")} />
        {menu === "model" && <div className="wb-fusion-menu wb-fusion-settings">
          {models.length > 1 && <label>模型<select aria-label="融合模型" value={generation.model} onChange={e => generation.setModel(e.currentTarget.value)}>
            {models.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>}
          {generation.resolutions.length > 1 && <label>分辨率<select aria-label="融合分辨率" value={String(generation.params.resolution ?? "")}
            onChange={e => generation.setSize(e.currentTarget.value)}>{generation.resolutions.map(r =>
              <option key={r.value} value={r.value} disabled={r.disabled}>{r.label}</option>)}</select></label>}
        </div>}
      </div>}
      <span className="wb-fusion-price" aria-live="polite" title={generation.cost}>{generation.cost}</span>
      {!generation.authorization && <button type="button" className="wb-fusion-draft" disabled={!canGenerate || busy}
        title={canGenerate ? undefined : needsTwoImages} onClick={() => exportBoard("draft")}>仅创建节点</button>}
      <span className="wb-fusion-submit">
        <button type="button" className="wb-fusion-primary" title={canGenerate ? undefined : needsTwoImages}
          disabled={!canGenerate || busy || !generation.authorization} onClick={() => exportBoard("generate")}>融合图片</button>
        {!canGenerate && <span role="tooltip">{needsTwoImages}</span>}
      </span></>}
    </div>;
  }
  function layerPanel() {
    return <aside className="wb-fusion-sidebar" aria-label="图层">
      <h3>图层</h3>
      <div className="wb-fusion-layer-list" role="group" aria-label="图层列表">
        {items.slice().reverse().map(item => <div className="wb-fusion-layer" key={item.id} data-id={item.id}
          data-selected={item.id === selected || undefined} data-hidden={item.hidden || undefined} draggable={!busy}
          onDragStart={e => {
            dragged.current = item.id;
            e.dataTransfer.setData("text/plain", item.id);
            e.dataTransfer.effectAllowed = "move";
          }} onDragEnd={() => { dragged.current = ""; }} onDragOver={e => {
            if (dragged.current) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }
          }} onDrop={e => {
            if (!dragged.current) return;
            e.preventDefault();
            reorder(dragged.current, (live.current.items ?? []).findIndex(i => i.id === item.id));
            dragged.current = "";
          }}>
          <button type="button" className="wb-fusion-layer-name" aria-label={"选择图层 " + item.name} aria-pressed={item.id === selected}
            onClick={() => { choose(item.id); setTool("select"); }}>
            <img alt="" draggable={false} src={"/media/" + encodeURIComponent(item.media) + "?variant=thumb"} />
            <span>{item.name}</span>
          </button>
          <Action icon={item.hidden ? EyeOff : Eye} label={(item.hidden ? "显示图层 " : "隐藏图层 ") + item.name}
            onClick={() => patchLayer(item.id, { hidden: !item.hidden })} />
        </div>)}
      </div>
      <div className="wb-fusion-anchor wb-fusion-import" data-fusion-popover>
        <Action icon={ImagePlus} label="导入" caption expanded={menu === "import"} onClick={() => toggle("import")} />
        {menu === "import" && addMenu()}
      </div>
    </aside>;
  }
  function auxiliary() {
    const matches = new Map<string, WorkAsset>();
    if (picking) {
      const query = search.trim().toLocaleLowerCase();
      for (const asset of assets) {
        if (asset.kind === "image" && asset.title.toLocaleLowerCase().includes(query)) matches.set(asset.id, asset);
      }
      // Older uploads have no library title. The board retains the name used when importing the layer.
      for (const item of items) {
        if (item.kind === "image" && item.name.toLocaleLowerCase().includes(query)) {
          matches.set(item.media, { id: item.media, kind: item.kind, title: item.name });
        }
      }
    }
    const editTitle = editing?.item.name.replace(rasterExtension, "") || "图层";
    return <>
      <input ref={fileInput} type="file" aria-label="上传融合图片" hidden multiple
        accept="image/*,.heic,.heif,.avif,.tif,.tiff" onChange={e => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          importFiles(files);
        }} />
      {picking && <FusionDialog title="从资产库添加" className="wb-fusion-subdialog wb-fusion-picker" close={() => setPicking(false)}>{dismiss => <>
        <header><h2>从资产库添加</h2><Action icon={X} label="关闭资产库" onClick={dismiss} /></header>
        <label className="wb-fusion-search"><Search size={16} /><input aria-label="搜索图片" placeholder="搜索图片" value={search} onChange={e => setSearch(e.currentTarget.value)} /></label>
        <div className="wb-fusion-assets">{Array.from(matches.values(), asset => <button type="button" key={asset.id} className="wb-fusion-asset" data-asset-id={asset.id}
          disabled={busy} onClick={e => {
            const picker = e.currentTarget.closest("dialog")!;
            void run(async () => { await addAssets([asset], picker); dismiss(); });
          }}>
          <img src={"/media/" + encodeURIComponent(asset.id) + "?variant=thumb"} loading="lazy" alt="" /><span>{asset.title}</span></button>)}</div>
        {!matches.size && <p>{search ? "没有匹配的图片" : "暂无图片"}</p>}
        {error && <p role="alert">{error}</p>}
      </>}</FusionDialog>}
      {editing && <FusionDialog title={editing.tool} className="wb-fusion-subdialog wb-fusion-layer-editor" close={() => setLayerEdit(null)} onDismiss={() => { activeEdit.current = null; }}>{dismiss => <>
        <header><h2>{editing.tool}</h2><Action icon={X} label="关闭图层编辑工具" onClick={dismiss} /></header>
        {editing.tool === "裁剪" ? <ImageEditor media={editing.item.media} title={editTitle} initial="crop" publish={file => replaceLayer(editing, file, dismiss)} /> :
          editing.tool === "抠图" ? <CutoutEditor media={editing.item.media} title={editTitle} layers={false} save={file => replaceLayer(editing, file, dismiss)} /> :
          <GuidedImageEdit tool="智能改图" media={editing.item.media} title={editTitle} prepareReference studio={studio} models={models} save={prepared => smartEdit(editing, prepared, dismiss)} />}
      </>}</FusionDialog>}
    </>;
  }
  const status = busy ? <span className="wb-fusion-status" role="status">处理中…</span> :
    error && !picking ? <p className="wb-fusion-status" role="alert">{error}</p> : null;
  return <section ref={editor} className="wb-fusion-editor" aria-label="多图融合编辑器" onKeyDownCapture={keyDown}>
    {full ? <FusionDialog title="图层编辑" className="wb-fusion-fullscreen" close={switchView} locked={busy}>{dismiss => <>
      <div className="wb-fusion-full-body" data-fusion-full inert={busy} style={{ "--fusion-aspect": width / height, "--fusion-zoom": zoom } as CSSProperties}>
        <header className="wb-fusion-full-header">
          <div><Action icon={Layers} label="图层列表" pressed={sidebar} onClick={() => setSidebar(!sidebar)} /><h2>图层编辑</h2></div>
          <div>{!empty && <><Action icon={Download} label="下载" caption disabled={!canExport} onClick={() => exportBoard("download")} />
            <div className="wb-fusion-split" data-fusion-popover>
              <button type="button" className="wb-fusion-primary" aria-expanded={showPrompt} onClick={() => { setMenu(null); setShowPrompt(!showPrompt); }}>
                <Sparkles size={15} />融合图片</button>
              <Action icon={ChevronDown} label="融合选项" expanded={menu === "output"} onClick={() => toggle("output")} />
              {menu === "output" && <div className="wb-fusion-menu">
                <Action icon={Sparkles} label="融合图片" caption onClick={() => { setMenu(null); setShowPrompt(true); }} />
                <Action icon={Layers} label="合并图层" caption disabled={!canExport} onClick={() => exportBoard("merge")} />
              </div>}
            </div>
            <i className="wb-fusion-separator" /></>}<Action icon={X} label="关闭全屏编辑" onClick={dismiss} />
          </div>
        </header>
        <div className="wb-fusion-workarea">
          {sidebar && layerPanel()}
          <main className="wb-fusion-main">
            <div className="wb-fusion-stage"><div className="wb-fusion-scroll-area">{boardPreview()}</div></div>
            <div className="wb-fusion-bottom">{annotationBar()}</div>
            {showPrompt && <div className="wb-fusion-full-prompt">{promptPanel()}</div>}
          </main>
        </div>
        {auxiliary()}
      </div>
      {status}
    </>}</FusionDialog> : <>
      <div className="wb-fusion-inline" inert={busy}>{boardPreview()}{annotationBar()}{promptPanel()}{auxiliary()}</div>
      {status}
    </>}
  </section>;
}
