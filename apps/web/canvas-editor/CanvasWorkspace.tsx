import { creativeTools, type ToolDefinition } from "@fumiao/web-compat/creative-tools";
import dynamic from "next/dynamic";
import {orderedCanvasRefs} from "@fumiao/web-compat/canvas-references";
import {directorWorkbench,emptyStage,outputKinds,truncateCanvasLabel,workbenchNames,type WorkbenchKind,type Workbench,type StageTake,type Stage} from "@fumiao/web-compat/canvas-workbench";
import ToolSettings, {toolIcons} from "./workbench/ToolSettings";
import {AudioComposer, canvasAudioModels} from "./workbench/AudioComposer";
import {assetClip} from "./workbench/sequence";
import type {WorkAsset} from "./workbench/CompositionEditor";
import type { CommerceRequest, CommerceTool } from "./workbench/commerce";
import type { PosterRequest } from "./workbench/AnimatedPoster";
import { defaultPosterSeconds } from "@fumiao/plugin-sdk/canvas-poster";
import {Music2, Info, Share2, Minus, ZoomIn, Ellipsis} from "lucide-react";
import { acceptsCanvasEdge, capturedFramePort, derivedAudioPort, isCanvasDerivedPort, tailParentNode } from "@fumiao/plugin-sdk/canvas-ports";
import { creditUnits } from "@fumiao/plugin-sdk/credit-amount.js";
import { ParameterFields } from "../studio/ParameterFields";
import { useMediaQuote } from "./useMediaQuote";
import type { MediaQuote } from "../studio/state";
import type { CanvasNodeEntry } from "@fumiao/plugin-sdk/canvas-nodes";
import { keepsDirectorMedia, type DirectorAudioInputs, type DirectorShotInputs } from "@fumiao/web-compat/director.js";
import { PluginNodeForm, PluginNodePorts, PluginNodeOutputs } from "./PluginNode";
import {
  evaluateFormConstraints,
  matches,
  normalizeForm,
  type ModelForm,
  type FormValues,
} from "@fumiao/plugin-sdk/model-form";
import React, {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {H3Prompt} from './H3Prompt';
import {buildCanvasH3Assets,initialVideoReferenceMode,portableReferences,remapH3Prompt,validateCanvasH3References} from './h3References';
import {H3Inputs,mediaType} from './H3Inputs';
import * as FlowPicker from './flowPicker';
import {
  alignChoiceMenuToTrigger,
  restoreChoiceMenuTriggerFocus,
  stepChoiceMenuFocus,
} from "./choice-menu-position";
import {
  ReactFlow,
  Handle,
  Position,
  getBezierPath,
  MiniMap,
  ViewportPortal,
  NodeResizer,
  useReactFlow,
  useViewport,
  SelectionMode,
  type Edge as FlowEdge,
  type Node as FlowNode,
  type NodeProps,
  type NodeChange,
  type EdgeChange,
  type Connection,
} from "@xyflow/react";
import {
  ArrowLeft,
  ArrowUp,
  Archive,
  ArchiveRestore,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Copy,
  Download,
  FileText,
  Film,
  SquarePlay, AudioLines,
  FolderOpen,
  Hand,
  Image as ImageIcon,
  Link2,
  Link2Off,
  Map as MapIcon,
  Maximize,
  MousePointer2,
  Plus,
  Redo2,
  Search,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  Upload,
  X,
  Clock,
  RefreshCw,
  LayoutGrid,
  Columns2,
  Palette,
  LoaderCircle,
  Play,
  Square,
  AtSign,
  Settings2,
  AlertCircle,
  Layers,
  Crop,
  Clapperboard,
  BookOpen, Tags, Images, ClipboardPaste,
  CopyPlus, Focus, WandSparkles,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { referenceImageByteLimit } from "@fumiao/original-api/asset-limits";
import { ApiError } from "../workspace-api";
import { renderClip, api, upload, uploadH3, downloadJSON, workspaceURL, type CanvasExportFormat } from "./api";
import { prepareUploadReport, type UploadReport } from "./upload-report";
import {
  directorAudioPromotion, directorCompletedAudioNodes, promoteOrdinaryCanvasAudio,
} from "./canvas-audio";
import { useDocument } from "./useDocument";
import {
  newNode,
  canvasResolution,
  defaults as defaultCanvasParams,
  names,
  resolveNode,
  connectionError,
  referenceOptions,
  createClipboardSnapshot,
  resolvePasteOffset,
  nextContextSelection,
  collectDownloadTargets,
  hasDownloadableNodes,
  textDownloadFilename,
  canvasMediaDownloadFilename,
  shouldRedirectRunsError,
  formatRunsError,
  resolveHistoryModalState,
  historyNodeId,
  resolveFocusTargets,
  matchViewportFocusShortcut,
  isCanvasComposerOpen,
  hasCanvasSelectionToolbar,
  resolveNextShotContinuation,
  resolveCanvasWorkspaceTop,
  linkedValue,
  type CanvasClipboard,
  type CanvasNode,
  type Doc,
  type Kind,
  type Project,
  type Job,
  type Studio,
  type FlowModel,
  type Params,
  type PrecheckStage,
} from "./types";
import { chatRequest } from "./chat/api";
import {ChatWorkspace} from "./chat/ChatWorkspace";
import { chatSettingsPath } from "./chat/guidance";
import { VideoVersions } from "./VideoVersions";
import {
  cameraMotion,
  noticeDuration,
  settleIn,
} from "../app/motion";
import { useDialogExit } from "../app/dialog-motion";
import { usePresence } from "../app/presence";
import { AiStoryboard } from "./AiStoryboard";
import type { Pack } from "../studio/state";
import { CinematographyPanel } from "./CinematographyPanel";
import { OptionSelect, SegmentedOptions } from "./OptionSelect";
import {
  GENERATION_MODE_OPTIONS,
  GRID_LAYOUT_OPTIONS,
  countActiveCinematography,
  resolveEffectiveGenerationMode,
} from "./composer-options";
import { GridCropModal } from "./GridCropModal";
import { DismissModal } from "./dismiss-modal";
import { watchPendingBatches, type PendingBatch } from "./batch-submission";
import { PrecheckCostModal, STAGE_LABELS } from "./PrecheckCostModal";
import { ReferencePromptInput } from "./ReferencePromptInput";
import { FloatingCanvasAgent } from "./FloatingCanvasAgent";
import {
  ScriptWorkspace,
  type ScriptWorkspaceHandle,
} from "./ScriptWorkspace";
import { scriptApi, type WorkspaceCanvasSummary } from "./script-api";
import { createCanvasRunsTracker } from "./canvas-runs";
import {
  buildCanvasLocalBackup,
  resolveChatReplaceTarget,
  scriptSourceJump,
  storyboardChildTitle,
} from "./script-fusion";
import { boundsOf, cloneSelection, collapsedStackOwners, displayedNodeSize, firstCanvasView, keepCanvasInView, layoutSelection, layouts, moveNodes, type Layout } from "./selection";
import { NodeSearch } from "./NodeSearch";
import { SelectionOverlay } from "./SelectionOverlay";
import { DirectAudio, DirectVideo } from "../app/media-playback";
import { AudioNodePreview } from "./workbench/AudioNodePreview";
import { ClipEditor, type ClipEdit } from "./workbench/ClipEditor";
import { ImageEditor, type RasterTool } from "./workbench/ImageEditor";
import { canvasNodeLimit, canvasEdgeLimit, canvasShotLimit, canvasNodeTextLimit } from "@fumiao/plugin-sdk/canvas-limits";
import { legacyImageRecipes, type ImageRecipe } from "./workbench/ImageCreationTools";
import { FinishedMediaTools, imageRecipes, type FinishedMenu } from "./workbench/FinishedMediaTools";
import type { GuidedTool } from "./workbench/GuidedImageEdit";
import type { PortraitTool } from "./workbench/PortraitEdit";
import type {SizeBatch} from "./workbench/multi-size";
import type { ColorGradeSession } from "./workbench/ColorGradeEdit";
import type { PreparedImage } from "./workbench/useImageEditGeneration";
import { confirmFusionQuote, fusionDimensions, fusionPixels, fusionRatio } from "./workbench/fusion-snapshot";
import { loadRaster, copyRaster, png } from "./workbench/raster-edit";
import { SaveSelection } from "./SaveSelection";
import { captureFrame, captureEndpoint } from "./videoFrame";
import { AssetManager, type AssetAction } from "./workbench/AssetManager";
import { PosterLoop, VideoThumb } from "./VideoThumb";
import { canvasVideoThumbnails } from "./videoThumbnails";
import {
  buildNodeHandles,
  computeGridGap,
  computeOverlayPositions,
  indexRunsByNode,
  reconcileRuns,
  resolveNodeFromIndex,
  shouldVirtualizeCanvas,
  studioFingerprint,
} from "./performance";

type CanvasAsset = WorkAsset & { w?: number; h?: number };
type ReplaceTarget = { id: string; kind: WorkAsset["kind"]; media: string | null };
type CanvasMediaTool = GuidedTool | PortraitTool | CommerceTool | "智能打光" | "动态海报" | "多角度" | "全景" | "图片调色" | "超清" | "智能多尺寸" | "编辑文字" | "视频修剪" | "裁剪与旋转" | "裁剪" | "截取帧";
function largeCanvasPng(file: File) {
  return file.type === "image/png" && file.size > referenceImageByteLimit ? "canvas-png" : undefined;
}
function assetNodeTitle(name: string) {
  return [...name].slice(0, 80).join("");
}

let mediaEditSessions = 0;
function useMediaEditSession<T>() {
  type Session = { value: T; controller: AbortController; id: number };
  const [session, setSession] = useState<Session | null>(null);
  // `id` keys the session's dialog, so one opened while the last is fading out is
  // a fresh dialog that the old one's pending close cannot shut.
  const current = useRef<Session | null>(null);
  useEffect(() => () => current.current?.controller.abort(), []);
  const show = useCallback((next: T | null) => {
    current.current?.controller.abort();
    current.current = next === null ? null : { value: next, controller: new AbortController(), id: ++mediaEditSessions };
    setSession(current.current);
  }, []);
  return [session?.value ?? null, show, current] as const;
}

const sourcePreviews: Partial<Record<CanvasMediaTool, string>> = {
  图片调色: ".wb-color-preview canvas",
  智能打光: ".wb-relight-source",
  视频修剪: ".wb-trim-source",
  截取帧: ".wb-capture-source",
  裁剪与旋转: ".wb-media-crop-source",
  裁剪: ".wb-media-crop-source",
  超清: ".wb-upscale-source",
  人像质感: ".wb-portrait-source",
  表情调节: ".wb-portrait-source",
  智能多尺寸: ".wb-size-source",
  编辑文字: ".wb-image-text-source",
  电商主图: ".wb-commerce-source",
  商品套图: ".wb-commerce-source",
  商品替换: ".wb-commerce-source",
  动态海报: ".wb-poster-source",
};
const CreativeFilmExport = dynamic(() => import("./workbench/CreativeFilmExport").then(m => m.CreativeFilmExport), { ssr: false });
const VideoTrim=dynamic(()=>import("./workbench/VideoTrim").then(m=>m.VideoTrim),{ssr:false});
const AudioEditControls=dynamic(()=>import("./workbench/AudioEditControls").then(m=>m.AudioEditControls),{ssr:false});
const MediaCropEdit=dynamic(()=>import("./workbench/MediaCropEdit").then(m=>m.MediaCropEdit),{ssr:false});
const VideoFrameCapture=dynamic(()=>import("./workbench/VideoFrameCapture").then(m=>m.VideoFrameCapture),{ssr:false});
const RelightEdit=dynamic(()=>import("./workbench/RelightEdit").then(m=>m.RelightEdit),{ssr:false});
const ImageTextEdit=dynamic(()=>import("./workbench/ImageTextEdit").then(m=>m.ImageTextEdit),{ssr:false});
const CommerceEdit=dynamic(()=>import("./workbench/CommerceEdit").then(m=>m.CommerceEdit),{ssr:false});
const AnimatedPoster=dynamic(()=>import("./workbench/AnimatedPoster").then(m=>m.AnimatedPoster),{ssr:false});
const MultiSizeEdit=dynamic(()=>import("./workbench/MultiSizeEdit").then(m=>m.MultiSizeEdit),{ssr:false});
const PortraitEdit=dynamic(()=>import("./workbench/PortraitEdit").then(m=>m.PortraitEdit),{ssr:false});
const UpscaleEdit=dynamic(()=>import("./workbench/UpscaleEdit").then(m=>m.UpscaleEdit),{ssr:false});
const ColorGradeEdit=dynamic(()=>import("./workbench/ColorGradeEdit").then(m=>m.ColorGradeEdit),{ssr:false});
const MultiAngleEdit=dynamic(()=>import("./workbench/MultiAngleEdit").then(m=>m.MultiAngleEdit),{ssr:false});
const GuidedImageEdit=dynamic(()=>import("./workbench/GuidedImageEdit").then(m=>m.GuidedImageEdit),{ssr:false});
const PoseCapture=dynamic(()=>import("./workbench/PoseCapture").then(m=>m.PoseCapture),{ssr:false});
const CutoutEditor = dynamic(()=>import("./workbench/CutoutEditor"),{ssr:false});
const Filmstrip = dynamic(()=>import("./workbench/FrameStudy").then(m=>m.Filmstrip),{ssr:false});
const PanoramaEdit = dynamic(()=>import("./workbench/PanoramaEdit").then(m=>m.PanoramaEdit),{ssr:false});
const DirectorEditor = dynamic(() => import("./workbench/DirectorEditor"), {ssr:false});
const CompositionEditor = dynamic(() => import("./workbench/CompositionEditor"), {ssr:false});
const FusionEditor = dynamic(() => import("./workbench/FusionEditor"), {ssr:false});
const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,image/heic-sequence,image/heif-sequence,image/avif,image/tiff,image/bmp,image/gif,.jpg,.jpeg,.png,.webp,.heic,.heif,.avif,.tif,.tiff,.bmp,.gif";
const imageFile = (file: File) => /\.(jpe?g|png|webp|heic|heif|avif|tiff?|bmp|gif)$/i.test(file.name) || ["image/jpeg","image/png","image/webp","image/heic","image/heif","image/heic-sequence","image/heif-sequence","image/avif","image/tiff","image/bmp","image/x-ms-bmp","image/gif"].includes(file.type);
const icons: Record<Kind, LucideIcon> = {
  text: Type,
  image: ImageIcon,
  video: SquarePlay,
  audio: AudioLines,
  sticky: StickyNote,
  plugin: Settings2,
  group: Layers,
};
const searchIcons = { ...icons, ...toolIcons };
const graphInputSelector = 'input,textarea,select,[contenteditable]:not([contenteditable="false"]),dialog,[role="dialog"],.wb-manager,.node-composer,.fm-floating-agent';
function freePosition(
  nodes: CanvasNode[],
  x: number,
  y: number,
  width = 360,
  height = 280,
  direction: 1 | -1 = 1,
) {
  const start = x;
  for (let i = 0; i < 200; i++) {
    if (
      !nodes.some(
        (n) =>
          x < n.x + n.width + 48 &&
          x + width + 48 > n.x &&
          y < n.y + n.height + 48 &&
          y + height + 48 > n.y,
      )
    )
      return { x, y };
    x += direction * (width + 100);
    if (i % 3 === 2) {
      x = start;
      y += height + 90;
    }
  }
  return { x, y };
}
const labels: Record<string, string> = {
  queued: "排队中",
  running: "生成中",
  done: "已完成",
  failed: "生成失败",
  cancelled: "已取消",
};
function mediaNodeSize(width: number, height: number, max = 440) {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(160, Math.round(width * scale)),
    height: Math.max(100, Math.round(height * scale)),
  };
}
function mediaBeside(
  source: CanvasNode,
  nodes: CanvasNode[],
  size: { width: number; height: number },
  title: string,
  kind: WorkAsset["kind"] = "image",
) {
  const node = Object.assign(
    newNode(kind, 0, 0, nodes.length + 1),
    mediaNodeSize(size.width, size.height),
  );
  const point = freePosition(
    nodes,
    source.x + source.width + 100,
    source.y,
    node.width,
    node.height,
  );
  return Object.assign(node, point, { title });
}
const BGM_ACTIVE_STATUSES = new Set([
  "queued",
  "dispatching",
  "running",
  "finalizing",
  "uncertain",
]);
const colors = ["none", "mint", "blue", "purple", "orange", "yellow"];
const colorNames = ["无标签", "青绿", "蓝色", "紫色", "橙色", "黄色"];
const mediaURL = (id: string) => "/media/" + id;
function legacyGenerationParams(params: Params, model: string, form: ModelForm, flow?: FlowModel | null, edited?: string): Params {
  if (flow) return {
    ...params, model, ratio: flow.ratio!, seconds: flow.seconds!, resolution: canvasResolution(flow.resolution),
    fast_mode: false, sampling_steps: 20, seed: null, flow_source_job: flow.mode === "extend" ? params.flow_source_job ?? null : null,
  };
  const values = normalizeForm(form, {
    ratio: params.ratio, resolution: params.resolution, seconds: params.seconds, quality: params.quality,
    image_quality: params.image_quality, fast_mode: params.fast_mode, sampling_steps: params.sampling_steps,
  }, edited);
  return {
    ...params, model, flow_source_job: null, ratio: String(values.ratio ?? params.ratio),
    seconds: Number(values.seconds ?? params.seconds), resolution: canvasResolution(values.resolution ?? params.resolution),
    quality: (values.quality ?? params.quality) as Params["quality"],
    image_quality: (values.image_quality ?? params.image_quality) as Params["image_quality"],
  };
}
type Preview = { node: CanvasNode; media: string; run?: Job; tail?:boolean };
type AudioEdit = { source: CanvasNode; media: string; tool: "音频修剪" | "变速"; viewport: {x:number; y:number; zoom:number} };
type SoundAction = "分离音频" | "提取人声" | "提取背景音";
const audioCardSize = { width: 320, height: 320 };
function PendingAudio({source, result, action}: {source: CanvasNode; result: CanvasNode; action: SoundAction}) {
  const [path] = getBezierPath({
    sourceX: source.x + source.width, sourceY: source.y + source.height / 2, sourcePosition: Position.Right,
    targetX: result.x, targetY: result.y + result.height / 2, targetPosition: Position.Left,
  });
  return <ViewportPortal>
    <svg className="wb-pending-audio-edge" width="1" height="1" aria-hidden="true"><path d={path}/></svg>
    <div className="wb-pending-audio" role="status" style={{ left: result.x, top: result.y, width: result.width, height: result.height }}>
      <LoaderCircle size={25}/><span>正在{action}…</span>
    </div>
  </ViewportPortal>;
}
function IconButton({
  icon: Icon,
  label,
  active = false,
  children,
  ...props
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  children?: React.ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={"icon-button " + (active ? "active" : "")}
      title={label}
      aria-label={label}
      aria-pressed={active || undefined}
      {...props}
    >
      <Icon size={18} />
      {children}
    </button>
  );
}
const insertWorkbenchTools = ["timeline", "subject", "director", "layers"] as const;

function RailButton({ caption, label, ...props }: Parameters<typeof IconButton>[0] & { caption?: string }) {
  return <IconButton {...props} label={label} title={undefined}>
    <span className="wb-rail-label" aria-hidden="true">{caption ?? label}</span>
  </IconButton>;
}
/** How long after a node appears its element may still settle in on mount. */
const NODE_ENTER_MS = 400;
function DismissButton({
  onClick,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const dismiss = useContext(DismissModal);
  return (
    <button
      type="button"
      {...props}
      onClick={(event) => (dismiss ? dismiss() : onClick?.(event))}
    />
  );
}
function Modal({
  title,
  children,
  onClose,
  onDismiss,
  wide = false,
  onCanvas = false,
  suspended = false,
  locked = false,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  onDismiss?: () => void;
  wide?: boolean;
  onCanvas?: boolean;
  suspended?: boolean;
  /** Work in flight: X, Escape and the backdrop leave it open. */
  locked?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { dismiss, kept } = useDialogExit(ref, onClose, { locked, onDismiss });
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (suspended) dialog.close();
    else if (!dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
  }, [suspended, kept]);
  return (
    <dialog
      ref={ref}
      data-motion-exit=""
      className={"cv-dialog " + (wide ? "wide " : "") + (onCanvas ? "wb-oncanvas" : "")}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !locked) {
          const r = ref.current!.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            dismiss();
        }
      }}
      aria-label={title}
    >
      <div className="dialog-head">
        <h2>{title}</h2>
        <IconButton icon={X} label="关闭" disabled={locked} onClick={dismiss} />
      </div>
      <DismissModal.Provider value={dismiss}>{children}</DismissModal.Provider>
    </dialog>
  );
}
const isMacLike =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
/** Shortcut hints follow the keyboard in front of the user. */
function keyHint(mac: string, other: string) {
  return isMacLike ? mac : other;
}
function duration(seconds: number) {
  const unit = seconds >= 3600 ? 60 : seconds >= 60 ? 15 : 5;
  const value = Math.max(5, Math.round(Math.max(0, seconds) / unit) * unit);
  const h = Math.floor(value / 3600), m = Math.floor(value % 3600 / 60), s = value % 60;
  return [h ? `${h} 小时` : '', m ? `${m} 分` : '', s ? `${s} 秒` : ''].filter(Boolean).join(' ');
}
function timeLabel(j?: Job) {
  if (!j) return "";
  const eta = j.eta || {};
  if (j.status === "queued") {
    if (eta.reason === "waiting_gpu") return "等待算力上线";
    if (eta.reason === "service_paused") return "等待图片服务开启";
    if (eta.reason === "observing") return "正在估算等待时间";
    return Number.isFinite(eta.high)
      ? (eta.median ?? eta.high) > 0 ? `预计约 ${duration(eta.median ?? eta.high)}后开始` : "等待开始"
      : "排队中";
  }
  if (j.status === "running") {
    if (eta.phase === "uploading") return "正在取回结果";
    if (eta.phase === "validating") return "正在校验";
    if (eta.phase === "finalizing") return "正在整理成片";
    if (eta.overdue) return "生成时间较长，仍在处理中";
    return Number.isFinite(eta.high)
      ? (eta.median ?? eta.high) > 0 ? `预计还需约 ${duration(eta.median ?? eta.high)}` : "仍在生成，请稍候"
      : "正在生成";
  }
  return labels[j.status] || "";
}
function useTheme() {
  const [theme, setTheme] = useState(
    document.documentElement.dataset.theme || "light",
  );
  useEffect(() => {
    const obs = new MutationObserver(() =>
      setTheme(document.documentElement.dataset.theme || "light"),
    );
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => obs.disconnect();
  }, []);
  return theme === "dark" ? "dark" : "light";
}

const EDGE_STYLE = { stroke: "var(--cv-edge)", strokeWidth: 1.4 } as const;
const FLOW_GRID_STYLE: React.CSSProperties = {
  backgroundImage: "radial-gradient(circle, var(--cv-dot) .65px, transparent .8px)",
  backgroundSize: "var(--cv-grid-gap, 24px) var(--cv-grid-gap, 24px)",
  backgroundPosition: "var(--cv-grid-x, 200px) var(--cv-grid-y, 140px)",
};
const TOOLBAR_POSITION_STYLE: React.CSSProperties = {
  left: "var(--cv-toolbar-left, 76px)",
  top: "var(--cv-toolbar-top, 100px)",
};
function measureToolbar(element: HTMLDivElement | null) {
  if (!element) return;
  const update = () => {
    element.style.setProperty("--cv-tools-width", element.offsetWidth + "px");
    element.style.setProperty("--cv-tools-half", (element.offsetWidth / 2) + "px");
  };
  update();
  const observer = new ResizeObserver(update);
  observer.observe(element);
  return () => observer.disconnect();
}
const COMPOSER_POSITION_STYLE: React.CSSProperties = {
  left: "var(--cv-composer-left, 76px)",
  top: "var(--cv-composer-top, 100px)",
};
const DOWNSTREAM_POSITION_STYLE: React.CSSProperties = {
  left: "var(--cv-downstream-left, 135px)",
  top: "var(--cv-downstream-top, 150px)",
};
const ARIA_LABEL_CONFIG = {
  "node.a11yDescription.default":
    "按 Enter 选中节点，方向键移动，Delete 删除。",
  "edge.a11yDescription.default": "按 Enter 选中连线，Delete 移除引用。",
  "controls.zoomIn.ariaLabel": "放大",
  "controls.zoomOut.ariaLabel": "缩小",
};

const CanvasViewportEffects = memo(function CanvasViewportEffects({
  workspaceRef,
  anchorNode,
  hasDownstream,
  fromInput,
  panelHeight,
  windowSize,
}: {
  workspaceRef: React.RefObject<HTMLDivElement | null>;
  anchorNode: Pick<CanvasNode, "x" | "y" | "width" | "height" | "type"> | null;
  hasDownstream: boolean;
  fromInput: boolean;
  panelHeight: number;
  windowSize: { w: number; h: number };
}) {
  const viewport = useViewport();
  const lastZoomRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = workspaceRef.current;
    if (!el) return;
    if (lastZoomRef.current !== viewport.zoom) {
      lastZoomRef.current = viewport.zoom;
      el.style.setProperty("--zoom", String(viewport.zoom));
      el.style.setProperty(
        "--cv-grid-gap",
        `${computeGridGap(viewport.zoom)}px`,
      );
      el.dataset.lod =
        viewport.zoom < 0.35 ? "low" : viewport.zoom < 0.7 ? "med" : "high";
    }
    el.style.setProperty("--cv-grid-x", `${viewport.x}px`);
    el.style.setProperty("--cv-grid-y", `${viewport.y}px`);
    if (anchorNode || hasDownstream) {
      const positions = computeOverlayPositions({
        viewport,
        windowSize,
        node: anchorNode,
        panelHeight,
        fromInput,
      });
      if (positions.toolbar) {
        if (anchorNode) {
          el.style.setProperty("--cv-toolbar-center", `${viewport.x + (anchorNode.x + anchorNode.width / 2) * viewport.zoom}px`);
          el.style.setProperty("--cv-node-bottom", `${viewport.y + (anchorNode.y + anchorNode.height) * viewport.zoom}px`);
        }
        el.style.setProperty("--cv-toolbar-left", `${positions.toolbar.left}px`);
        el.style.setProperty("--cv-toolbar-top", `${positions.toolbar.top}px`);
      }
      if (positions.composer) {
        el.style.setProperty(
          "--cv-composer-left",
          `${positions.composer.left}px`,
        );
        el.style.setProperty(
          "--cv-composer-top",
          `${positions.composer.top}px`,
        );
      }
      if (hasDownstream) {
        el.style.setProperty(
          "--cv-downstream-left",
          `${positions.downstream.left}px`,
        );
        el.style.setProperty(
          "--cv-downstream-top",
          `${positions.downstream.top}px`,
        );
      }
    }
  }, [
    workspaceRef,
    viewport.x,
    viewport.y,
    viewport.zoom,
    anchorNode?.x,
    anchorNode?.y,
    anchorNode?.width,
    anchorNode?.height,
    anchorNode?.type,
    hasDownstream,
    fromInput,
    panelHeight,
    windowSize.w,
    windowSize.h,
  ]);
  return null;
});

const ZoomPercent = memo(function ZoomPercent() {
  const { zoom } = useViewport();
  return <>{Math.round(zoom * 100)}%</>;
});

function ZoomField({apply}:{apply:(zoom:number)=>void}) {
  const {zoom}=useViewport(),[value,setValue]=useState(String(Math.round(zoom*100)));
  return <form className="wb-zoom-form" onSubmit={e=>{e.preventDefault();const n=Number(value.replace("%",""));if(Number.isFinite(n)&&n>0)apply(Math.max(.15,Math.min(2.5,n/100)))}}>
    <input aria-label="缩放百分比" inputMode="decimal" value={value} autoFocus onFocus={e=>e.target.select()} onChange={e=>setValue(e.target.value)}/><span>%</span></form>;
}
const ZoomCheck = memo(function ZoomCheck({ target }: { target: number }) {
  const { zoom } = useViewport();
  return Math.abs(zoom - target) < 0.01 ? <Check size={14} /> : null;
});

type ContextValue = {
  edit: (id: string, patch: Partial<CanvasNode>, history?: boolean) => void;
  begin: () => void;
  end: () => void;
  downstream: (id:string) => void;
  upstream:(id:string) => void;
  tags:(id:string) => void;
  selectMedia: (id: string) => void;
  openTool: (id:string) => void;
  openStack: (id:string) => void;
  preview: (node: CanvasNode) => void;
  beginEditing: (id: string) => void;
  setEditing: (id: string | null) => void;
  rerunGroup: (groupId: string) => void;
  ungroup: (groupId: string) => void;
  /** True once, on a node's first mount, if it should settle in. */
  takeEntrance: (id: string) => boolean;
};
const NodeContext = createContext<ContextValue>(null!);
type NodeData = {
  videoPort: boolean;
  controls: boolean;
  editing: boolean;
  item: CanvasNode;
  media: string | null;
  audioPreviewRate?: number;
  run?: Job;
  childCount?: number;
  cover?: string;
};
type RFNode = FlowNode<NodeData, "content">;
const ContentNode = memo(function ContentNode({
  data,
  selected,
}: NodeProps<RFNode>) {
  const { item: n, media, run, editing, childCount } = data,
    ctx = useContext(NodeContext),
    solo = selected && data.controls,
    Icon = n.workbench ? toolIcons[n.workbench.kind] : icons[n.type],
    isText = n.type === "text" || n.type === "sticky",
    isGroup = n.type === "group";
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ctx.takeEntrance(n.id)) settleIn(root.current);
  }, []);
  if (isGroup && n.stack_collapsed) return <div ref={root} className="content-node wb-stack" onDoubleClick={() => ctx.openStack(n.id)}>
    <div className="node-title"><Images size={14}/>{n.title}</div>
    <div className="wb-stack-cover">{data.cover ? <img src={mediaURL(data.cover)} alt="堆叠封面" draggable={false}/> : <Images size={36}/>}</div>
    <button className="nodrag wb-stack-open" aria-label="打开堆叠图库" onClick={() => ctx.openStack(n.id)}><Images size={15}/>堆叠 · {childCount ?? 0} 节点</button>
    <Handle type="target" position={Position.Left} isConnectable={false} className="wb-stack-handle"/>
    <Handle type="source" position={Position.Right} isConnectable={false} className="wb-stack-handle"/>
  </div>;
  if (isGroup) {
    return (
      <div
        ref={root}
        className={
          "content-node kind-group fm-group-node" +
          (selected ? " selected" : "") +
          " tag-" +
          n.color
        }
      >
        <NodeResizer
          isVisible={solo}
          minWidth={260}
          minHeight={180}
          maxWidth={3200}
          maxHeight={3200}
          onResizeStart={ctx.begin}
          onResizeEnd={ctx.end}
        />
        <div className="node-title fm-group-header">
          <Layers size={14} />
          <input
            className="nodrag"
            aria-label={"工作流组名称 " + n.title}
            value={n.title}
            maxLength={80}
            onFocus={ctx.begin}
            onChange={(e) => ctx.edit(n.id, { title: e.target.value }, false)}
            onBlur={ctx.end}
          />
          <span className="fm-group-badge">{childCount ?? 0} 节点</span>
          {n.stack_collapsed === false && <button className="nodrag fm-group-btn" onClick={() => ctx.edit(n.id,{stack_collapsed:true})}>收起堆叠</button>}
          <button
            type="button"
            className="nodrag fm-group-btn"
            title="预检并局部重跑该工作流组"
            onClick={(e) => {
              e.stopPropagation();
              ctx.rerunGroup(n.id);
            }}
          >
            <Play size={12} />
            局部重跑
          </button>
          <button
            type="button"
            className="nodrag fm-group-btn"
            title="解散工作流组（保留子节点）"
            onClick={(e) => {
              e.stopPropagation();
              ctx.ungroup(n.id);
            }}
          >
            解散
          </button>
        </div>
      </div>
    );
  }
  return (
    <div
      ref={root}
      className={
        "content-node kind-" +
        n.type +
        (selected ? " selected" : "") +
        " tag-" +
        n.color
      }
    >
      <NodeResizer
        isVisible={solo && isText && !editing}
        minWidth={200}
        minHeight={140}
        maxWidth={1000}
        maxHeight={1000}
        onResizeStart={ctx.begin}
        onResizeEnd={ctx.end}
      />
      <div className="node-title">
        <Icon size={14} />
        <input
          className="nodrag"
          aria-label={"节点名称 " + n.title}
          value={n.title}
          maxLength={80}
          onFocus={ctx.begin}
          onChange={(e) => ctx.edit(n.id, { title: e.target.value }, false)}
          onBlur={ctx.end}
        />
        {n.color !== "none" && !n.tags?.length && <span className={"tag-dot " + n.color} />}
        {!!n.tags?.length && <span className="wb-tags">{n.tags.map(c=><i key={c} className={"color-choice "+c} title={colorNames[colors.indexOf(c)]}/>)}</span>}
      </div>
      {solo && <button className="wb-node-tag menu-trigger nodrag" aria-label={"为 "+n.title+" 添加标签"} onClick={() => ctx.tags(n.id)}><Tags size={14}/></button>}
      <div
        className="node-content"
        onDoubleClick={() => {
          if (n.workbench) ctx.openTool(n.id);
          else if (isText) ctx.beginEditing(n.id);
          else if (media) ctx.preview(n);
        }}
      >
        {n.workbench && !media ? <button className="wb-node-face nodrag" data-tool={n.workbench.kind} aria-label={n.workbench.kind==="director"?"进入导演台":undefined} onClick={()=>ctx.openTool(n.id)}>
          <Icon size={36}/>{n.workbench.kind==="director" && <small>在 3D 空间中设计角色、机位与镜头</small>}<span>{n.text || (n.workbench.kind === "director" ? "进入导演台" : "打开"+workbenchNames[n.workbench.kind])}</span>
        </button> : n.extension ? <PluginNodeOutputs extension={n.extension}/> : isText ? (
          editing ? (
            <textarea
              autoFocus
              className="nodrag nowheel node-text"
              aria-label={n.type === "text" ? "文本内容" : "便签内容"}
              placeholder={n.type === "text" ? "输入文本" : "写下想法"}
              value={n.text}
              maxLength={canvasNodeTextLimit}
              onChange={(e) => ctx.edit(n.id, { text: e.target.value }, false)}
              onBlur={() => {
                ctx.end();
                ctx.setEditing(null);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape") {
                  e.preventDefault();
                  if (n.type === "sticky") {
                    e.currentTarget
                      .closest<HTMLElement>(".react-flow__node")
                      ?.focus();
                  } else e.currentTarget.blur();
                }
              }}
            />
          ) : (
            <div className="text-display">
              {n.text || (
                <span>
                  {n.type === "text" ? "双击输入文本" : "按 Enter 或双击添加便签"}
                </span>
              )}
            </div>
          )
        ) : media ? (
          n.type === "audio" ? <AudioNodePreview key={media} media={workspaceURL(mediaURL(media))} title={n.title} rate={data.audioPreviewRate}/> : n.type === "image" ? (
            <img
              src={mediaURL(media) + "?variant=thumb"}
              onError={(ev) => {
                if (!ev.currentTarget.dataset.fallback) {
                  ev.currentTarget.dataset.fallback = "1";
                  ev.currentTarget.src = mediaURL(media);
                }
              }}
              alt={n.title}
              draggable={false}
              loading="lazy"
              decoding="async"
            />
          ) : (
            <div className="node-video" data-poster={n.animated_poster || undefined} style={n.animated_poster && n.poster_ratio ? { aspectRatio: n.poster_ratio } : undefined}>
              {n.animated_poster ? <PosterLoop mediaId={media} title={n.title}/> : <VideoThumb mediaId={media} alt={n.title} />}
              <button
                className="node-play nodrag"
                aria-label={"播放 " + n.title}
                onClick={() => ctx.preview(n)}
              >
                <Play size={24} />
              </button>
            </div>
          )
        ) : (
          <div className="node-placeholder">
            {run && ["queued", "running"].includes(run.status) ? (
              <>
                <LoaderCircle size={26} className="spin" />
                <span>{timeLabel(run)}</span>
              </>
            ) : run?.status === "failed" ? (
              <>
                <AlertCircle size={26} />
                <span>生成失败</span>
              </>
            ) : (
              <>
                <Icon size={28} />
                {solo && (n.type === "image" || n.type === "audio" || n.type === "video") && (
                  <button
                    className="nodrag"
                    onClick={() => ctx.selectMedia(n.id)}
                  >
                    导入{names[n.type]}
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
      {n.workbench&&media&&<button className="wb-open-node nodrag" onClick={()=>ctx.openTool(n.id)}>打开{workbenchNames[n.workbench.kind]}</button>}
      {n.extension && <PluginNodePorts definition={n.extension.definition}/>}
      {["image","video","audio"].includes(n.type) && <Handle
        type="target" position={Position.Left} className="reference-handle"
        aria-label={"连接到 " + n.title}>
        {solo && <button type="button" className="wb-port-button nodrag" aria-label={"为 "+n.title+" 添加输入"}
          onClick={event => {event.stopPropagation();ctx.upstream(n.id);}}><Plus size={14}/></button>}
      </Handle>}
      {(["text","image","audio"].includes(n.type)||(n.type==="video"&&data.videoPort)) && <Handle
        type="source" position={Position.Right} className="reference-handle"
        aria-label={"从 " + n.title + " 连接"}>
        {solo && <button type="button" className="wb-port-button nodrag" aria-label={"从 "+n.title+" 新建连接"} title="新建连接"
          onClick={event => {event.stopPropagation();ctx.downstream(n.id);}}><Plus size={14}/></button>}
      </Handle>}
    </div>
  );
});
const nodeTypes = { content: ContentNode };

export function CanvasWorkspace({
  project,
  studio: initial,
  uploadReport,
}: {
  project: Project;
  studio: Studio;
  uploadReport: UploadReport | null;
}) {
  const session = project.creative_tool;
  const entry: ToolDefinition | undefined = session && creativeTools[session.id];
  const launchTool = useRef(Boolean(entry && typeof location !== "undefined" && new URLSearchParams(location.search).has("openTool")));
  const launchNode = project.document.nodes.find(n=>n.id==="tool-output")?.id ?? "source-1-1";
  const doc = useDocument(project, initial.me.id),
    [studio, setStudio] = useState(initial),
    [runs, setRuns] = useState<Job[]>([]),
    [runsLoaded, setRunsLoaded] = useState(false),
    [runsLoading, setRunsLoading] = useState(true),
    [runsError, setRunsError] = useState(""),
    [selected, setSelected] = useState<string[]>(()=>launchTool.current ? [launchNode] : []),
    [selectedEdges, setSelectedEdges] = useState<string[]>([]);
  const canSaveNow = doc.status === "dirty" || doc.status === "error";
  const aliveRef = useRef(true),
    runsLoadedRef = useRef(false),
    bootStudioRef = useRef({ projectId: project.id, studio: initial }),
    runsTrackerRef = useRef(
      createCanvasRunsTracker<Job>({
        reconcile: reconcileRuns,
        isAlive: () => aliveRef.current,
      }),
    );
  const [editing, setEditing] = useState<string | null>(null),
    [hand, setHand] = useState(false),
    [minimap, setMinimap] = useState(false),
    [showEdges, setShowEdges] = useState(true),
    [toast, setToast] = useState<{ text: string; details?: string[] } | null>(uploadReport);
  const toastPresence = usePresence(toast);
  const [historyKind,setHistoryKind]=useState("all");
  const [panelSession, setPanelSession] = useState(0);
  const [snap,setSnap]=useState(false),[scrollMode,setScrollMode]=useState<"pan"|"zoom">("pan");
  const [expandedComposer,setExpandedComposer]=useState(false);
  const [audioPreviewRate, setAudioPreviewRate] = useState(1);
  const [sourceIds, setSourceIds] = useState<string[]>([]);
  const [fromInput,setFromInput]=useState(false),[connectPoint,setConnectPoint]=useState<{x:number;y:number}|null>(null);
  const [workbenchId, setWorkbenchId, activeWorkbench] = useMediaEditSession<string>();
  const [stackGallery,setStackGallery]=useState<string|null>(null);
  const [galleryMatch, setGalleryMatch] = useState<string | null>(null);
  const scrollToGalleryMatch = useCallback((el: HTMLElement | null) => {
    if (el) {
      const frame = requestAnimationFrame(() => el.scrollIntoView({ block: "nearest" }));
      return () => cancelAnimationFrame(frame);
    }
  }, []);
  const [archived, setArchived] = useState(project.archived_at != null);
  const [archivePending, setArchivePending] = useState(false);
  const archiveLock = useRef(false);
  const projectMenuTrigger = useRef<HTMLSpanElement>(null);
  const projectMenu = useRef<HTMLDivElement>(null);
  const canvasListPath = archived ? "/canvas?view=archived" : "/canvas";
  type LeaveTarget =
    | { kind: "navigate"; path: string }
    | { kind: "create" }
    | { kind: "duplicate" }
    | { kind: "reload" };
  const [leaveFailure, setLeaveFailure] = useState<{
    target: LeaveTarget;
    report?: UploadReport;
    message: string;
    retained: boolean;
  } | null>(null);
  const [leaveAction, setLeaveAction] = useState<"save" | "leave" | null>(null);
  const retryingLeave = leaveAction !== null;
  const [reportConfirmation, setReportConfirmation] = useState<{
    report: UploadReport;
    action: string;
    created: boolean;
    finish: (proceed: boolean) => void;
  } | null>(null);
  const [headerBottom, setHeaderBottom] = useState(60);
  const [workspaceTop, setWorkspaceTop] = useState(60);
  const leaveInFlight = useRef(false);
  const [activeTextNodes,setActiveTextNodes]=useState<string[]>([]);
  const textApplyQueue=useRef<Promise<void>>(Promise.resolve());
  const textPanelRef=useRef<HTMLElement|null>(null);
  const [textPanelHeight,setTextPanelHeight]=useState(180);
  const mediaPanelRef=useRef<HTMLElement|null>(null);
  const [mediaPanelHeight,setMediaPanelHeight]=useState(270);
  const [assetPanelWidth, setAssetPanelWidth] = useState(320);
  const [panel, setPanel] = useState<
      "assets" | "manager" | "search" | "history" | "references" | null
    >(null),
    [pickerTarget, setPickerTarget] = useState<ReplaceTarget | null>(null),
    [downstream, setDownstream] = useState<string | null>(null),
    [context, setContext] = useState<{
      x: number;
      y: number;
      node?: string;
    } | null>(null);
  const [menu, setMenu] = useState<
      | "project"
      | FinishedMenu | "multi-group" | "multi-layout" | "multi-more" | "multi-tags" | "image-tools"
      | "zoom" | "more" | "summary" | "info" | "share"
      | "format"
      | "model"
      | "duration"
      | "advanced"
      | "colors"
      | "versions"
      | "candidates"
      | null
    >(null),
    [submitting, setSubmitting] = useState<string | null>(null),
    [progress, setProgress] = useState<{ index: number; total: number; percent?: number } | null>(null),
    [preview, setPreview] = useState<Preview | null>(null),
    [confirm, setConfirm] = useState<null | (() => void)>(null);
  const choiceOpenedByKeyboard = useRef(false);
  const mountComposerChoice = useCallback((element: HTMLDivElement | null) => {
    const cleanup = alignChoiceMenuToTrigger(element);
    if (element && choiceOpenedByKeyboard.current) {
      const selected = element.querySelector<HTMLButtonElement>(
        'button[aria-pressed="true"]:not(:disabled)',
      );
      (selected ?? element.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? element).focus();
    } else {
      element?.focus({ preventScroll: true });
    }
    return cleanup;
  }, []);
  function toggleComposerChoice(
    event: React.MouseEvent<HTMLButtonElement>,
    choice: "duration" | "candidates",
  ) {
    choiceOpenedByKeyboard.current = event.detail === 0;
    setMenu((current) => current === choice ? null : choice);
  }
  function openComposerChoiceFromKeyboard(
    event: React.KeyboardEvent<HTMLButtonElement>,
    choice: "duration" | "candidates",
  ) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    choiceOpenedByKeyboard.current = true;
    setMenu(choice);
  }
  const [stageChatHost,setStageChatHost]=useState<HTMLDivElement|null>(null);
  const [stageAssistantOpen, setStageAssistantOpen] = useState(false);
  const applyStagePlan = useRef<import("./workbench/director-plan").ApplyDirectorPlan>(null);
  useEffect(() => { setStageAssistantOpen(false); }, [workbenchId]);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantMounted, setAssistantMounted] = useState(false);
  const dismissAssistantLayer = useRef<(() => boolean) | null>(null);
  const assistantLauncher = useRef<HTMLButtonElement>(null);
  const stageAssistantLauncher = useRef<HTMLButtonElement>(null);
  function dismissStageAssistant() {
    setStageAssistantOpen(false);
    stageAssistantLauncher.current?.focus({ preventScroll: true });
  }
  function toggleStageAssistant(opener?: HTMLButtonElement) {
    if (opener) stageAssistantLauncher.current = opener;
    if (!stageAssistantOpen) setStageAssistantOpen(true);
    else if (opener || !dismissAssistantLayer.current?.()) dismissStageAssistant();
  }
  const assistantOpener = useRef<HTMLElement | null>(null);
  const returnAssistantFocus = useRef(false);
  function openAssistant(opener = document.activeElement) {
    if (!assistantOpen && opener instanceof HTMLElement) assistantOpener.current = opener;
    setAssistantMounted(true);
    setAssistantOpen(true);
  }
  function dismissAssistant() {
    returnAssistantFocus.current = true;
    setAssistantOpen(false);
  }
  useLayoutEffect(() => {
    if (assistantOpen || !returnAssistantFocus.current) return;
    returnAssistantFocus.current = false;
    const opener = assistantOpener.current;
    (opener?.isConnected && opener !== document.body ? opener : assistantLauncher.current)
      ?.focus({ preventScroll: true });
  }, [assistantOpen]);
  const [precheckTarget, setPrecheckTarget] = useState<{
    nodeIds: string[];
    title?: string;
    stages?: PrecheckStage[];
    uid?: string;
  } | null>(null);
  const [showPendingBatches, setShowPendingBatches] = useState(false);
  const [pendingRequests, setPendingRequests] = useState<PendingBatch[]>([]);
  useEffect(() => {
    setShowPendingBatches(false);
    setPrecheckTarget(null);
    return watchPendingBatches({ userId: studio.me.id, workspace: project.workspace, projectId: project.id }, setPendingRequests);
  }, [studio.me.id, project.workspace, project.id]);
  const [precheckSubmitting, setPrecheckSubmitting] = useState(false);
  const [gridCropTarget, setGridCropTarget, activeGridCrop] = useMediaEditSession<{
    nodeId: string;
    mediaId: string;
    layout: "2x2" | "3x3";
  }>();
  const splittingGrid = useRef(false);
  const [cinePanelNodeId, setCinePanelNodeId] = useState<string | null>(null);
  const [pendingBgmJobId, setPendingBgmJobId] = useState<number | null>(null);
  const [surface, setSurface] = useState<"canvas" | "document">("canvas");
  // Coming back from the document fades the canvas in (motion.css); the first
  // visit just shows it.
  const [surfaceShown, setSurfaceShown] = useState({
    surface,
    returned: false,
  });
  if (surfaceShown.surface !== surface)
    setSurfaceShown({ surface, returned: surface === "canvas" });
  const [scriptWorkspaceMounted, setScriptWorkspaceMounted] = useState(false);
  const [activeScript, setActiveScript] = useState<{
    id: string;
    path: string;
    body_md: string;
  } | null>(null);
  const scriptWorkspaceRef = useRef<ScriptWorkspaceHandle | null>(null);
  const [scriptJumpReq, setScriptJumpReq] = useState<{
    docId: string;
    anchor?: string;
    shotId?: string;
    line?: number;
    seq: number;
  } | null>(null);
  const openScript = (request?: Omit<NonNullable<typeof scriptJumpReq>, "seq">) => {
    setScriptWorkspaceMounted(true);
    setSurface("document");
    if (request) setScriptJumpReq((previous) => ({ ...request, seq: (previous?.seq ?? 0) + 1 }));
  };
  const openCanvasNode = (nodeId: string) => {
    const owner = stackOwners.get(nodeId);
    const visible = owner ?? nodeId;
    setSurface("canvas");
    selectOne(visible);
    requestAnimationFrame(() => focusNodes([visible]));
    if (owner) {
      setStackGallery(owner);
      setGalleryMatch(nodeId);
    }
  };
  const changeCanvasDocument = (updater: (current: Doc) => Doc, history = true) => {
    doc.change((draft) => ({ ...draft, document: updater(draft.document) }), history);
  };
  const readDirectorInputs = useCallback((nodeId: string) => api<DirectorShotInputs>(
    `/api/canvases/${project.id}/nodes/${encodeURIComponent(nodeId)}/director-inputs`,
  ), [project.id]);
  const readDirectorAudioInputs = useCallback(async (document: Doc, nodes: string[], revision: number) => {
    const ids = [...new Set(nodes)].filter((id) => document.director?.shot_ids.includes(id));
    const checked: DirectorShotInputs[] = [];
    for (let i = 0; i < ids.length; i += 4) {
      checked.push(...await Promise.all(ids.slice(i, i + 4).map(readDirectorInputs)));
    }
    if (checked.some((input) => input.revision !== revision)) throw new Error("画布版本已变更，请重新载入");
    return Object.assign({}, ...checked.map((input) => input.audio_inputs)) as DirectorAudioInputs;
  }, [readDirectorInputs]);
  const [projectCanvases, setProjectCanvases] = useState<
    WorkspaceCanvasSummary[]
  >([]);
  const [projectSearch, setProjectSearch] = useState("");
  const [projectListError, setProjectListError] = useState("");
  const [projectListLoading, setProjectListLoading] = useState(false);
  const [projectListAttempt, setProjectListAttempt] = useState(0);
  useEffect(() => {
    if (menu !== "project") return;
    let active = true;
    setProjectCanvases([]);
    setProjectListLoading(true);
    setProjectListError("");
    void scriptApi.listCanvases()
      .then(res => { if (active) setProjectCanvases(res.projects); })
      .catch(error => { if (active) setProjectListError(error.message); })
      .finally(() => { if (active) setProjectListLoading(false); });
    return () => { active = false; };
  }, [menu, projectListAttempt]);
  const matchingProjects = menu === "project" ? projectCanvases.filter(c =>
    c.title.toLowerCase().includes(projectSearch.trim().toLowerCase()),
  ).slice(0, 12) : [];
  const [aiStoryboard, setAiStoryboard] = useState(0);
  const [applyingStoryboard, setApplyingStoryboard] = useState(false);
  const titleEdit = useRef<{ original: string; last: string } | null>(null);
  const managerTrigger = useRef<HTMLButtonElement>(null);
  function closeAssetManager() {
    setPanel(null);
    managerTrigger.current?.focus({ preventScroll: true });
  }
  const shareTrigger = useRef<HTMLButtonElement>(null);
  const [shareCopied, setShareCopied] = useState(false);
  useEffect(() => {
    if (!shareCopied) return;
    const timer = setTimeout(() => setShareCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [shareCopied]);
  const [candidateCount, setCandidateCount] = useState<1 | 2>(1);
  const [confirmCandidates, setConfirmCandidates] = useState(false);
  const [candidateError, setCandidateError] = useState("");
  const [compareNode, setCompareNode] = useState<string | null>(null);
  const [sharedReference, setSharedReference] = useState<string | null>(null);
  const [referenceTargets, setReferenceTargets] = useState<string[]>([]);
  const [frameError, setFrameError] = useState("");
  const [showCrop, setShowCrop] = useState(false);
  const [extractingTarget, setExtractingTarget] = useState<"frame" | "next" | null>(null);
  const extracting = extractingTarget !== null;
  const [modelSearch,setModelSearch]=useState('');
  const previewPlayer = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!preview || preview.node.type !== "video") return;
    const el = previewPlayer.current;
    if (!el) return;
    if (preview.tail && el.readyState >= HTMLMediaElement.HAVE_METADATA && Number.isFinite(el.duration)) {
      el.pause();
      el.currentTime = Math.max(0, el.duration - 0.05);
    }
    return () => {
      el.pause();
      if (!el.isConnected) {
        el.removeAttribute("src");
        el.load();
      }
    };
  }, [preview]);
  const [assetType, setAssetType] = useState<"all" | "image" | "video" | "audio">("all"),
    [assetSelection, setAssetSelection] = useState<Set<string>>(new Set()),
    [windowSize, setWindowSize] = useState({ w: innerWidth, h: innerHeight });
  const graphVisible = surface === "canvas";
  const maxAssetWidth = windowSize.w > 760 ? Math.min(640, windowSize.w - 400) : Math.max(240, windowSize.w - 24);
  const assetWidth = Math.min(assetPanelWidth, maxAssetWidth);
  const managerInset = graphVisible && panel === "manager" && windowSize.w > 760 ? assetWidth : 0;
  const flow = useReactFlow<RFNode>(),
    theme = useTheme(),
    workspaceRef = useRef<HTMLDivElement | null>(null),
    runsRef = useRef(runs),
    studioRef = useRef(studio),
    lastPolledStudioRef = useRef<{ fp: string; value: Studio } | null>(null),
    rfNodeCacheRef = useRef(new Map<string, RFNode>()),
    rfEdgeCacheRef = useRef(new Map<string, FlowEdge>()),
    moveResumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null),
    fileRef = useRef<HTMLInputElement>(null),
    modelButtonRef = useRef<HTMLButtonElement>(null),
    modelMenuRef = useRef<HTMLDivElement>(null),
    fileTarget = useRef<ReplaceTarget | null>(null),
    clipboard = useRef<(CanvasClipboard & { plainText: string }) | null>(null),
    dragging = useRef(false);
  runsRef.current = runs;
  studioRef.current = studio;
  useEffect(() => {
    const input = fileRef.current;
    const cancel = () => { fileTarget.current = null; };
    input?.addEventListener("cancel", cancel);
    return () => input?.removeEventListener("cancel", cancel);
  }, []);
  useEffect(() => {
    if (preview?.node.type === "video") {
      canvasVideoThumbnails.pause("preview-open");
      return () => canvasVideoThumbnails.resume("preview-open");
    }
  }, [preview?.node.type]);
  useEffect(
    () => () => {
      if (moveResumeTimerRef.current !== null) {
        clearTimeout(moveResumeTimerRef.current);
        moveResumeTimerRef.current = null;
      }
      canvasVideoThumbnails.resume("viewport-move");
      canvasVideoThumbnails.resume("preview-open");
    },
    [],
  );
  const runsByNode = useMemo(() => indexRunsByNode(runs), [runs]);
  const runById = useMemo(
    () => new Map(runs.map((job) => [job.id, job])),
    [runs],
  );
  const nodeById = useMemo(
    () => new Map(doc.value.document.nodes.map((node) => [node.id, node])),
    [doc.value.document.nodes],
  );
  useEffect(() => {
    setSelected(ids => ids.every(id => nodeById.has(id)) ? ids : ids.filter(id => nodeById.has(id)));
  }, [nodeById]);
  useEffect(() => {
    const existing = new Set(doc.value.document.edges.map(edge => edge.id));
    setSelectedEdges(ids => ids.every(id => existing.has(id)) ? ids : ids.filter(id => existing.has(id)));
  }, [doc.value.document.edges]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const selectedNodes = useMemo(
    () => doc.value.document.nodes.filter((n) => selectedSet.has(n.id)),
    [doc.value.document.nodes, selectedSet],
  );
  const canDownloadSelected = useMemo(
    () => hasDownloadableNodes(selectedNodes, runs),
    [selectedNodes, runs],
  );
  const active = selected[0] ? nodeById.get(selected[0]) : undefined,
    single = selected.length === 1 && active ? active : null;
  const activeColors=single?.tags ?? (single && single.color!=="none" ? [single.color] : []);
  const toolNode=workbenchId?nodeById.get(workbenchId):undefined;
  const fusionNode = graphVisible && toolNode?.workbench?.fusion ? toolNode : undefined;
  const hasLegacyReferences = surface === "canvas" && Boolean(single?.asset_packs?.length);
  const [legacyRead, setLegacyRead] = useState<Map<string, Pack> | "failed" | null>(null);
  const [legacyReadAttempt, setLegacyReadAttempt] = useState(0);
  const legacyPacks = legacyRead instanceof Map ? legacyRead : null;
  useEffect(() => {
    if (!hasLegacyReferences) return;
    let active = true;
    setLegacyRead(null);
    void api<{ packs: Pack[] }>("/api/asset-packs").then(({ packs }) => {
      if (active) setLegacyRead(new Map(packs.map(pack => [pack.id, pack])));
    }).catch(() => {
      if (active) setLegacyRead("failed");
    });
    return () => { active = false; };
  }, [hasLegacyReferences, project.workspace, legacyReadAttempt]);
  const current = single ? resolveNodeFromIndex(single, runsByNode) : null;
  const finishedKind=current?.media && single && !single.workbench && (single.type==="image"||single.type==="video"||single.type==="audio") ? single.type : null;
  const editTemplate=finishedKind==="image" && single ? doc.value.document.nodes.find(n=>n.edit_template&&n.media_id&&doc.value.document.edges.some(e=>e.source===n.id&&e.target===single.id)):undefined;
  const keyframes = session?.film ? nodeById.get("tool-output") : undefined;
  const speechLine = session?.id === "avatar" ? nodeById.get("tool-speaker")?.dialogue_lines?.[0] : undefined;
  const speechModel = speechLine?.model;
  const speechAvailable = !!speechModel && !!project.tool_models?.speech?.includes(speechModel);
  const speechQuote = speechAvailable ? studio.pricing.items.find(row=>row.key.startsWith(speechModel + "|"))?.amount : null;
  const speechRun = speechLine && runs.filter(r=> r.canvas_node === "dialogue:tool-speaker:speech" && r.inputs?.text===speechLine.text && r.inputs?.voice_id===speechLine.voice_id && r.inputs?.model===speechModel).sort((a,b)=>b.id-a.id)[0];
  function toolMedia(id: string, kind: Kind) {
    const node = nodeById.get(id);
    return node?.type === kind ? resolveNodeFromIndex(node, runsByNode).media : null;
  }
  const creativeGrid = keyframes ? toolMedia(keyframes.id, "image") : null;
  const creativeGridSide = creativeGrid && runs.some(r => r.result === creativeGrid && r.animation_frames === 16) ? 4 : 2;
  const completedVersions = current?.list.filter((job) => job.status === "done" && job.result) ?? [];
  const shotIds = doc.value.document.shots ?? [];
  const availableModel = useCallback(
    (model: string) =>
      (!session || !!project.tool_models?.image.includes(model)) &&
      !!studio.model_forms?.[model]?.canvas &&
      (studio.model_access || studio.model_policy?.enabled)?.[model] === true &&
      (model !== "gpt-image-2.6-sunburst" || studio.images.configured || !!studio.pricing?.published?.some(p => p.model === model && p.price.kind !== "chat")) &&
      (studio.model_catalog?.[model]?.provider !== "flow" ||
        Boolean(studio.flow?.configured)),
    [
      session, project.tool_models,
      studio.model_forms,
      studio.model_access,
      studio.model_policy,
      studio.images.configured,
      studio.pricing?.published,
      studio.model_catalog,
      studio.flow?.configured,
    ],
  );
  const formatVideoModelLabel = useCallback(
    (modelId: string) =>
      FlowPicker.label(studio.model_catalog, modelId) ||
      studio.video_models?.[modelId] ||
      studio.model_catalog?.[modelId]?.label ||
      modelId,
    [studio.model_catalog, studio.video_models],
  );
  const resolveNodeTailContinuation = useCallback(
    (node: CanvasNode, run?: Job) =>
      resolveNextShotContinuation(
        studio,
        node.params.model,
        {
          ratio: run?.ratio || node.params.ratio,
          seconds: run?.seconds || node.params.seconds,
        },
        availableModel,
        formatVideoModelLabel,
      ),
    [studio, availableModel, formatVideoModelLabel],
  );
  const shots = shotIds.flatMap((id) => {
    const node = nodeById.get(id);
    return node ? [node] : [];
  });
  const compared = compareNode ? nodeById.get(compareNode) : undefined;
  const comparisonRuns = compared ? resolveNodeFromIndex(compared, runsByNode).list.filter((job) => job.status === "done" && job.result) : [];
  const defaultImageModel =
    (studio.images.default_model && availableModel(studio.images.default_model)
      ? studio.images.default_model
      : Object.keys(studio.images.models || {}).find(availableModel)) || "";
  const defaultVideoModel =
    Object.keys(studio.video_models || {}).find(availableModel) || "";
  const videoReferenceModel = Object.keys(studio.video_models || {}).find(id=>availableModel(id) &&
    (studio.model_forms[id]?.references?.counts?.video??0)>0);
  const imageReferenceChoices = Object.entries(studio.images.models || {}).filter(([id]) => {
    const refs = studio.model_forms[id]?.references;
    return availableModel(id) && refs && refs.max > 0 && (refs.counts?.image ?? 1) > 0;
  }).sort(([left], [right]) => Number(right === defaultImageModel) - Number(left === defaultImageModel));
  const imageReferenceModel = imageReferenceChoices[0]?.[0];
  const posterModels = Object.entries(studio.video_models || {}).filter(([id]) => {
    const form = studio.model_forms[id];
    const refs = form?.references;
    return availableModel(id) && refs && refs.min <= 1 && refs.max >= 1 && (refs.counts?.image ?? refs.max) >= 1 &&
      defaultPosterSeconds(form.fields.seconds, studio.model_catalog?.[id]?.seconds) !== undefined;
  });
  const imagesEnabled = Object.keys(studio.images.models || {}).some(availableModel);
  const rawModelChoices = Object.entries(single?.type==='image' ? studio.images.models || {} : studio.video_models || {}).filter(([model])=>availableModel(model));
  const requestedModel = single?.params.model || (single?.type === 'image' ? (defaultImageModel || 'gpt-image-2.6-sunburst') : defaultVideoModel);
  const published = (model: string) => Boolean(studio.pricing?.published?.some(entry => entry.model === model && entry.price.kind !== "chat"));
  const selectedModel = (!session && published(requestedModel)) || rawModelChoices.some(([id])=>id===requestedModel) ? requestedModel : FlowPicker.resolve(studio.model_catalog,requestedModel,availableModel,single?.params) || rawModelChoices[0]?.[0] || '';
  const modelChoices = FlowPicker.grouped(Object.fromEntries(rawModelChoices),studio.model_catalog,availableModel,selectedModel,single?.params);
  const flowModel=studio.model_catalog?.[selectedModel]?.provider==='flow'?studio.model_catalog[selectedModel]:null;
  const flowParameters=flowModel?.family?FlowPicker.options(studio.model_catalog,selectedModel,availableModel):null;
  const form = studio.model_forms?.[selectedModel];
  const nativeMedia = published(selectedModel);
  const displayParams = useMemo(() => {
    const params = single?.params ?? defaultCanvasParams;
    if (!form || !selectedModel || (single?.type !== "image" && single?.type !== "video")) return params;
    return nativeMedia ? { ...params, model: selectedModel } : legacyGenerationParams(params, selectedModel, form, flowModel);
  }, [single?.params, single?.type, selectedModel, form, nativeMedia, flowModel]);
  const fields = form?.fields;
  const BUILTIN_CANVAS_PARAM_KEYS = useMemo(
    () =>
      new Set([
        "ratio",
        "resolution",
        "seconds",
        "quality",
        "image_quality",
        "seed",
        "sampling_steps",
        "fast_mode",
        "flow_source_job",
      ]),
    [],
  );
  const customFormFields = useMemo(
    () =>
      Object.entries(fields ?? {}).filter(
        ([k]) => !BUILTIN_CANVAS_PARAM_KEYS.has(k),
      ),
    [fields, BUILTIN_CANVAS_PARAM_KEYS],
  );
  const formConstraints = useMemo(() => {
    if (!form || !single) return undefined;
    const vals: FormValues = {
      ratio: displayParams.ratio,
      resolution: displayParams.resolution,
      seconds: displayParams.seconds,
      quality: displayParams.quality,
      image_quality: displayParams.image_quality,
      fast_mode: Boolean(displayParams.fast_mode),
      sampling_steps: displayParams.sampling_steps,
    };
    for (const [k, field] of Object.entries(form.fields)) {
      if (BUILTIN_CANVAS_PARAM_KEYS.has(k)) continue;
      const raw = single.extra_params?.[k];
      if (
        typeof raw === "string" ||
        typeof raw === "number" ||
        typeof raw === "boolean"
      ) {
        vals[k] = raw;
      } else if (field.default !== undefined) {
        vals[k] = field.default;
      }
    }
    return evaluateFormConstraints(form, vals);
  }, [
    form,
    BUILTIN_CANVAS_PARAM_KEYS,
    displayParams,
    single?.extra_params,
  ]);
  const stepsOptions = (fields?.sampling_steps?.enum ?? []).map(Number).filter(v=>v!==form?.fastSteps) as Params["sampling_steps"][];
  const muse = form?.nativeResolution;
  const currentImageEnabled = imagesEnabled && availableModel(selectedModel);
  const matchingModels = modelChoices.filter(([id, label]) =>
    (label + " " + id).toLowerCase().includes(modelSearch.trim().toLowerCase()),
  );
  const closeModelMenu = () => { setMenu(null); modelButtonRef.current?.focus(); };
  useEffect(() => {
    if (menu !== 'model') return;
    setModelSearch("");
    const frame = requestAnimationFrame(() => {
      (modelMenuRef.current?.querySelector("input") || modelMenuRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]:not(:disabled)') || modelMenuRef.current?.querySelector<HTMLButtonElement>('[role="option"]:not(:disabled)'))?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [menu, selectedModel]);
  const modelKeys = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (menu !== 'model') {
      if (event.target === modelButtonRef.current && ['ArrowDown','ArrowUp'].includes(event.key)) {
        event.preventDefault();event.stopPropagation();setMenu('model');
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();event.stopPropagation();closeModelMenu();return;
    }
    if (event.target instanceof HTMLInputElement && ["Home", "End"].includes(event.key)) {
      event.stopPropagation();
      return;
    }
    if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
      event.preventDefault();event.stopPropagation();
      const options=[...(modelMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') || [])];
      const current=options.indexOf(document.activeElement as HTMLButtonElement);
      const index = stepChoiceMenuFocus(options, current, event.key);
      options[index]?.focus();
    }
  };

  const notify = useCallback((text: string, details?: string[]) => setToast({ text, details }), []);
  const uploadPresence = usePresence(progress);
  const { hasUnsavedChanges } = doc;
  const closeProjectMenu = useCallback(() => {
    if (projectMenu.current?.contains(document.activeElement))
      projectMenuTrigger.current?.querySelector("button")?.focus();
    setMenu((current) => current === "project" ? null : current);
  }, []);
  useEffect(() => {
    if (menu === "project") {
      setProjectSearch("");
      projectMenu.current?.querySelector("input")?.focus();
    }
  }, [menu]);
  const changeArchive = async () => {
    if (archiveLock.current) return;
    archiveLock.current = true;
    setArchivePending(true);
    try {
      const result = await api<{ archived_at: number | null }>(
        `/api/canvases/${project.id}/archive`,
        undefined,
        archived ? "DELETE" : "PUT",
      );
      const next = result.archived_at !== null;
      setArchived(next);
      closeProjectMenu();
      notify(next ? "已归档，原链接仍可编辑" : "已恢复到画布列表");
    } catch (error) {
      notify((error as Error).message);
    } finally {
      archiveLock.current = false;
      setArchivePending(false);
    }
  };
  useEffect(() => {
    if (!toast || toast.details) return;
    const timer = setTimeout(() => setToast(null), noticeDuration);
    return () => clearTimeout(timer);
  }, [toast]);
  const loadRuns = useCallback(
    async ({
      showLoading,
      silent,
      refreshStudio = true,
    }: {
      showLoading?: boolean;
      silent?: boolean;
      refreshStudio?: boolean;
    } = {}) => {
      const assetsAtStart = studioRef.current.assets;
      return runsTrackerRef.current.runFetch(
        async () => {
          const [data, state] = await Promise.all([
            api<{ runs: Job[] }>(`/api/canvases/${project.id}/runs`),
            refreshStudio ? api<Studio>("/api/state") : undefined,
          ]);
          return { runs: data.runs, extra: state };
        },
        {
          silent,
          isAlive: () => aliveRef.current,
          onStart: () => {
            if (showLoading) setRunsLoading(true);
          },
          onCommit: (nextRuns, state) => {
            runsLoadedRef.current = true;
            runsRef.current = nextRuns;
            setRuns(nextRuns);
            if (state) {
              const nextFp = studioFingerprint(state);
              if (
                !lastPolledStudioRef.current ||
                lastPolledStudioRef.current.fp !== nextFp ||
                studioRef.current !== lastPolledStudioRef.current.value
              ) {
                lastPolledStudioRef.current = { fp: nextFp, value: state };
                setStudio(current => {
                  if (
                    current.assets === assetsAtStart ||
                    current.workspace_id !== state.workspace_id ||
                    current.me.id !== state.me.id
                  ) return state;
                  // A poll can finish after an upload receipt from the same workspace.
                  const knownIds = new Set([...assetsAtStart, ...state.assets].map(asset => asset.id));
                  const added = current.assets.filter(asset => !knownIds.has(asset.id));
                  return added.length ? { ...state, assets: [...added, ...state.assets] } : state;
                });
              }
            }
            setRunsLoaded(true);
            setRunsError("");
          },
          onError: (e) => {
            if (shouldRedirectRunsError(e) && !hasUnsavedChanges()) {
              location.assign("/studio");
            } else {
              setRunsError(formatRunsError(e));
            }
          },
          onFinally: () => {
            if (aliveRef.current) setRunsLoading(false);
          },
        },
      );
    },
    [project.id, hasUnsavedChanges],
  );
  const ensureFreshRuns = useCallback(
    () =>
      runsTrackerRef.current.ensureFresh(() =>
        loadRuns({ showLoading: false, silent: false }),
      ),
    [loadRuns],
  );
  const fetchRuns = useCallback(
    () => loadRuns({ showLoading: true }),
    [loadRuns],
  );
  useEffect(() => {
    aliveRef.current = true;
    runsLoadedRef.current = false;
    runsTrackerRef.current.reset([]);
    lastPolledStudioRef.current = {
      fp: studioFingerprint(studioRef.current),
      value: studioRef.current,
    };
    let inFlightRefreshStudio = false;
    let pendingStudioRefresh = false;
    const update = (refreshStudio = true) => {
      if (runsTrackerRef.current.hasInFlight()) {
        if (refreshStudio && !inFlightRefreshStudio)
          pendingStudioRefresh = true;
        return;
      }
      inFlightRefreshStudio = refreshStudio;
      pendingStudioRefresh = false;
      void loadRuns({
        showLoading: !runsLoadedRef.current,
        silent: true,
        refreshStudio,
      }).finally(() => {
        if (pendingStudioRefresh && aliveRef.current && !document.hidden) {
          pendingStudioRefresh = false;
          update(true);
        }
      });
    };
    const reuseBootStudio =
      bootStudioRef.current.projectId === project.id &&
      bootStudioRef.current.studio === studioRef.current;
    update(!reuseBootStudio);
    const onVisible = () => {
      if (!document.hidden) update(true);
    };
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(() => {
      if (!document.hidden) update(true);
    }, 5000);
    return () => {
      aliveRef.current = false;
      runsTrackerRef.current.reset([]);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(timer);
    };
  }, [loadRuns]);
  useEffect(() => {
    const resize = () => setWindowSize({ w: innerWidth, h: innerHeight });
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const previousScreenWidth = useRef(windowSize.w);
  useEffect(() => {
    const resized = previousScreenWidth.current !== windowSize.w;
    previousScreenWidth.current = windowSize.w;
    const nodes = doc.ref.current.document.nodes;
    const node = innerWidth <= 760 && nodes.find(item => item.id === selected[0]);
    if (node) {
      const { width, height } = displayedNodeSize(node);
      const zoom = Math.max(0.25, Math.min(1, (innerWidth - 112) / width));
      void flow.setViewport({
        zoom,
        x: innerWidth * 0.55 - (node.x + width / 2) * zoom,
        y: innerHeight * 0.3 - (node.y + height / 2) * zoom,
      });
    } else if (resized) {
      const current = flow.getViewport();
      const next = keepCanvasInView(nodes, current, innerWidth, innerHeight);
      if (next !== current) void flow.setViewport(next);
    }
  }, [windowSize.w]);
  const edit = useCallback(
    (id: string, patch: Partial<CanvasNode>, history = true) =>
      doc.change(
        (d) => ({
          ...d,
          document: {
            ...d.document,
            nodes: d.document.nodes.map((n) =>
              n.id === id ? { ...n, ...patch } : n,
            ),
          },
        }),
        history,
      ),
    [doc.change],
  );
  useEffect(() => {
    if (doc.status === "conflict") return;
    doc.change((draft) => {
      const document = promoteOrdinaryCanvasAudio(draft.document, runById);
      return document === draft.document ? draft : { ...draft, document };
    }, false);
  }, [runById, doc.value.document, doc.status]);
  useEffect(() => {
    if (doc.status !== "saved") return;
    const currentDoc = doc.value.document;
    const nodes = directorCompletedAudioNodes(currentDoc, runById);
    if (!nodes.length) return;
    const revision = doc.revision.current;
    let current = true;
    let reading = false;
    const promote = async () => {
      if (reading) return;
      reading = true;
      try {
        const inputs = await readDirectorAudioInputs(currentDoc, nodes, revision);
        if (!current || currentDoc !== doc.ref.current.document || revision !== doc.revision.current) return;
        const next = directorAudioPromotion(currentDoc, runs, inputs);
        if (next !== currentDoc) changeCanvasDocument(() => next, false);
      } catch {
        // Preserve pending takes while the saved inputs are unavailable.
      } finally {
        reading = false;
      }
    };
    if (!document.hidden) void promote();
    const retry = window.setInterval(() => {
      if (!document.hidden) void promote();
    }, 5000);
    const onVisible = () => {
      if (!document.hidden) void promote();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      current = false;
      window.clearInterval(retry);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [doc.status, doc.value.document, runById, readDirectorAudioInputs]);
  const beginEditing = useCallback(
    (id: string) => {
      doc.begin();
      setEditing(id);
    },
    [doc.begin],
  );
  // Nodes that appeared after the canvas loaded, until when their entrance may
  // still start. A node takes its entrance on first mount, so one the
  // virtualised canvas remounts while panning has already arrived.
  const nodesEnteringRef = useRef(new Map<string, number>());
  const contextValue = useMemo(
    () => ({
      edit,
      begin: doc.begin,
      end: doc.end,
      tags: (id:string)=>{setSelected([id]);setMenu("colors");},
      downstream: (id:string)=>{setSourceIds([]);setFromInput(false);setConnectPoint(null);setDownstream(id)},
      upstream: (id:string)=>{setSourceIds([]);setFromInput(true);setConnectPoint(null);setDownstream(id)},
      openTool: setWorkbenchId,
      openStack: (id: string) => { setGalleryMatch(null); setStackGallery(id); },
      selectMedia: openMediaPicker,
      preview: (node: CanvasNode) => {
        const { media, run } = resolveNode(node, runsRef.current);
        if (media) {
          setFrameError("");
          setPreview({ node, media, run });
        }
      },
      beginEditing,
      setEditing,
      rerunGroup: (groupId: string) => {
        const group = doc.ref.current.document.nodes.find((n) => n.id === groupId);
        void doc
          .flush()
          .then(() => {
            setPrecheckTarget({
              nodeIds: [groupId],
              title: `工作流组预检 · ${group?.title || "未命名组"}`,
              stages: ["image", "video", "narration", "dialogue"],
            });
          })
          .catch((e) => notify((e as Error).message));
      },
      ungroup: (groupId: string) => {
        doc.change((d) => ({
          ...d,
          document: {
            ...d.document,
            nodes: d.document.nodes
              .filter((n) => n.id !== groupId)
              .map((n) => (n.parent_id === groupId ? { ...n, parent_id: null } : n)),
          },
        }));
        setSelected((cur) => cur.filter((id) => id !== groupId));
        notify("已解散工作流组");
      },
      takeEntrance: (id: string) => {
        const until = nodesEnteringRef.current.get(id);
        nodesEnteringRef.current.delete(id);
        return until !== undefined && performance.now() < until;
      },
    }),
    [edit, doc.begin, doc.end, beginEditing, doc.ref, doc.flush, doc.change],
  );
  const createGroupFromSelection = useCallback((stack = false) => {
    setMenu(null);
    const picked = doc.ref.current.document.nodes.filter(
      (n) => selected.includes(n.id) && n.type !== "group",
    );
    if (picked.length < 2) {
      notify("请先框选或 Shift 多选至少 2 个节点");
      return;
    }
    if (doc.ref.current.document.nodes.length >= canvasNodeLimit) {notify(`每张画布最多 ${canvasNodeLimit} 个节点`); return;}
    const pad = 44;
    const minX = Math.min(...picked.map((n) => n.x)) - pad;
    const minY = Math.min(...picked.map((n) => n.y)) - pad - 24;
    const maxX = Math.max(...picked.map((n) => n.x + n.width)) + pad;
    const maxY = Math.max(...picked.map((n) => n.y + n.height)) + pad;
    if (maxX - minX > 3200 || maxY - minY > 3200) {notify("选区超出工作流组尺寸，请将节点移近后重试");return;}
    const groupCount =
      doc.ref.current.document.nodes.filter((n) => n.type === "group").length + 1;
    const group = newNode("group", minX, minY, groupCount);
    if (stack) {group.stack_collapsed = true; group.title = "堆叠 " + groupCount;}
    group.width = Math.min(3200, Math.max(260, Math.round(maxX - minX)));
    group.height = Math.min(3200, Math.max(180, Math.round(maxY - minY)));
    const pickedIds = new Set(picked.map((n) => n.id));
    doc.change((d) => ({
      ...d,
      document: {
        ...d.document,
        nodes: [
          group,
          ...d.document.nodes.map((n) =>
            pickedIds.has(n.id) ? { ...n, parent_id: group.id } : n,
          ),
        ],
      },
    }));
    setSelected([group.id]);
    setSelectedEdges([]);
    notify(`已创建「${group.title}」（包含 ${picked.length} 个节点）`);
  }, [doc, selected]);
  const videoPort = true; // Timelines always accept video inputs.
  const stackOwners = useMemo(() => collapsedStackOwners(doc.value.document.nodes), [doc.value.document.nodes]);
  const nodesSeededRef = useRef(false);
  const { nodes, hasLoadedImage } = useMemo(() => {
    const prevCache = rfNodeCacheRef.current;
    const nextCache = new Map<string, RFNode>();
    // A node that appears after the canvas loaded (created, pasted, restored,
    // or added by a teammate) settles in when its element first mounts
    // (ContentNode). Bulk arrivals just appear.
    const now = performance.now();
    const entering = nodesEnteringRef.current;
    for (const [id, until] of entering) if (until <= now) entering.delete(id);
    if (nodesSeededRef.current) {
      const fresh = doc.value.document.nodes.filter((n) => !prevCache.has(n.id));
      if (fresh.length <= 24)
        for (const n of fresh) entering.set(n.id, now + NODE_ENTER_MS);
    }
    nodesSeededRef.current = true;
    let loadedImage = false;
    const childCounts = new Map<string, number>();
    const covers = new Map<string,string>();
    for (const node of doc.value.document.nodes) {
      if (node.parent_id) {
        const owner = stackOwners.get(node.id);
        if (owner && node.type === "image" && !covers.has(owner)) {
          const cover = resolveNodeFromIndex(node,runsByNode).media;
          if(cover) covers.set(owner,cover);
        }
        childCounts.set(node.parent_id, (childCounts.get(node.parent_id) ?? 0) + 1);
      }
    }
    const list = doc.value.document.nodes.map((n) => {
      const resolved = resolveNodeFromIndex(n, runsByNode);
      if (n.type === "image" && resolved.media) loadedImage = true;
      const isSelected = selectedSet.has(n.id);
      const previewRate = n.type === "audio" && isSelected && selectedSet.size === 1 ? audioPreviewRate : undefined;
      const isEditing = editing === n.id;
      const childCount = n.type === "group" ? (childCounts.get(n.id) ?? 0) : undefined;
      const prev = prevCache.get(n.id);
      if (
        prev &&
        prev.data.item === n &&
        prev.data.media === resolved.media &&
        prev.data.audioPreviewRate === previewRate &&
        prev.data.run === resolved.run &&
        prev.data.videoPort === videoPort &&
        prev.data.editing === isEditing &&
        prev.data.controls === (isSelected && selectedSet.size === 1) &&
        prev.data.childCount === childCount &&
        prev.data.cover === covers.get(n.id) &&
        Boolean(prev.hidden) === stackOwners.has(n.id) &&
        prev.selected === isSelected
      ) {
        nextCache.set(n.id, prev);
        return prev;
      }
      const collapsed = n.type === "group" && n.stack_collapsed;
      const size = displayedNodeSize(n);
      const next: RFNode = {
        id: n.id,
        type: "content" as const,
        position: { x: n.x, y: n.y },
        zIndex: n.type === "group" && !collapsed ? -1 : isSelected ? 1 : 0,
        hidden: stackOwners.has(n.id),
        data: {
          item: n,
          videoPort,
          editing: isEditing, controls:isSelected && selectedSet.size === 1,
          media: resolved.media,
          audioPreviewRate: previewRate,
          run: resolved.run,
          childCount, cover:covers.get(n.id),
        },
        handles: buildNodeHandles(collapsed ? {...n,...size,type:"image"} : n, videoPort),
        measured: size, ...size, style:size,
        selected: isSelected,
        ariaLabel:
          names[n.type] + "节点 " + n.title +
          (n.type === "sticky" && !n.extension ? "，按 Enter 编辑" : ""),
      };
      nextCache.set(n.id, next);
      return next;
    });
    rfNodeCacheRef.current = nextCache;
    return { nodes: list, hasLoadedImage: loadedImage };
  }, [doc.value.document.nodes, runsByNode, selectedSet, videoPort, editing, stackOwners, audioPreviewRate]);
  const selectedEdgeSet = useMemo(() => new Set(selectedEdges), [selectedEdges]);
  const edges = useMemo(() => {
    const prevCache = rfEdgeCacheRef.current;
    const nextCache = new Map<string, FlowEdge>();
    const list = doc.value.document.edges.map((e) => {
      const isSelected = selectedEdgeSet.has(e.id);
      const source = stackOwners.get(e.source) ?? e.source, target = stackOwners.get(e.target) ?? e.target;
      const sourceHandle = source === e.source && !isCanvasDerivedPort(e.sourcePort) ? e.sourcePort : undefined;
      // Baked motion and panorama inputs share the director node's visible handle.
      const targetHandle = target === e.target && e.targetPort !== "motion" ? e.targetPort : undefined;
      const hidden = !showEdges || source === target;
      const prev = prevCache.get(e.id);
      if (
        prev &&
        prev.source === source &&
        prev.target === target &&
        prev.sourceHandle === sourceHandle &&
        prev.targetHandle === targetHandle &&
        prev.selected === isSelected &&
        prev.hidden === hidden
      ) {
        nextCache.set(e.id, prev);
        return prev;
      }
      const next: FlowEdge = {
        ...e,
        source, target, sourceHandle, targetHandle,
        type: "default",
        selected: isSelected,
        hidden,
        style: EDGE_STYLE,
        interactionWidth: 20,
        ariaLabel: "参考连线",
      };
      nextCache.set(e.id, next);
      return next;
    });
    rfEdgeCacheRef.current = nextCache;
    return list;
  }, [doc.value.document.edges, showEdges, selectedEdgeSet, stackOwners]);
  const onNodesChange = useCallback(
    (changes: NodeChange<RFNode>[]) => {
      const select = changes.filter((c) => c.type === "select");
      if (select.length)
        setSelected((current) => {
          const next = new Set(current);
          for (const c of select) {
            if (c.type === "select") {
              if (c.selected) next.add(c.id);
              else next.delete(c.id);
            }
          }
          if (
            next.size === current.length &&
            current.every((id) => next.has(id))
          ) {
            return current;
          }
          return [...next];
        });
      const mutations = changes.filter(
        (c) =>
          (c.type === "position" && Boolean(c.position)) ||
          (c.type === "dimensions" && Boolean(c.resizing && c.dimensions)),
      );
      const keyboardMove =
        mutations.some((c) => c.type === "position" && c.dragging === false) &&
        !dragging.current;
      if (keyboardMove) doc.begin();
      if (mutations.length)
        doc.change(
          (d) => {
            const positions = new Map<string, {x: number; y: number}>();
            const sizes = new Map<string, {width: number; height: number}>();
            for (const c of mutations) {
              if (c.type === "position" && c.position) positions.set(c.id, c.position);
              if (c.type === "dimensions" && c.dimensions) sizes.set(c.id, c.dimensions);
            }
            const moved = moveNodes(d.document.nodes, positions, sizes.size ? new Set(sizes.keys()) : undefined);
            const nextNodes = sizes.size ? moved.map(n => {
              const size = sizes.get(n.id);
              return size && (size.width !== n.width || size.height !== n.height) ? {...n, ...size} : n;
            }) : moved;
            return nextNodes.some((n, i) => n !== d.document.nodes[i])
              ? { ...d, document: { ...d.document, nodes: nextNodes } } : d;
          },
          false,
        );
      if (keyboardMove) doc.end();
    },
    [doc.change, doc.begin, doc.end],
  );
  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    setSelectedEdges((current) => {
      const next = new Set(current);
      for (const c of changes)
        if (c.type === "select") {
          if (c.selected) next.add(c.id);
          else next.delete(c.id);
        }
      if (
        next.size === current.length &&
        current.every((id) => next.has(id))
      ) {
        return current;
      }
      return [...next];
    });
  }, []);
  const connect = useCallback(
    (connection: Connection) => {
      const error = connectionError(
        doc.ref.current.document,
        connection.source,
        connection.target,
        connection.sourceHandle,
        connection.targetHandle,
      );
      if (error) {
        notify(error);
        return;
      }
      doc.change(d => {
        const source = d.document.nodes.find(n => n.id === connection.source)!;
        const target = d.document.nodes.find(n => n.id === connection.target)!;
        const edge = { id: crypto.randomUUID(), source: source.id, target: target.id,
          ...(connection.sourceHandle && {sourcePort: connection.sourceHandle}),
          ...(connection.targetHandle && {targetPort: connection.targetHandle}) };
        const {kind, value} = linkedValue(source, edge, runsRef.current);
        const tool = target.workbench;
        let updated = target;
        if (tool && value && (kind === "image" || kind === "video" || kind === "audio")) {
          if (tool.kind === "layers" || tool.kind === "timeline") {
            const items = tool.items ?? [];
            if (items.length >= 64) {
              notify("最多可添加 64 项素材");
              return d;
            }
            if (!items.some(item => item.media === value)) {
              const asset = studioRef.current.assets.find(a => a.id === value);
              const run = resolveNode(source, runsRef.current).run;
              const clip = assetClip({id:value, kind, title:source.title, seconds:asset?.seconds ?? run?.seconds});
              if (tool.fusion && items.length) clip.scale = 0.8;
              const result = run?.result === value ? run : undefined;
              const w = asset?.w || result?.actual?.width || result?.width;
              const h = asset?.h || result?.actual?.height || result?.height;
              const size = tool.fusion && !items.length && !tool.fusion.marks?.length && w && h
                ? fusionDimensions(w, h) : undefined;
              updated = {
                ...target,
                ...(tool.fusion && {media_id:size ? value : null, use_media:!!size, active_job:null}),
                ...(size && mediaNodeSize(size.width, size.height, Math.max(target.width, target.height))),
                workbench: {
                  ...tool,
                  ...(size && {fusion:{...tool.fusion, ...size}, ratio:fusionRatio(size.width, size.height)}),
                  items:[...items, clip],
                },
              };
            }
          } else if (kind === "image" && tool.kind === "director" && tool.scene) {
            updated = {...target, workbench:{...tool, scene:{...tool.scene, panorama:value}}};
          } else if (kind === "image" && tool.kind === "subject") {
            updated = {...target, media_id:value, use_media:true, active_job:null};
          }
        }
        return {...d, document:{...d.document, nodes: updated === target ? d.document.nodes : d.document.nodes.map(n => n.id === target.id ? updated : n), edges:[...d.document.edges, edge]}};
      });
      setSelected([connection.target]);
      setSelectedEdges([]);
    },
    [doc.change, notify],
  );
  const revealText = (n: CanvasNode, force = false) => {
    if (windowSize.w <= 760) return;
    const vp = flow.getViewport();
    const top = n.y * vp.zoom + vp.y;
    if (!force && top >= 150 && top + n.height * vp.zoom + 20 + textPanelHeight <= windowSize.h - 80) return;
    const width = windowSize.w - managerInset;
    const zoom = Math.max(0.15, Math.min(vp.zoom, 1, (width - 112) / n.width, Math.max(32, windowSize.h - 250 - textPanelHeight) / n.height));
    const center = force ? managerInset + width * 0.55 : (n.x + n.width / 2) * vp.zoom + vp.x;
    const centerX = Math.max(managerInset + 76 + n.width * zoom / 2, Math.min(center, windowSize.w - 24 - n.width * zoom / 2));
    const nextTop = Math.max(150, Math.min(top, windowSize.h - 100 - textPanelHeight - n.height * zoom));
    void flow.setViewport({ zoom, x: centerX - (n.x + n.width / 2) * zoom, y: nextTop - n.y * zoom }, cameraMotion());
  };
  useEffect(()=>{
    if(single?.type!=='text'||editing||!textPanelRef.current)return;
    const element=textPanelRef.current;
    const measure=()=>setTextPanelHeight(Math.ceil(element.getBoundingClientRect().height));
    measure();const observer=new ResizeObserver(measure);observer.observe(element);return()=>observer.disconnect();
  },[single?.id,editing]);
  useEffect(()=>{if(single?.type==='text'&&!editing)revealText(single)},[single?.id,editing,textPanelHeight,windowSize.w,windowSize.h]);
  useEffect(()=>{
    const element=mediaPanelRef.current;if(!element)return;
    const measure=()=>setMediaPanelHeight(Math.ceil(element.getBoundingClientRect().height));
    measure();const observer=new ResizeObserver(measure);observer.observe(element);return()=>observer.disconnect();
  },[single?.id,editing,single?.type]);
  const reveal = (n: CanvasNode) => {
    const { width, height } = displayedNodeSize(n);
    const vp = flow.getViewport();
    const zoom = Math.max(
      0.25,
      Math.min(
        vp.zoom,
        1,
        (windowSize.w - managerInset - 112) / width,
        (windowSize.h - 350) / height,
      ),
    );
    void flow.setViewport(
      {
        zoom,
        x: managerInset + (windowSize.w - managerInset) * 0.55 - (n.x + width / 2) * zoom,
        y: Math.max(200, windowSize.h * 0.32) - (n.y + height / 2) * zoom,
      },
      cameraMotion(),
    );
  };
  const selectOne = (id: string) => {
    setSelected([id]);
    setSelectedEdges([]);
    setEditing(null);
    setMenu(null);
    setContext(null);
  };
  const focusNodes = (ids: string[]) => {
    if (!ids.length) return;
    const targets = resolveFocusTargets(doc.ref.current.document.nodes, ids);
    if (!targets.length) return;
    const node =
      targets.length === 1
        ? doc.ref.current.document.nodes.find((n) => n.id === targets[0])
        : null;
    if (node?.type === "text" && windowSize.w > 760) {
      revealText(node, true);
      return;
    }
    void flow.fitView({
      nodes: targets.map((id) => ({ id })),
      padding: managerInset ? { left: `${managerInset + 64}px`, right: "48px", top: "100px", bottom: "140px" } : 0.5,
      maxZoom: 1,
      ...cameraMotion(),
    });
  };
  function makeCanvasNode(type: Kind, recipe?: ImageRecipe) {
    const node = newNode(
      type,
      0,
      0,
      doc.ref.current.document.nodes.filter((n) => n.type === type).length + 1,
    );
    if (["image", "video", "audio"].includes(type)) {
      node.height = 320;
      node.width = type === "video" ? Math.round(320 * 16 / 9) : 320;
    }
    if (type === 'image' || type === 'video') {
      node.params.model=Object.keys(type==='image'?studio.images.models||{}:studio.video_models||{}).find(availableModel) || '';
      if (recipe && type === "image") {
        node.title = recipe.title;
        node.prompt = recipe.prompt;
        node.params.model = imageReferenceModel ?? node.params.model;
        if (recipe.title === "720° 全景图" && studio.ratios.includes("2:1")) node.params.ratio="2:1";
      }
      const selectedForm = studio.model_forms[node.params.model];
      node.params.seconds = Number(selectedForm?.fields.seconds?.default ?? node.params.seconds);
      if (published(node.params.model) && selectedForm) {
        const { seconds: _duration, ...defaults } = normalizeForm(selectedForm, {});
        node.extra_params = defaults;
      }
    }
    if (type === "audio") node.params.model = canvasAudioModels(studio)[0]?.[0] ?? "";
    return node;
  }
  const add = (
    type: Kind,
    source?: string,
    point?: { x: number; y: number },
    definition?: CanvasNodeEntry,
    tool?: WorkbenchKind,
    destination?:string,
    sources: string[] = source ? [source] : [],
    recipe?: ImageRecipe,
  ) => {
    if (doc.ref.current.document.nodes.length >= canvasNodeLimit) {
      notify(`每张画布最多 ${canvasNodeLimit} 个节点`);
      return;
    }
    const parent = source
      ? doc.ref.current.document.nodes.find((n) => n.id === source)
      : null;
    const center =
      point ||
      flow.screenToFlowPosition({
        x: windowSize.w * 0.48,
        y: windowSize.h * 0.38,
      });
    const node = makeCanvasNode(type, recipe);
    if (tool) { node.width = 320; node.height = 320; }
    const target = destination ? doc.ref.current.document.nodes.find(n => n.id === destination) : null;
    if (point) {
      node.x = point.x - node.width / 2;
      node.y = point.y - node.height / 2;
    } else {
      const anchor = sources.length > 1 ? boundsOf(doc.ref.current.document.nodes.filter(n => sources.includes(n.id))) : parent;
      const x = target ? target.x - node.width - 120 : anchor ? anchor.x + anchor.width + 180 : center.x - node.width / 2;
      const y = (target ?? anchor)?.y ?? center.y - node.height / 2;
      Object.assign(node, freePosition(doc.ref.current.document.nodes, x, y, node.width, node.height, target ? -1 : 1));
    }
    if (type === "video" && (sources.length > 1 || parent?.type === "video" || parent?.type === "audio")) node.generation_mode="omni_ref";
    if (definition) {
      node.title = definition.title;
      node.extension = {
        definition,
        values: Object.fromEntries(
          definition.fields.map((f) => [f.id, f.default]),
        ),
      };
    }
    if (tool) {
      node.title=workbenchNames[tool]+" "+(doc.ref.current.document.nodes.filter(n=>n.workbench?.kind===tool).length+1);
      if (tool === "layers") node.workbench = {kind:tool, items:[], ratio:"1:1", fusion:{width:1024,height:1024}};
      else if (tool === "timeline") node.workbench = {kind:tool, items:[], ratio:"16:9"};
      else node.workbench = tool === "director" ? {kind:tool,scene:emptyStage()} : {kind:tool};
    }
    const trial = {...doc.ref.current.document, nodes:[...doc.ref.current.document.nodes,node], edges:[...doc.ref.current.document.edges]};
    const connections = destination ? [{source: node.id, target: destination}] : sources.map(id => ({source:id, target:node.id}));
    if (trial.edges.length + connections.length > canvasEdgeLimit) {
      notify(`每张画布最多 ${canvasEdgeLimit} 条参考连线`);
      return;
    }
    for (const edge of connections) {
      const problem = connectionError(trial,edge.source,edge.target);
      if (problem) {notify(problem); return;}
      trial.edges.push({...edge, id: crypto.randomUUID()});
    }
    doc.change(d => ({...d, document: trial}));
    selectOne(node.id);
    setDownstream(null);
    setContext(null);
    if (!point) requestAnimationFrame(() => reveal(node));
    return node;
  };
  const dragTool=(event:React.DragEvent,kind:string)=>{event.dataTransfer.effectAllowed="copy";event.dataTransfer.setData("application/x-fumiao-tool",kind)};
  const addTool=(kind:WorkbenchKind,point?:{x:number;y:number},selection?:CanvasNode[])=>{
    if (kind === "layers" && selection?.length === 1 && selection[0].type === "image") {
      const source = selection[0], { media } = resolveNode(source, runsRef.current);
      if (media) {
        setMenu(null);
        void openFusion(source, media).catch(e => notify((e as Error).message));
        return;
      }
    }
    const clips = (selection ?? []).flatMap(n => {
      if (n.type !== "image" && !(kind === "timeline" && (n.type === "audio" || n.type === "video"))) return [];
      const {media, run} = resolveNode(n, runsRef.current);
      if (!media) return [];
      const seconds = run?.actual?.duration ?? studio.assets.find(a => a.id === media)?.seconds ?? run?.seconds;
      return [{ source: n.id, clip: assetClip({ id: media, kind: n.type, title: n.title, seconds }) }];
    });
    if (clips.length > 64) return notify("最多可添加 64 项素材");
    if (doc.ref.current.document.edges.length + clips.length > canvasEdgeLimit)
      return notify(`每张画布最多 ${canvasEdgeLimit} 条参考连线`);
    const node = add(outputKinds[kind], undefined, point, undefined, kind);
    if (node && clips.length) {
      doc.change(d => ({
        ...d,
        document: {
          ...d.document,
          nodes: d.document.nodes.map(n => n.id === node.id ? { ...n, workbench: { ...n.workbench!, items: clips.map(item => item.clip) } } : n),
          edges: [...d.document.edges, ...clips.map(({source}) => ({ id: crypto.randomUUID(), source, target: node.id }))],
        },
      }), false);
    }
    if(node && kind!=="director")setWorkbenchId(node.id);
    setMenu(null);
  };
  const removeSelected = () => removeNodes(selected, selectedEdges);
  function removeNodes(nodeIds: string[], edgeIds: string[]) {
    const ids = new Set(nodeIds);
    doc.change((d) => ({
      ...d,
      document: {
        ...d.document,
        nodes: d.document.nodes.filter((n) => !ids.has(n.id)).map(n=>n.parent_id && ids.has(n.parent_id)?{...n,parent_id:null}:n),
        shots: d.document.shots?.filter((id) => !ids.has(id)),
        edges: d.document.edges.filter(
          (e) =>
            !ids.has(e.source) &&
            !ids.has(e.target) &&
            !edgeIds.includes(e.id),
        ),
      },
    }));
    setSelected([]);
    setSelectedEdges([]);
    setMenu(null);
    setContext(null);
    // Say what happened and how to take it back.
    if (nodeIds.length)
      notify(`已删除 ${nodeIds.length} 个节点，按 ${keyHint("⌘Z", "Ctrl+Z")} 撤销`);
  };
  const openSharedReference = (id: string) => {
    setReferenceError("");
    setReferenceTargets(doc.ref.current.document.edges.filter((edge) =>
      edge.source === id && shotIds.includes(edge.target)
    ).map((edge) => edge.target));
    setSharedReference(id);
  };
  const [h3Busy,setH3Busy]=useState(false);
  const [referenceError, setReferenceError] = useState("");
  const applySharedReference = () => {
    if (!sharedReference) return;
    const document = doc.ref.current.document;
    const targets = new Set(referenceTargets);
    const inList = new Set(document.shots);
    const edges = document.edges.filter((edge) => edge.source !== sharedReference ||
      !inList.has(edge.target) || targets.has(edge.target));
    for (const target of targets) {
      if (edges.some((edge) => edge.source === sharedReference && edge.target === target)) continue;
      const error = connectionError({ ...document, edges }, sharedReference, target);
      if (error) {
        setReferenceError(error);
        return;
      }
      edges.push({ id: crypto.randomUUID(), source: sharedReference, target });
    }
    doc.change((d) => ({ ...d, document: { ...d.document, edges } }));
    setSharedReference(null);
    notify("已更新镜头的参考图");
  };
  const extractFrame = async ({ node: source, media, run }: Preview, next: boolean) => {
    if (!previewPlayer.current || extracting) return;
    const desiredRatio = run?.ratio || source.params.ratio;
    const continuation = next ? resolveNodeTailContinuation(source, run) : null;
    const nextVideoModel = continuation?.model || "";
    if (next && !continuation) {
      setFrameError("当前空间没有支持参考图首帧的视频模型");
      return;
    }
    const checkCapacity = () => {
      const d = doc.ref.current.document;
      if (d.nodes.length + (next ? 2 : 1) > canvasNodeLimit || (next && d.edges.length >= canvasEdgeLimit))
        throw new Error("画布节点或连线已达上限，请先整理画布");
      if (next && (d.shots?.length ?? 0) + (d.shots?.includes(source.id) ? 1 : 2) > canvasShotLimit)
        throw new Error(`每张画布最多 ${canvasShotLimit} 个镜头`);
      if (!d.nodes.some((node) => node.id === source.id))
        throw new Error("来源节点已移除");
      return d;
    };
    const video = previewPlayer.current;
    const time = video.currentTime.toFixed(2);
    setExtractingTarget(next ? "next" : "frame");
    setFrameError("");
    try {
      checkCapacity();
      const file = await captureFrame(video);
      const asset = await upload(file, () => {}, {media, seconds:Number(time)});
      setStudio((s) => ({ ...s, assets: [{ ...asset, owner: s.me.id }, ...s.assets] }));
      const d = checkCapacity();
      const imageWidth = 320;
      const imageHeight = Math.max(160, Math.min(480, imageWidth * asset.h / asset.w));
      const origin = run ? "#" + run.id : media.slice(0, 8);
      const image = {
        ...newNode("image", source.x + source.width + 180, source.y, 1),
        ...freePosition(d.nodes, source.x + source.width + 180, source.y, imageWidth, imageHeight),
        title: `${truncateCanvasLabel(source.title, 45)} · ${origin} · ${time} 秒取帧`,
        media_id: asset.id, use_media: true, height: imageHeight,
      };
      image.params.model = defaultImageModel;
      const placed = [...d.nodes, image];
      const edges = [...d.edges];
      const ordered = [...(d.shots ?? [])];
      let target: CanvasNode = image;
      if (next) {
        const point = freePosition(placed, image.x + image.width + 180, image.y, 320, 240);
        target = newNode("video", point.x, point.y, 1);
        target.title = "下一镜头";
        const spec = studio.model_catalog?.[nextVideoModel];
        if (spec?.provider === "flow") {
          target.params = {
            ...target.params,
            model: nextVideoModel,
            ratio: spec.ratio || (studio.ratios.includes(desiredRatio) ? desiredRatio : "16:9"),
            seconds: (spec.seconds || target.params.seconds) as Params["seconds"],
            resolution: canvasResolution(spec.resolution),
            flow_source_job: null,
          };
        } else {
          target.params.model = nextVideoModel;
          target.params.ratio = studio.ratios.includes(desiredRatio) ? desiredRatio : "16:9";
        }
        placed.push(target);
        edges.push({ id: crypto.randomUUID(), source: image.id, target: target.id });
        if (!ordered.includes(source.id)) ordered.push(source.id);
        ordered.splice(ordered.indexOf(source.id) + 1, 0, target.id);
      }
      doc.change((v) => ({
        ...v, document: { ...v.document, nodes: placed, edges, shots: next ? ordered : d.shots },
      }));
      setPreview(null);
      selectOne(target.id);
      requestAnimationFrame(() => reveal(target));
      notify(
        next
          ? continuation?.switched
            ? `已将当前画面设为新镜头首帧（已选用 ${continuation.label}）`
            : "已将当前画面设为新镜头首帧"
          : "已提取当前帧到画布与素材库",
      );
    } catch (error) {
      setFrameError((error as Error).message);
    } finally {
      setExtractingTarget(null);
    }
  };
  const copy = (data?: DataTransfer | null) => {
    const snapshot = createClipboardSnapshot(
      doc.ref.current.document,
      selected,
    );
    if (!snapshot) return;
    for (const node of snapshot.nodes) {
      node.media_id = resolveNode(node, runsRef.current).media;
      node.use_media = true;
    }
    const plainText = snapshot.nodes.map(n => n.text || n.title).join("\n").replaceAll("\r\n", "\n");
    clipboard.current = { ...snapshot, plainText };
    if (data) data.setData("text/plain", plainText);
    else void navigator.clipboard?.writeText(plainText).catch(() => {});
    notify(`已复制 ${snapshot.nodes.length} 个节点`);
  };
  const paste = (duplicate = false, point?: { x: number; y: number }, ids = selected) => {
    const source = duplicate
      ? createClipboardSnapshot(doc.ref.current.document, ids)
      : clipboard.current;
    if (!source?.nodes.length) {
      setContext(null);
      return;
    }
    if (doc.ref.current.document.edges.length + source.edges.length > canvasEdgeLimit) {
      notify(`每张画布最多 ${canvasEdgeLimit} 条参考连线`);
      setContext(null);
      return;
    }
    if (doc.ref.current.document.nodes.length + source.nodes.length > canvasNodeLimit) {
      notify(`每张画布最多 ${canvasNodeLimit} 个节点`);
      setContext(null);
      return;
    }
    const { dx, dy, nextPasteCount, nextAnchor } = resolvePasteOffset(
      source.nodes,
      {
        duplicate,
        point,
        pasteCount: source.pasteCount,
        anchor: source.anchor,
      },
    );
    if (!duplicate && clipboard.current) {
      clipboard.current.pasteCount = nextPasteCount;
      clipboard.current.anchor = nextAnchor;
    }
    const copied = cloneSelection(source, runs, {x: dx, y: dy});
    const existing = new Set(doc.ref.current.document.nodes.map(n => n.id));
    const copiedIds = new Set(copied.nodes.map(n => n.id));
    const pasted = copied.nodes.map(n => n.parent_id && !existing.has(n.parent_id) && !copiedIds.has(n.parent_id) ? {...n, parent_id: null} : n);
    doc.change(d => ({...d, document: {...d.document,
      nodes: [...d.document.nodes, ...pasted], edges: [...d.document.edges, ...copied.edges]}}));
    setSelectedEdges([]);
    setSelected(pasted.filter(n => !n.parent_id || !copiedIds.has(n.parent_id)).map(n => n.id));
    setContext(null);
  };
  const [arranging, setArranging] = useState(0);
  useEffect(() => {
    if (!arranging) return;
    const timer = setTimeout(() => setArranging(0), 260);
    return () => clearTimeout(timer);
  }, [arranging]);
  function arrange(layout: Layout) {
    setArranging(n => n+1);
    doc.change(d => ({...d, document: {...d.document, nodes: layoutSelection(d.document.nodes, selected, layout)}}));
    setMenu(null);
  }
  const [imageEdit, setImageEdit, activeImageEdit] = useMediaEditSession<{node: CanvasNode; media: string; tool: RasterTool}>();
  function openImageEdit(tool: RasterTool) {
    if (single && current?.media) setImageEdit({node:single, media:current.media, tool});
    setMenu(null);
    setContext(null);
  }
  const [guided,setGuided,guidedSession]=useMediaEditSession<{source:CanvasNode;media:string;tool:CanvasMediaTool;viewport:{x:number;y:number;zoom:number}}>();
  const colorSessions=useRef(new Map<string,ColorGradeSession>());
  const [gradePicker,setGradePicker]=useState<{accept:(media:string)=>void;viewport:{x:number;y:number;zoom:number}}|null>(null);
  function beginGradePick(accept:(media:string)=>void) {
    setGradePicker({accept,viewport:flow.getViewport()});
    const images=doc.ref.current.document.nodes.filter(n=>n.type==="image"&&resolveNode(n,runsRef.current).media);
    focusNodes(images.map(n=>n.id));
  }
  function endGradePick(id?:string) {
    if (!gradePicker) return;
    if (id) {
      const node=doc.ref.current.document.nodes.find(n=>n.id===id);
      const media=node?.type==="image"&&resolveNode(node,runsRef.current).media;
      if (!media) {notify("请选择含有图片的节点");return}
      gradePicker.accept(media);
    }
    void flow.setViewport(gradePicker.viewport,cameraMotion());
    setGradePicker(null);
  }
  function guideIsOpen() {
    const session = guidedSession.current;
    return !!session && session.value === guided && !session.controller.signal.aborted;
  }
  function dismissGuided() {
    if (guided && guided.tool !== "多角度" && guided.tool !== "全景")
      void flow.setViewport(guided.viewport, cameraMotion());
    setGuided(null);
  }
  const editorAnchor = guided?.source ?? fusionNode;
  const editorTitle = guided?.tool === "多角度" ? "多角度编辑" : guided?.tool ?? (fusionNode && "多图融合");
  const editorPreview = guided ? sourcePreviews[guided.tool] : fusionNode ? ".wb-fusion-inline > .wb-fusion-preview" : undefined;
  const { x: anchorX, y: anchorY, width: anchorW, height: anchorH } = editorAnchor ?? {};
  useEffect(() => {
    if (!editorTitle || gradePicker || anchorX === undefined || anchorY === undefined || !anchorW || !anchorH) return;
    const orbit=editorTitle==="多角度编辑";
    const selector=editorPreview;
    if (!orbit && !selector) return;
    if (orbit && windowSize.w<=760) return;
    const root=workspaceRef.current;
    const dialog=root?.querySelector<HTMLDialogElement>('dialog[aria-label="'+editorTitle+'"]');
    if (!root || !dialog) return;
    let preview:Element|null=null;
    const align=()=>{
      if(!dialog.open)return;
      const screen=root.getBoundingClientRect();
      const box=(orbit?dialog:preview)?.getBoundingClientRect();
      if(!box || box.width<1 || box.height<(orbit?200:1))return;
      const zoom=orbit?Math.max(.15,Math.min(1,120/anchorH,(screen.width-managerInset-96)/anchorW)):
        Math.max(.15,Math.min(4,box.width/anchorW,box.height/anchorH));
      const centerY=orbit?box.top-16-anchorH*zoom/2:box.top+box.height/2;
      void flow.setViewport({zoom,
        x:box.left-screen.left+box.width/2-(anchorX+anchorW/2)*zoom,
        y:centerY-screen.top-(anchorY+anchorH/2)*zoom,
      },cameraMotion());
    };
    const observer=new ResizeObserver(align);
    observer.observe(dialog);
    const findPreview=()=>{
      const next=selector && dialog.querySelector(selector);
      if(next && next!==preview){if(preview)observer.unobserve(preview);preview=next;observer.observe(next)}
    };
    const children=new MutationObserver(findPreview);
    if(!orbit){findPreview();children.observe(dialog,{childList:true,subtree:true})}
    return ()=>{observer.disconnect();children.disconnect()};
  }, [editorTitle, editorAnchor?.id, editorPreview, anchorX, anchorY, anchorW, anchorH, gradePicker, flow, managerInset, windowSize.w, windowSize.h]);
  const [poseInput,setPoseInput]=useState<{source:CanvasNode;media:string}|null>(null);
  const [suggestion,setSuggestion]=useState<{id:string;text:string}>();
  const visualReading=useRef<AbortController|null>(null);
  useEffect(()=>()=>visualReading.current?.abort(),[project.id,single?.id]);
  const mediaActionBusy=useRef(false);
  const [cutout, setCutout, activeCutout] = useMediaEditSession<{source:CanvasNode;media:string;layers:boolean;matte?:string}>();
  function openCutout(layers:boolean) {
    if(single && current?.media)setCutout({source:single,media:current.media,layers});
    setMenu(null);
  }
  const [frameStudy, setFrameStudy, activeFrameStudy] = useMediaEditSession<{source:CanvasNode;media:string}>();
  const [clipEdit, showClipEdit, activeClipEdit] = useMediaEditSession<ClipEdit>();
  const [audioEdit, setAudioEdit] = useState<AudioEdit | null>(null);
  const activeAudioEdit = useRef<AudioEdit | null>(null);
  activeAudioEdit.current = graphVisible && single?.id === audioEdit?.source.id && current?.media === audioEdit?.media ? audioEdit : null;
  useEffect(() => { if (!activeAudioEdit.current) setAudioEdit(null); }, [single?.id, current?.media, graphVisible]);
  useEffect(() => {
    if (audioEdit?.tool !== "变速" || activeAudioEdit.current !== audioEdit) return;
    const source = audioEdit.source;
    const scale = Math.max(.15, Math.min(4, 397 / source.height, (windowSize.w - managerInset - 32) / source.width,
      Math.max(60, windowSize.h - 386) / source.height));
    const half = source.width * scale / 2;
    const center = Math.max(managerInset + 16 + half, Math.min(windowSize.w / 2, windowSize.w - 16 - half));
    const top = Math.max(58, (windowSize.h - source.height * scale - 272) / 2);
    void flow.setViewport({ zoom: scale, x: center - (source.x + source.width / 2) * scale, y: top - source.y * scale }, cameraMotion());
  }, [audioEdit, flow, managerInset, windowSize.w, windowSize.h]);
  function closeAudioEdit() {
    const session = activeAudioEdit.current;
    if (session?.tool === "变速") void flow.setViewport(session.viewport, cameraMotion());
    activeAudioEdit.current = null;
    setAudioEdit(null);
    setAudioPreviewRate(1);
  }
  const audioRequest = useRef<AbortController | null>(null);
  const [pendingAudio, setPendingAudio] = useState<{ sourceId: string; node: CanvasNode; action: SoundAction } | null>(null);
  useEffect(() => () => audioRequest.current?.abort(), [project.id]);
  function checkedAudioSource(sourceId: string, media: string) {
    const graph = ensureDerivedRoom(sourceId, 1, 1);
    const source = graph.nodes.find(n => n.id === sourceId)!;
    if (resolveNode(source, runsRef.current).media !== media) throw new Error("来源素材已更换，请重新选择");
    return source;
  }
  async function saveAudioDerivative(sourceId: string, media: string, label: string, file: File, isActive: () => boolean, rate?: number) {
    if (!isActive()) return;
    checkedAudioSource(sourceId, media);
    const asset = await importWorkbenchFile(file, "edited-audio");
    if (!aliveRef.current || !isActive()) return;
    const source = checkedAudioSource(sourceId, media);
    let title = truncateCanvasLabel(source.title, 68) + (rate === undefined ? " · " + label : "_" + rate + "x");
    if (label === "分离音频") {
      const prefix = truncateCanvasLabel(source.title, 68) + "_Audio";
      const names = new Set(doc.ref.current.document.nodes.map(node => node.title));
      let number = 1;
      while (names.has(prefix + number)) number++;
      title = prefix + number;
    }
    placeDerived(source, asset, audioCardSize, title, false);
    await doc.flush().catch((error: Error) => notify("音频已保留在画布草稿中。" + error.message));
  }
  async function separateSound(source: CanvasNode, media: string, action: SoundAction) {
    if (audioRequest.current) return;
    const live = checkedAudioSource(source.id, media);
    const controller = new AbortController();
    audioRequest.current = controller;
    setPendingAudio({ sourceId: source.id, action, node: mediaBeside(live, doc.ref.current.document.nodes, audioCardSize, action, "audio") });
    try {
      const blob = await renderClip(
        media,
        action === "分离音频"
          ? { output: "audio", preserveAudio: true }
          : { output: "audio", audioStem: action === "提取人声" ? "voice" : "background" },
        controller.signal,
        action + "失败，请重试",
      );
      const file = new File([blob], truncateCanvasLabel(source.title, 68) + " · " + action + ".wav", { type: "audio/wav" });
      await saveAudioDerivative(source.id, media, action, file, () => !controller.signal.aborted);
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      if (audioRequest.current === controller) {
        audioRequest.current = null;
        if (aliveRef.current) setPendingAudio(null);
      }
    }
  }
  async function publishAudioEdit(file: File, rate?: number) {
    if (!audioEdit || activeAudioEdit.current !== audioEdit) return;
    await saveAudioDerivative(audioEdit.source.id, audioEdit.media, audioEdit.tool, file, () => activeAudioEdit.current === audioEdit, rate);
    if (activeAudioEdit.current === audioEdit) closeAudioEdit();
  }
  function checkEditSource(id: string, media: string, nodes = 1, edges = 1) {
    const graph = ensureDerivedRoom(id, nodes, edges);
    const source = graph.nodes.find(node => node.id === id)!;
    if (resolveNode(source, runsRef.current).media !== media)
      throw new Error("来源素材已更换，请重新打开编辑器");
    return source;
  }
  async function publishDerived(
    sourceId: string, media: string, file: File, size: {width:number; height:number}, signal: AbortSignal, label = "编辑",
  ) {
    signal.throwIfAborted();
    checkEditSource(sourceId, media);
    const asset = await importWorkbenchFile(file, largeCanvasPng(file), signal);
    signal.throwIfAborted();
    const source = checkEditSource(sourceId, media);
    placeDerived(source, asset, size, truncateCanvasLabel(source.title, 73) + " · " + label);
  }
  async function publishMediaEdit(file: File, size: { width: number; height: number }) {
    if (!guided || !guideIsOpen()) return;
    const signal = guidedSession.current?.controller.signal;
    const { source, media, tool } = guided;
    function checkSource() {
      const graph = ensureDerivedRoom(source.id, 1, 1);
      const latest = graph.nodes.find(node => node.id === source.id)!;
      if (resolveNode(latest, runsRef.current).media !== media)
        throw new Error("来源素材已更换，请重新打开" + tool);
      return latest;
    }
    checkSource();
    const asset = await importWorkbenchFile(file, file.type === "image/png" ? "canvas-png" : file.type === "video/mp4" ? "edited-video" : undefined, signal);
    if (!aliveRef.current || !guideIsOpen()) return;
    placeDerived(checkSource(), asset, size, truncateCanvasLabel(source.title, 68) + " · " + (tool === "视频修剪" ? "修剪" : tool));
    setGuided(null);
    await doc.flush().catch((error: Error) => notify("编辑结果已保留在画布草稿中。" + error.message));
  }
  const frameUploads = useRef(new WeakMap<File, WorkAsset>());
  async function publishCapturedFrames(frames: ReadonlyArray<{ file: File; time: number }>, size: { width: number; height: number }) {
    if (guided?.tool !== "截取帧" || !guideIsOpen() || !frames.length) return;
    const signal = guidedSession.current?.controller.signal;
    const { source, media } = guided;
    const isOpen = () => aliveRef.current && guideIsOpen();
    const checkedSource = () => {
      const graph = ensureDerivedRoom(source.id, frames.length, frames.length);
      const latest = graph.nodes.find(node => node.id === source.id)!;
      if (resolveNode(latest, runsRef.current).media !== media) throw new Error("来源视频已更换，请重新截取");
      return latest;
    };
    checkedSource();
    const assets = [];
    for (const { file, time } of frames) {
      const asset = frameUploads.current.get(file) ?? await importWorkbenchFile(file, "canvas-png", signal);
      frameUploads.current.set(file, asset);
      if (!isOpen()) return;
      assets.push({asset, time});
    }
    const latest = checkedSource();
    for (const {asset, time} of assets) {
      placeDerived(latest, asset, size, truncateCanvasLabel(latest.title, 58) + " · 截帧 " + time.toFixed(2) + "s", false);
    }
    dismissGuided();
    await doc.flush().catch((error: Error) => notify("截帧结果已保留在画布草稿中。" + error.message));
  }
  function placeDerived(source: CanvasNode, asset: Pick<WorkAsset,"id"|"kind">, size: {width:number; height:number}, title:string, focus = true) {
    const graph = doc.ref.current.document;
    if (graph.nodes.length >= canvasNodeLimit) throw new Error("画布已满，编辑结果已保存到资产库");
    const node = Object.assign(mediaBeside(source, graph.nodes, size, title, asset.kind), { media_id: asset.id, use_media: true });
    if(node.type==="video" && source.type==="video") node.generation_mode="omni_ref";
    const liveSource=graph.nodes.find(n=>n.id===source.id);
    let sourcePort: string | undefined;
    if (liveSource?.type === "video" && node.type === "image") sourcePort = capturedFramePort;
    if ((liveSource?.type === "audio" || liveSource?.type === "video") && node.type === "audio") sourcePort = derivedAudioPort;
    const edge = liveSource && acceptsCanvasEdge(liveSource,node,sourcePort) ? [{id:crypto.randomUUID(),source:source.id,target:node.id,...(sourcePort && {sourcePort})}] : [];
    doc.change(d => ({...d, document:{...d.document, nodes:[...d.document.nodes,node], edges:[...d.document.edges,...edge]}}));
    if (focus) {
      selectOne(node.id);
      requestAnimationFrame(() => reveal(node));
    }
  }
  async function publishCutout(subject:File,background:File|undefined,size:{width:number;height:number}) {
    const session = activeCutout.current;
    if (!cutout || session?.value !== cutout) return;
    const { signal } = session.controller;
    const checkSource = () => checkEditSource(cutout.source.id, cutout.media, background ? 3 : 1, background ? 4 : 1);
    checkSource();
    const fg = await importWorkbenchFile(subject, largeCanvasPng(subject), signal);
    signal.throwIfAborted();
    checkSource();
    const bg = background ? await importWorkbenchFile(background, largeCanvasPng(background), signal) : null;
    signal.throwIfAborted();
    const source = checkSource();
    if(!bg){
      placeDerived(source,fg,size,truncateCanvasLabel(source.title,70)+" · 主体");
    } else {
      const graph=doc.ref.current.document;
      const scale = Math.min(320 / size.width, 260 / size.height);
      const { width: w, height: h } = mediaNodeSize(size.width * scale, size.height * scale, 320);
      const origin=freePosition(graph.nodes,source.x+source.width+100,source.y,w*2+120,h*2+50);
      const images=[bg,fg].map((a,i)=>({...newNode("image",origin.x,origin.y+i*(h+50),1),
        title:truncateCanvasLabel(source.title,70)+(i===0?" · 背景":" · 主体"),media_id:a.id,use_media:true,width:w,height:h}));
      const tool=newNode("image",origin.x+w+120,origin.y,1);
      tool.title=truncateCanvasLabel(source.title,70)+" · 图层";
      tool.workbench = {
        kind: "layers",
        ratio: fusionRatio(size.width, size.height),
        layerSize: { ...size, useOriginal: true },
        items: [assetClip({ ...bg, title: "背景" }), assetClip({ ...fg, title: "主体" })],
      };
      const edges=images.flatMap(n=>[
        {id:crypto.randomUUID(),source:source.id,target:n.id},
        {id:crypto.randomUUID(),source:n.id,target:tool.id},
      ]);
      doc.change(d=>({...d,document:{...d.document,nodes:[...d.document.nodes,...images,tool],edges:[...d.document.edges,...edges]}}));
      selectOne(tool.id);setWorkbenchId(tool.id);
    }
    setCutout(null);
  }
  async function createReshoot(edit: ClipEdit, file: File, request: { prompt: string; start: number; end: number; signal: AbortSignal }) {
    const session = activeClipEdit.current;
    if (session?.value !== edit) return;
    const signal = AbortSignal.any([session.controller.signal, request.signal]);
    signal.throwIfAborted();
    if (!videoReferenceModel) throw new Error("当前工作区没有支持视频参考的模型");
    function checkSource(sourceRuns = runsRef.current) {
      const graph = ensureDerivedRoom(edit.nodeId, 2, 2);
      const source = graph.nodes.find(node => node.id === edit.nodeId)!;
      if (resolveNode(source, sourceRuns).media !== edit.media)
        throw new Error("来源视频已更换，请重新打开" + edit.tool);
      return { graph, source };
    }
    const initial = checkSource();
    const asset = await importWorkbenchFile(file, "edited-video", signal);
    signal.throwIfAborted();
    if (!aliveRef.current) return;
    // Generated nodes may follow a newer job without changing the canvas revision.
    const sourceRuns = initial.source.use_media ? undefined : (await api<{ runs: Job[] }>(`/api/canvases/${project.id}/runs`)).runs;
    signal.throwIfAborted();
    if (!aliveRef.current) return;
    const { graph, source } = checkSource(sourceRuns);
    const reference = newNode("video", 0, 0, 1);
    const placement = freePosition(graph.nodes, source.x + source.width + 90, source.y, 760, 240);
    Object.assign(reference, placement, {
      title: `${truncateCanvasLabel(source.title, 50)} · ${request.start.toFixed(2)}–${request.end.toFixed(2)} 秒`,
      media_id: asset.id,
      use_media: true,
      generation_mode: "omni_ref",
    });
    const target = newNode("video", reference.x + reference.width + 100, reference.y, 1);
    target.title = truncateCanvasLabel(source.title, 60) + " · " + (edit.tool === "片段重拍" ? "重拍" : edit.tool);
    target.prompt = request.prompt;
    target.generation_mode = "omni_ref";
    target.params.model = videoReferenceModel;
    const form = studio.model_forms[videoReferenceModel];
    target.params.seconds = Number(form?.fields.seconds?.default ?? target.params.seconds);
    if (form?.referenceModes) {
      target.params.h3 = { mode: "reference", video_audio: [] };
      const minimum = Math.ceil((asset.seconds ?? request.end - request.start) - 0.05);
      const choices = (form.fields.seconds?.enum ?? []).map(Number).sort((a, b) => a - b);
      target.params.seconds = choices.find(seconds => seconds >= Math.max(minimum, target.params.seconds)) ?? target.params.seconds;
    }
    if (published(videoReferenceModel) && form) {
      const { seconds: _, ...defaults } = normalizeForm(form, {});
      target.extra_params = defaults;
    }
    doc.change(d => ({ ...d, document: {
      ...d.document,
      nodes: [...d.document.nodes, reference, target],
      edges: [...d.document.edges,
        { id: crypto.randomUUID(), source: source.id, target: reference.id },
        { id: crypto.randomUUID(), source: reference.id, target: target.id },
      ],
    } }));
    showClipEdit(null);
    selectOne(target.id);
    requestAnimationFrame(() => reveal(target));
    await doc.flush().catch((error: Error) => notify("视频编辑节点已保留在画布草稿中。" + error.message));
  }
  function ensureDerivedRoom(source: string, nodes: number, edges: number) {
    const graph = doc.ref.current.document;
    if (!graph.nodes.some((n) => n.id === source))
      throw new Error("来源节点已移除");
    if (
      graph.nodes.length + nodes > canvasNodeLimit ||
      graph.edges.length + edges > canvasEdgeLimit
    )
      throw new Error("画布容量不足，请先整理节点或连线");
    return graph;
  }
  async function openFusion(source: CanvasNode, media: string) {
    mediaActionBusy.current = true;
    try {
      const original = await loadRaster(media);
      if (!aliveRef.current) return;
      const graph = ensureDerivedRoom(source.id, 1, 1);
      const live = graph.nodes.find((n) => n.id === source.id)!;
      if (resolveNode(live, runsRef.current).media !== media)
        throw new Error("来源图片已更换，请重新打开编辑器");
      const board = fusionDimensions(
        original.naturalWidth,
        original.naturalHeight,
      );
      const node = mediaBeside(live, graph.nodes, board, "多图融合");
      node.workbench = {
        kind: "layers",
        ratio: fusionRatio(board.width, board.height),
        fusion: board,
        items: [assetClip({ id: media, kind: "image", title: source.title })],
      };
      node.media_id = media;
      node.use_media = true;
      const edge = {
        id: crypto.randomUUID(),
        source: live.id,
        target: node.id,
      };
      changeCanvasDocument((d) => ({
        ...d,
        nodes: [...d.nodes, node],
        edges: [...d.edges, edge],
      }));
      selectOne(node.id);
      setWorkbenchId(node.id);
    } finally {
      mediaActionBusy.current = false;
    }
  }
  function changeFusionBoard(id: string, next: Workbench) {
    changeCanvasDocument((d) => ({
      ...d,
      nodes: d.nodes.map((n) => {
        if (n.id !== id || !next.fusion) return n;
        const previous = n.workbench?.fusion;
        const resized =
          next.fusion.width !== previous?.width ||
          next.fusion.height !== previous?.height;
        return {
          ...n,
          workbench: next,
          ...(resized &&
            mediaNodeSize(
              next.fusion.width,
              next.fusion.height,
              Math.max(n.width, n.height),
            )),
          ...(fusionPixels(n.workbench) !== fusionPixels(next) && {
            media_id: null,
            use_media: false,
            active_job: null,
          }),
        };
      }),
    }));
  }
  async function closeFusion(id: string) {
    setWorkbenchId(null);
    const current = () =>
      doc.ref.current.document.nodes.find((n) => n.id === id);
    const node = current();
    if (
      !node?.workbench?.fusion ||
      node.media_id ||
      !(node.workbench.items?.length || node.workbench.fusion.marks?.length)
    )
      return;
    const signature = fusionPixels(node.workbench);
    const isCurrent = () =>
      aliveRef.current && fusionPixels(current()?.workbench) === signature;
    try {
      const { renderFusionFile } = await import("./workbench/fusion-render");
      const file = await renderFusionFile(node.workbench);
      if (!isCurrent()) return;
      const asset = await importWorkbenchFile(file, "fusion-png");
      if (!isCurrent()) return;
      edit(
        id,
        { media_id: asset.id, use_media: true, active_job: null },
        false,
      );
      await doc.flush();
    } catch (error) {
      if (isCurrent()) notify("画板预览尚未保存。" + (error as Error).message);
    }
  }
  async function outputFusion(
    source: CanvasNode,
    file: File,
    stillOpen: () => boolean,
    generation?: PreparedImage,
  ) {
    const board = source.workbench?.fusion;
    if (!board) throw new Error("请重新打开融合画板");
    const signature = fusionPixels(source.workbench),
      count = generation ? 2 : 1;
    const check = () => {
      const graph = ensureDerivedRoom(source.id, count, count);
      const live = graph.nodes.find((n) => n.id === source.id)!;
      if (fusionPixels(live.workbench) !== signature)
        throw new Error("图层已变更，请重新导出");
      return { graph, live };
    };
    check();
    const layerEdit = generation?.label === "智能改图";
    const asset = await importWorkbenchFile(file, "fusion-png");
    if (!stillOpen() || !aliveRef.current) return;
    let cover = asset.id;
    if (layerEdit) {
      if (source.media_id) cover = source.media_id;
      else {
        const { renderFusionFile } = await import("./workbench/fusion-render");
        cover = (
          await importWorkbenchFile(await renderFusionFile(source.workbench!), "fusion-png")
        ).id;
      }
    }
    if (!stillOpen() || !aliveRef.current) return;
    const { graph, live } = check();
    const size = layerEdit ? generation : board;
    const result = mediaBeside(
      live,
      graph.nodes,
      size,
      layerEdit ? "图层编辑参考图" : generation ? "融合参考图" : "合并图层",
    );
    Object.assign(result, { media_id: asset.id, use_media: true });
    const added = [result];
    const edges = [
      { id: crypto.randomUUID(), source: live.id, target: result.id },
    ];
    if (generation) {
      const target = mediaBeside(
        result,
        [...graph.nodes, result],
        size,
        layerEdit ? "图层智能改图" : "融合图片",
      );
      target.prompt = generation.prompt ?? "";
      setVisualModelParams(
        target,
        generation.model || imageReferenceModel || "",
        generation.params,
      );
      added.push(target);
      edges.push({
        id: crypto.randomUUID(),
        source: result.id,
        target: target.id,
      });
    }
    changeCanvasDocument((d) => ({
      ...d,
      nodes: [
        ...d.nodes.map((n) =>
          n.id === source.id
            ? { ...n, media_id: cover, use_media: true, active_job: null }
            : n,
        ),
        ...added,
      ],
      edges: [...d.edges, ...edges],
    }));
    const confirmedEdit = doc.editVersion.current;
    const target = added[added.length - 1];
    setWorkbenchId(null);
    selectOne(target.id);
    requestAnimationFrame(() => reveal(target));
    let revision: number;
    try {
      revision = await doc.flush();
    } catch (error) {
      if (aliveRef.current)
        notify("融合结果尚未保存。" + (error as Error).message);
      return;
    }
    if (!aliveRef.current || !generation?.authorization) return;
    setSubmitting(target.id);
    try {
      if (doc.editVersion.current !== confirmedEdit)
        throw new Error("画布已更新，请重新核对节点和报价");
      const authorization = await confirmFusionQuote(
        studio,
        generation,
        asset.id,
      );
      if (!aliveRef.current) return;
      await requestCandidates(target.id, 1, authorization, true, revision);
      notify("融合图片已加入生成队列");
    } catch (error) {
      if (aliveRef.current)
        notify("融合节点已保存。" + (error as Error).message);
    } finally {
      if (aliveRef.current) setSubmitting(null);
    }
  }
  function setVisualModelParams(
    target: CanvasNode,
    model: string,
    fields?: FormValues,
  ) {
    target.params.model = model;
    const ratio = String(fields?.ratio ?? target.params.ratio);
    if (["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"].includes(ratio))
      target.params.ratio = ratio;
    else if (/^\d+:\d+$/.test(ratio)) {
      const [w, h] = ratio.split(":").map(Number);
      target.params.ratio = w > h ? "4:3" : w < h ? "3:4" : "1:1";
    }
    if (fields?.resolution)
      target.params.resolution = canvasResolution(fields.resolution);
    if (
      fields?.image_quality === "low" ||
      fields?.image_quality === "medium" ||
      fields?.image_quality === "high"
    )
      target.params.image_quality = fields.image_quality;
    const form = studio.model_forms[model];
    if (published(model) && form) {
      const { seconds: _duration, ...params } = normalizeForm(
        form,
        fields ?? { ratio: target.params.ratio },
      );
      target.extra_params = params;
    }
  }
  async function saveSizeBatch(batch: SizeBatch) {
    if (!guided || !guideIsOpen()) return;
    const { source, media } = guided;
    const validate = () => {
      const graph = ensureDerivedRoom(
        source.id,
        batch.outputs.length,
        batch.outputs.length,
      );
      const live = graph.nodes.find((n) => n.id === source.id)!;
      if (resolveNode(live, runsRef.current).media !== media)
        throw new Error("来源图片已更换，请重新打开编辑器");
      return graph;
    };
    validate();
    const { cropAttention, renderSizedImage, submitImageBatch } =
      await import("./workbench/multi-size");
    const assets = new Map<string, WorkAsset>();
    if (batch.local) {
      const signal = guidedSession.current?.controller.signal;
      const attention = cropAttention(batch.image);
      for (const { preset } of batch.outputs) {
        if (!aliveRef.current || !guideIsOpen()) return;
        const file = await renderSizedImage(batch.image, preset, attention);
        assets.set(preset.id, await importWorkbenchFile(file, largeCanvasPng(file), signal));
      }
    }
    if (!aliveRef.current || !guideIsOpen()) return;
    const graph = validate();
    const created: CanvasNode[] = [];
    for (const { preset, params } of batch.outputs) {
      const target = newNode(
        "image",
        0,
        0,
        graph.nodes.length + created.length + 1,
      );
      const scale = Math.min(360 / preset.width, 360 / preset.height);
      target.width = Math.max(160, Math.round(preset.width * scale));
      target.height = Math.max(100, Math.round(preset.height * scale));
      Object.assign(
        target,
        freePosition(
          [...graph.nodes, ...created],
          source.x + source.width + 100,
          source.y,
          target.width,
          target.height,
        ),
      );
      target.title = Array.from(source.title + " · " + preset.name)
        .slice(0, 80)
        .join("");
      const asset = assets.get(preset.id);
      if (asset) {
        target.use_media = true;
        target.media_id = asset.id;
      } else {
        setVisualModelParams(target, batch.model, params);
        target.output_size = { width: preset.width, height: preset.height };
        target.prompt =
          "将参考图重新排版为「" +
          preset.name +
          "」，输出 " +
          preset.width +
          "×" +
          preset.height +
          " 像素。保留主体、文字、标识与配色，按新画幅自然扩展背景，避免拉伸、切断主体或添加边框。";
      }
      created.push(target);
    }
    doc.change((d) => ({
      ...d,
      document: {
        ...d.document,
        nodes: [...d.document.nodes, ...created],
        edges: [
          ...d.document.edges,
          ...created.map((n) => ({
            id: crypto.randomUUID(),
            source: source.id,
            target: n.id,
          })),
        ],
      },
    }));
    const ids = created.map((n) => n.id);
    const confirmedEdit = doc.editVersion.current;
    setGuided(null);
    setSelected(ids);
    setSelectedEdges([]);
    requestAnimationFrame(() => focusNodes([source.id, ...ids]));
    let revision: number;
    try {
      revision = await doc.flush();
    } catch (error) {
      if (aliveRef.current)
        notify("多尺寸节点尚未保存。" + (error as Error).message);
      return;
    }
    if (!aliveRef.current) return;
    if (batch.local) {
      notify(`已生成 ${ids.length} 个尺寸`);
      return;
    }
    try {
      const jobs = await submitImageBatch(
        project.id,
        studio.workspace_id,
        studio.me.id,
        revision,
        ids,
        batch,
        () => verifyBatchEdit(confirmedEdit),
      );
      if (!aliveRef.current) return;
      const message = `已提交 ${jobs.submitted.length} 个尺寸`;
      notify(
        jobs.skipped.length ? message + "。" + jobs.skipped[0].reason : message,
      );
    } catch (error) {
      if (aliveRef.current) {
        notify((error as Error).message);
        setPrecheckTarget({
          nodeIds: ids,
          title: "多尺寸生成",
          stages: ["image"],
        });
      }
      return;
    }
    await fetchRuns();
  }
  function verifyBatchEdit(version: number) {
    if (!aliveRef.current || doc.editVersion.current !== version)
      throw new Error("画布已更新，请重新核对节点和报价");
  }
  function fixedImageInputs(
    source: CanvasNode,
    media: string,
    assets: string[],
    label: string,
  ) {
    const graph = ensureDerivedRoom(source.id, 0, 0);
    const currentSource = graph.nodes.find((n) => n.id === source.id)!;
    if (resolveNode(currentSource, runsRef.current).media !== media)
      throw new Error("来源图片已更换，请重新打开编辑器");
    const added: CanvasNode[] = [];
    const edges: Doc["edges"] = [];
    const connect = (from: string, to: string) =>
      edges.push({ id: crypto.randomUUID(), source: from, target: to });
    function place(node: CanvasNode, x: number, y: number) {
      Object.assign(
        node,
        freePosition([...graph.nodes, ...added], x, y, node.width, node.height),
      );
      added.push(node);
      return node;
    }
    const refs = assets.map((id, i) => {
      // Tool nodes can add their own prompts. Only a plain pinned image provides the selected bytes alone.
      const matchesAsset = (n: CanvasNode) =>
        n.type === "image" &&
        !n.workbench &&
        !n.extension &&
        n.use_media &&
        n.media_id === id;
      const existing =
        id === media
          ? matchesAsset(currentSource)
            ? currentSource
            : undefined
          : graph.nodes.find(matchesAsset);
      if (existing) return existing;
      const n = newNode("image", 0, 0, 1);
      n.media_id = id;
      n.use_media = true;
      n.title =
        truncateCanvasLabel(
          workAssets.find((a) => a.id === id)?.title ?? "参考图 " + (i + 1),
          66,
        ) +
        " · " +
        label;
      if (id === media) connect(source.id, n.id);
      return place(n, source.x + source.width + 80, source.y + 250 * i);
    });
    return { refs, added, edges, connect, place };
  }
  async function saveCommerce(order: CommerceRequest) {
    if (
      !guided ||
      !guideIsOpen() ||
      !order.outputs.length ||
      !order.refs.length
    )
      return;
    const { source, media, tool } = guided;
    if (
      order.generate &&
      (!order.model || order.unit === undefined || order.total === undefined)
    )
      throw new Error("请先获取当前模型报价");
    const { refs, added, edges, connect, place } = fixedImageInputs(
      source,
      media,
      order.refs,
      "商品参考",
    );
    const x =
      Math.max(source.x + source.width, ...refs.map((n) => n.x + n.width)) +
      100;
    const targets = order.outputs.map(({ title, prompt }) => {
      const node = newNode("image", 0, 0, 1);
      Object.assign(node, mediaNodeSize(order.width, order.height, 360), {
        title: truncateCanvasLabel(title),
        prompt,
        // Keep the provider's native 4K output, including its original composition.
        ...(!order.native4K && { output_size: { width: order.width, height: order.height } }),
      });
      setVisualModelParams(node, order.model, order.params);
      if (order.native4K) node.params.resolution = "4K";
      for (const ref of refs) connect(ref.id, node.id);
      return place(node, x, source.y);
    });
    ensureDerivedRoom(source.id, added.length, edges.length);
    changeCanvasDocument((d) => ({
      ...d,
      nodes: [...d.nodes, ...added],
      edges: [...d.edges, ...edges],
    }));
    const version = doc.editVersion.current;
    setGuided(null);
    const ids = targets.map((n) => n.id);
    setSelected(ids);
    setSelectedEdges([]);
    requestAnimationFrame(() => focusNodes([source.id, ...ids]));
    let revision: number;
    try {
      revision = await doc.flush();
    } catch (error) {
      if (aliveRef.current) notify(tool + "节点已保留。" + (error as Error).message);
      return;
    }
    if (!aliveRef.current || !order.generate) return;
    try {
      verifyBatchEdit(version);
      const { submitImageBatch } = await import("./workbench/multi-size");
      const jobs = await submitImageBatch(
        project.id,
        studio.workspace_id,
        studio.me.id,
        revision,
        ids,
        {
          outputs: targets.map(() => ({
            charge: order.unit,
            quote: order.quote,
          })),
          revision: order.quote?.price_revision ?? studio.pricing.revision,
          model: order.model,
          total: order.total!,
        },
        () => verifyBatchEdit(version),
      );
      if (aliveRef.current) {
        notify(
          "已提交 " +
            jobs.submitted.length +
            " 张" +
            tool +
            (jobs.skipped.length ? "。" + jobs.skipped[0].reason : ""),
        );
      }
    } catch (error) {
      if (aliveRef.current) {
        notify(tool + "节点已保留。" + (error as Error).message);
        setPrecheckTarget({ nodeIds: ids, title: tool + "生成", stages: ["image"] });
      }
      return;
    }
    if (aliveRef.current) await fetchRuns();
  }
  async function savePoster(order: PosterRequest) {
    if (!guided || !guideIsOpen()) return;
    const { source, media } = guided;
    const {
      refs: [reference],
      added,
      edges,
      connect,
      place,
    } = fixedImageInputs(source, media, [media], "海报原图");
    const node = newNode("video", 0, 0, 1);
    node.title = truncateCanvasLabel(source.title, 67) + " · 动态海报";
    node.prompt = order.prompt;
    node.animated_poster = true;
    node.poster_ratio = order.sourceRatio;
    Object.assign(node, mediaNodeSize(360, 360 / order.sourceRatio, 360));
    setVisualModelParams(node, order.model, order.params);
    node.params.flow_source_job = null;
    if (studio.model_forms[order.model]?.referenceModes)
      node.params.h3 = initialVideoReferenceMode([media]);
    node.params.seconds = Number(order.params.seconds ?? node.params.seconds);
    const quality = Number(order.params.quality);
    if (quality === 768 || quality === 480) node.params.quality = quality;
    place(node, reference.x + reference.width + 100, reference.y);
    connect(reference.id, node.id);
    ensureDerivedRoom(source.id, added.length, edges.length);
    changeCanvasDocument((d) => ({
      ...d,
      nodes: [...d.nodes, ...added],
      edges: [...d.edges, ...edges],
    }));
    setGuided(null);
    selectOne(node.id);
    requestAnimationFrame(() => reveal(node));
    try {
      if (order.authorization) {
        await requestCandidates(
          node.id,
          1,
          order.authorization,
          true,
          undefined,
          [media],
        );
        if (aliveRef.current) notify("动态海报已加入生成队列");
      } else await doc.flush();
    } catch (error) {
      if (aliveRef.current)
        notify("动态海报节点已保留。" + (error as Error).message);
    }
  }
  async function saveGuided(prepared: PreparedImage) {
    if (!guided || !guideIsOpen()) return;
    const { source, tool } = guided;
    const count = prepared.prompt && prepared.file ? 2 : 1;
    const validateSource = () => {
      const graph = ensureDerivedRoom(source.id, count, count);
      const live = graph.nodes.find(n => n.id === source.id)!;
      if (resolveNode(live, runsRef.current).media !== guided.media) throw new Error("来源图片已更换，请重新打开编辑器");
      return graph;
    };
    validateSource();
    const signal = guidedSession.current?.controller.signal;
    const { file, fullSizeTemplate } = prepared;
    const asset = file ? await importWorkbenchFile(file, largeCanvasPng(file), signal) : undefined;
    if (!aliveRef.current || !guideIsOpen()) return;
    const fullSizeAsset = fullSizeTemplate ? await importWorkbenchFile(fullSizeTemplate, "canvas-png", signal) : undefined;
    if (!aliveRef.current || !guideIsOpen()) return;
    const g = validateSource();
    if (!prepared.prompt) {
      if (asset)
        placeDerived(
          source,
          asset,
          prepared,
          truncateCanvasLabel(source.title, 65) + " · " + (prepared.label ?? tool),
        );
      setGuided(null);
      return;
    }
    const model = prepared.model || imageReferenceModel || defaultImageModel || "";
    const h = Math.max(
      100,
      Math.min(300, Math.round((320 * prepared.height) / prepared.width)),
    );
    const pinned = tool === "智能打光" && !asset
      ? fixedImageInputs(source, guided.media, [guided.media], "打光原图")
      : undefined;
    const input = pinned?.refs[0] ?? source;
    ensureDerivedRoom(source.id, (pinned?.added.length ?? 0) + count, (pinned?.edges.length ?? 0) + count);
    const spot = freePosition(
      [...g.nodes, ...(pinned?.added ?? [])],
      input.x + input.width + 110,
      input.y,
      770,
      Math.max(320, h),
    );
    const guide = asset
      ? {
          ...newNode("image", spot.x, spot.y, 1),
          width: 320,
          height: h,
          title: truncateCanvasLabel(source.title, 60) + (prepared.referenceOnly ? " · 编辑参考图" : " · 编辑模板"),
          media_id: asset.id,
          use_media: true,
          ...(!prepared.referenceOnly && { edit_template: true }),
          ...(fullSizeAsset && { repaint_template: { reference_id: asset.id, full_size_id: fullSizeAsset.id } }),
        }
      : undefined;
    const target = newNode("image", spot.x + (guide ? 430 : 0), spot.y, 1);
    target.title = truncateCanvasLabel(source.title, 60) + " · " + (prepared.label ?? tool);
    if (prepared.panoramic) { target.panoramic = true; target.height = h; }
    target.prompt = prepared.prompt;
    setVisualModelParams(target,model,prepared.params);
    doc.change((d) => ({
      ...d,
      document: {
        ...d.document,
        nodes: [...d.document.nodes, ...(pinned?.added ?? []), ...(guide ? [guide] : []), target],
        edges: [
          ...d.document.edges,
          ...(pinned?.edges ?? []),
          ...(guide
            ? [{ id: crypto.randomUUID(), source: source.id, target: guide.id }]
            : []),
          {
            id: crypto.randomUUID(),
            source: guide?.id ?? input.id,
            target: target.id,
          },
        ],
      },
    }));
    setGuided(null);
    selectOne(target.id);
    requestAnimationFrame(() => reveal(target));
    if(prepared.authorization){
      setSubmitting(target.id);
      try {
        await requestCandidates(target.id, 1, prepared.authorization, true, undefined, [guide?.media_id ?? guided.media]);
        notify("已加入生成队列");
      } catch(e) {
        notify("已保存生成节点。"+(e as Error).message);
      } finally {
        setSubmitting(null);
      }
    }
  }
  function savePose(stage: Stage, source = poseInput?.source) {
    if (!source) return;
    const g = ensureDerivedRoom(source.id, 1, 1);
    const spot = freePosition(
        g.nodes,
        source.x + source.width + 110,
        source.y,
        320,
        320,
      ),
      node = newNode("image", spot.x, spot.y, 1);
    node.title = truncateCanvasLabel(source.title, 60) + " · 动作捕捉";
    node.workbench = directorWorkbench(stage);
    doc.change((d) => ({
      ...d,
      document: {
        ...d.document,
        nodes: [...d.document.nodes, node],
        edges: [
          ...d.document.edges,
          {
            id: crypto.randomUUID(),
            source: source.id,
            target: node.id,
            targetPort: "motion",
          },
        ],
      },
    }));
    selectOne(node.id);
    setPoseInput(null);
    setWorkbenchId(node.id);
  }
  function unavailableFinished(label: string) {
    if (
      (label === "局部重拍" ||
        label === "视频编辑" ||
        label === "视频抠像" ||
        label === "字幕擦除") &&
      !videoReferenceModel
    )
      return "当前工作区没有支持视频参考的模型";
    if (
      label === "视频延长" &&
      single &&
      !resolveNodeTailContinuation(single, current?.run)
    )
      return "当前工作区没有可用于续接的视频模型";
    if (label === "下载" && !canDownloadSelected) return "没有可下载的素材";
    if (label === "宫格切分" && splittingGrid.current) return "正在切分…";
    if (pendingAudio && label === "声音分离") return "正在" + pendingAudio.action + "…";
    return undefined;
  }
  async function finishedAction(label: string) {
    if (!single || !current?.media || mediaActionBusy.current) return;
    const source = single,
      media = current.media;
    if (label === "全屏") {
      contextValue.preview(source);
      return;
    }
    if (label === "下载") {
      await downloadNodes();
      return;
    }
    if (label === "分离音频" || label === "提取人声" || label === "提取背景音") {
      await separateSound(source, media, label);
      return;
    }
    if (source.type === "audio" && (label === "音频修剪" || label === "变速")) {
      setAudioEdit(edit => edit?.tool === label && edit.source.id === source.id ? null : { source, media, tool: label, viewport: flow.getViewport() });
      return;
    }
    if (source.type === "audio" && (label === "编辑音频" || label === "倒放")) {
      setAudioEdit(null);
      showClipEdit({kind:"audio", nodeId:source.id, title:source.title, media, tool: label === "编辑音频" ? "截取" : label});
      return;
    }
    if (label === "替换内容") {
      openMediaPicker(source.id);
      return;
    }
    if (label === "复制副本") {
      paste(true);
      return;
    }
    if (label === "颜色标签") {
      setMenu("colors");
      return;
    }
    if (label === "删除节点") {
      removeSelected();
      return;
    }
    if (label === "图层分离" || label === "抠图") {
      openCutout(label === "图层分离");
      return;
    }
    if (label === "编辑图片" || label === "标注") {
      openImageEdit(label === "标注" ? "draw" : "crop");
      return;
    }
    if (label === "多图融合") {
      await openFusion(source, media);
      return;
    }
    if (label === "拉片") {
      setFrameStudy({ source, media });
      return;
    }
    if (label === "在多轨编辑器中打开" || label === "在图层编辑器中打开") {
      addTool(label === "在图层编辑器中打开" ? "layers" : "timeline", undefined, [
        source,
      ]);
      return;
    }
    if (label === "视频延长") {
      setFrameError("");
      setPreview({ node: source, media, run: current.run, tail: true });
      return;
    }
    if (label === "深度动作捕捉" && session?.id === "pose") {
      const {posePrompt}=await import("../studio/creative/pose");
      openAssistant();
      setSuggestion({id:crypto.randomUUID(),text:posePrompt});
      return;
    }
    if (label === "深度动作捕捉") {
      setPoseInput({ source, media });
      return;
    }
    if (label === "首帧" || label === "尾帧" || label === "应用重绘结果") {
      mediaActionBusy.current = true;
      try {
        ensureDerivedRoom(source.id, 1, 1);
        if (label === "应用重绘结果" && editTemplate?.media_id) {
          const repaint = editTemplate.repaint_template;
          const templateMedia = repaint?.reference_id === editTemplate.media_id ? repaint.full_size_id : editTemplate.media_id;
          const [template, result] = await Promise.all([
            loadRaster(templateMedia),
            loadRaster(media),
          ]);
          const c = document.createElement("canvas");
          c.width = template.naturalWidth;
          c.height = template.naturalHeight;
          const ctx = c.getContext("2d")!;
          ctx.drawImage(result, 0, 0, c.width, c.height);
          ctx.drawImage(template, 0, 0);
          const file = new File([await png(c)], source.title + " · 合成.png", { type: "image/png" });
          const asset = await importWorkbenchFile(file, largeCanvasPng(file));
          if (aliveRef.current) {
            ensureDerivedRoom(source.id, 1, 1);
            placeDerived(source, asset, c, truncateCanvasLabel(source.title, 65) + " · 合成");
          }
        } else {
          const shot = await captureEndpoint(media, label === "尾帧");
          if (!aliveRef.current) return;
          const asset = await importWorkbenchFile(shot.file);
          if (aliveRef.current) {
            ensureDerivedRoom(source.id, 1, 1);
            placeDerived(
              source,
              asset,
              shot,
              truncateCanvasLabel(source.title, 65) + " · " + label,
            );
          }
        }
      } finally {
        mediaActionBusy.current = false;
      }
      return;
    }
    const prompts: Record<string, string> = {
      电影级镜头设计:
        "结合选中素材设计三个电影镜头，分别说明景别、焦距、运镜和光位。",
      提示词反推:
        "分析选中图片的主体、构图、光线、风格和镜头，写成可复用的提示词。",
      视频反解: "分析选中视频的场景、动作、镜头和节奏，给出按镜头拆解的提示词。",
      来点灵感: "围绕选中素材，给出三种不同的后续创作方向。",
    };
    if (prompts[label]) {
      visualReading.current?.abort();
      const reading = new AbortController();
      visualReading.current = reading;
      openAssistant();
      let text = prompts[label];
      if (session?.id === "describe") {
        text += source.type === "video"
          ? "\n附图从左上到右下是按时间排列的四个原片采样。依据可见的画面描述变化，注明无法从采样判断的部分。"
          : "\n请直接观察随消息提供的参考图，输出一份可复制的中文创作提示词。";
      } else if (source.type === "image" || source.type === "video") {
        notify("正在分析选中素材…");
        try {
          const { describeCanvasMedia } =
            await import("./workbench/media-observations");
          text +=
            "\n\n" +
            (await describeCanvasMedia(media, source.type, reading.signal));
        } catch (e) {
          if (!reading.signal.aborted) notify("无法读取画面，已保留节点上下文");
        }
      }
      if (!reading.signal.aborted && aliveRef.current)
        setSuggestion({ id: crypto.randomUUID(), text });
      return;
    }
    if (source.type === "video") {
      if (label === "自定义") {
        setGuided({ source, media, tool: "截取帧", viewport: flow.getViewport() });
        return;
      }
      if (label === "视频修剪" || label === "裁剪") {
        setGuided({ source, media, tool: label, viewport: flow.getViewport() });
        return;
      }
      const mapped: Record<string, ClipEdit["tool"]> = {
        局部重拍: "片段重拍",
      };
      showClipEdit({
        kind: "video",
        nodeId: source.id,
        media,
        title: source.title,
        tool: mapped[label] ?? (label as ClipEdit["tool"]),
      });
      return;
    }
    if (
      Object.hasOwn(sourcePreviews, label) || ["智能改图", "局部重绘", "消除笔", "扩图", "多角度", "全景"].includes(label)
    ) {
      setGuided({
        source,
        media,
        tool: label as CanvasMediaTool,
        viewport: flow.getViewport(),
      });
      if (Object.hasOwn(sourcePreviews,label) || label==="多角度" || label==="全景") return;
      const zoom = Math.min(
        2,
        ((windowSize.w - managerInset) * 0.78) / source.width,
        (windowSize.h * 0.46) / source.height,
      );
      void flow.setViewport(
        {
          x: (windowSize.w + managerInset) / 2 - (source.x + source.width / 2) * zoom,
          y: windowSize.h * 0.43 - (source.y + source.height / 2) * zoom,
          zoom,
        },
        cameraMotion(),
      );
      return;
    }
    const prompt = imageRecipes[label] ?? legacyImageRecipes[label];
    if (prompt) {
      add(
          "image",
          source.id,
          undefined,
          undefined,
          undefined,
          undefined,
          [source.id],
          { title: label, prompt },
        );
    }
  }
  useEffect(() => {
    if (!launchTool.current || !entry || !single || single.id !== launchNode || !runsLoaded) return;
    launchTool.current = false;
    const url = new URL(location.href);
    url.searchParams.delete("openTool");
    history.replaceState(history.state,"",url);
    if (single.workbench?.kind === "director") setWorkbenchId(single.id);
    else if (single.id === "tool-output") requestAnimationFrame(()=>reveal(single));
    else {
      const action = single.type === "video" ? entry.videoAction : entry.imageAction;
      if (action) void finishedAction(action).catch(e=>notify((e as Error).message));
    }
  }, [entry, single, launchNode, runsLoaded]);

  async function splitImageGrid(rows: number, cols: number) {
    if (!single || !current?.media || splittingGrid.current) return;
    splittingGrid.current = true;
    const nodeId = single.id, mediaId = current.media;
    const count = rows * cols;
    const checkRoom = () => {
      const graph = doc.ref.current.document;
      if (graph.nodes.length + count > canvasNodeLimit)
        throw new Error("这次切分会超出画布的节点数量上限");
    };
    try {
      checkRoom();
      notify("正在切分…");
      await doc.flush();
      type Cell = {asset_id:string; row:number; col:number; width:number; height:number};
      const {cells} = await api<{cells:Cell[]}>(
        `/api/canvases/${project.id}/nodes/${nodeId}/grid-split`,
        {rows,cols,media_id:mediaId},
      );
      if (!aliveRef.current) return;
      const graph = doc.ref.current.document;
      if (graph.nodes.length + cells.length > canvasNodeLimit)
        throw new Error("画布节点已满，切分得到的 " + cells.length + " 张图片已保存到资产库");
      const source = graph.nodes.find(n=>n.id===nodeId);
      if (!source || resolveNode(source,runsRef.current).media !== mediaId)
        throw new Error("源节点已变更，切分结果已保存到资产库");
      const {width,height} = cells[0];
      const scale = Math.min(300 / width, 240 / height);
      const w = Math.max(160,Math.round(width * scale)), h = Math.max(100,Math.round(height * scale));
      const gap = 48;
      const origin = freePosition(graph.nodes,source.x+source.width+100,source.y,cols*(w+gap)-gap,rows*(h+gap)-gap);
      const added = cells.map(cell=>({
        ...newNode("image",origin.x+cell.col*(w+gap),origin.y+cell.row*(h+gap),1),
        title:truncateCanvasLabel(source.title,70)+" · 格#"+(cell.row*cols+cell.col+1),
        media_id:cell.asset_id,use_media:true,width:w,height:h,
      }));
      changeCanvasDocument(d => ({...d, nodes:[...d.nodes,...added]}));
      const ids=added.map(n=>n.id);
      setSelected(ids);setSelectedEdges([]);
      requestAnimationFrame(()=>focusNodes(ids));
      await doc.flush();
      if (aliveRef.current) notify("已切分为 " + ids.length + " 张图片");
    } catch (error) {
      if (aliveRef.current) notify((error as Error).message);
    } finally {
      splittingGrid.current = false;
    }
  }
  const [transfer, setTransfer] = useState<ReturnType<typeof cloneSelection> | null>(null);
  function chooseDestination() {
    const source = createClipboardSnapshot(doc.ref.current.document, selected);
    if (source) setTransfer(cloneSelection(source, runs, {x: 0, y: 0}, true));
    setContext(null);
  }
  const gifDownload = useRef<AbortController | null>(null);
  useEffect(() => () => gifDownload.current?.abort(), [project.id]);
  const downloadNodes = async () => {
    setContext(null);
    const chosen = doc.ref.current.document.nodes.filter((n) =>
      selected.includes(n.id),
    );
    const {
      media: keys,
      text,
      hasDownloadable,
    } = collectDownloadTargets(chosen, runs);
    if (!hasDownloadable) {
      notify("所选节点暂无可下载内容");
      return;
    }
    try {
      if (keys.length === 1) {
        const mediaNode = chosen.find(
          (n) => resolveNode(n, runs).media === keys[0],
        );
        const a = document.createElement("a");
        if (mediaNode?.type === "video" && mediaNode.animated_poster) {
          if (gifDownload.current) return;
          const controller = new AbortController();
          gifDownload.current = controller;
          try {
            notify("正在导出 GIF…");
            const blob = await renderClip(
              keys[0],
              { output: "gif", posterRatio: mediaNode.poster_ratio },
              controller.signal,
              "无法导出动态海报",
            );
            controller.signal.throwIfAborted();
            const url = URL.createObjectURL(blob);
            a.href = url;
            a.download = mediaNode.title + ".gif";
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          } finally {
            gifDownload.current = null;
          }
        } else {
          a.href = mediaURL(keys[0]) + "?download=true";
          a.download = canvasMediaDownloadFilename(keys[0], { runs, studio, node: mediaNode }) ?? "";
          a.click();
        }
      } else if (keys.length) {
        const canonical = keys.map((key) => {
          const j = studio.jobs.find((j) => j.result === key);
          return j ? "job:" + j.id : "asset:" + key;
        });
        const r = await api("/api/assets/batch-download", { keys: canonical });
        const a = document.createElement("a");
        a.href = r.url;
        a.download = r.filename;
        a.click();
      }
      if (text.length) {
        const url = URL.createObjectURL(
          new Blob([text.map((n) => `${n.title}\n${n.text}`).join("\n\n")], {
            type: "text/plain;charset=utf-8",
          }),
        );
        const a = document.createElement("a");
        a.href = url;
        a.download = textDownloadFilename(
          doc.ref.current.title,
          project.title,
        );
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (e) {
      notify((e as Error).message);
    }
  };
  // Escape closes one thing per press, newest first: a popover (the context
  // menu, the connection menu, any open menu) wherever focus is; then, unless
  // focus is in a field or the asset manager, which handle Escape themselves,
  // the expanded composer folds and then a panel closes. True when it closed
  // something; a press that finds nothing open clears the selection instead.
  const closeLayer = (e: KeyboardEvent) => {
    const targetEl = e.target as HTMLElement | null;
    const focused = document.activeElement as HTMLElement | null;
    // Focus inside a closing menu goes back to the node it was opened on.
    const focusNode = (id: string, layer: string) => {
      if (!focused?.closest?.(layer)) return;
      workspaceRef.current
        ?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`)
        ?.focus({ preventScroll: true });
    };
    if (gradePicker) endGradePick();
    else if (context) {
      if (context.node) focusNode(context.node, ".context-menu");
      setContext(null);
    } else if (downstream) {
      focusNode(downstream, ".downstream-menu");
      setDownstream(null);
    } else if (menu === "share") {
      setMenu(null);
      shareTrigger.current?.focus({ preventScroll: true });
    } else if (menu === "project") closeProjectMenu();
    else if (menu === "model") closeModelMenu();
    else if (menu) {
      const pop = focused?.closest?.(".cv-menu");
      if (pop) restoreChoiceMenuTriggerFocus(pop);
      setMenu(null);
    } else if (assistantOpen) {
      if (!dismissAssistantLayer.current?.()) dismissAssistant();
    } else if (activeAudioEdit.current) closeAudioEdit();
    else if (expandedComposer && targetEl?.closest?.(".wb-expanded-composer")) setExpandedComposer(false);
    else if (!graphVisible || workbenchId ||
      (targetEl?.closest?.(graphInputSelector) && !targetEl.closest(".node-composer button"))) return false;
    else if (expandedComposer) setExpandedComposer(false);
    else if (panel === "manager") closeAssetManager();
    else if (panel) setPanel(null);
    else return false;
    return true;
  };
  const escapeOnNode = useEffectEvent((e: KeyboardEvent) => {
    // Run after document capture and before React Flow handles Escape on a node.
    if (e.key !== "Escape" || e.isComposing || e.defaultPrevented ||
        !(e.target instanceof Element && e.target.closest(".react-flow__node")) ||
        document.querySelector("dialog[open]") || !closeLayer(e)) return;
    e.preventDefault();
    e.stopPropagation();
  });
  const openNodeSearch = () => {
    setPanelSession(n => n + 1);
    setPanel("search");
  };
  const graphKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (e.isComposing || e.defaultPrevented || document.querySelector("dialog[open]")) return;
    if (e.key === "Escape" && closeLayer(e)) {
      e.preventDefault();
      return;
    }
    if (gradePicker || menu === "project") return;
    const targetEl = e.target instanceof Element ? e.target : null;
    const composerButtonEscape = e.key === "Escape" && targetEl?.closest(".node-composer button");
    if (!composerButtonEscape && targetEl?.closest(graphInputSelector)) return;
    if (!graphVisible || workbenchId) return;
    const mod = e.metaKey || e.ctrlKey;
    const viewportShortcut = matchViewportFocusShortcut(e);
    if (e.key === "Escape") {
      setSelected([]);
      setSelectedEdges([]);
      return;
    }
    if (menu || context || downstream || e.altKey) return;
    if (mod && e.key.toLowerCase() === "f" && !e.shiftKey) {
      e.preventDefault();
      openNodeSearch();
      return;
    }
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      doc.travel(e.shiftKey);
    } else if (mod && e.key.toLowerCase() === "y" && !e.shiftKey) {
      e.preventDefault();
      doc.travel(true);
    } else if (mod && e.key.toLowerCase() === "d") {
      e.preventDefault();
      paste(true);
    } else if (mod && e.key.toLowerCase() === "g") {
      e.preventDefault();
      if (e.shiftKey && single?.type === "group") contextValue.ungroup(single.id);
      else if (!e.shiftKey && selected.length > 1) createGroupFromSelection();
    } else if (mod && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setSelected(doc.ref.current.document.nodes.filter(n => !stackOwners.has(n.id)).map(n => n.id));
    } else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      removeSelected();
    } else if (viewportShortcut === "fit-all") {
      e.preventDefault();
      focusNodes(doc.ref.current.document.nodes.map((n) => n.id));
    } else if (viewportShortcut === "fit-selected") {
      e.preventDefault();
      if (selected.length) focusNodes(selected);
    } else if (mod && e.key === "1") {
      e.preventDefault();
      void flow.zoomTo(1,cameraMotion());
    } else if (mod && ["+", "="].includes(e.key)) {
      e.preventDefault();
      void flow.zoomIn(cameraMotion("step"));
    } else if (mod && e.key === "-") {
      e.preventDefault();
      void flow.zoomOut(cameraMotion("step"));
    } else if (!mod && e.key.toLowerCase() === "v") setHand(false);
    else if (!mod && e.key.toLowerCase() === "h") setHand(true);
  });
  const acceptsGraphClipboard = (event: ClipboardEvent) => {
    // Chromium can dispatch a native paste on an old selection inside a composer after focus returns to the canvas.
    const target = event.isTrusted ? document.activeElement : event.target;
    return !event.defaultPrevented && graphVisible && !workbenchId && !menu && !context && !downstream && !gradePicker &&
      !document.querySelector("dialog[open]") && !(target instanceof Element && target.closest(graphInputSelector));
  };
  const graphCopy = useEffectEvent((event: ClipboardEvent) => {
    if (!acceptsGraphClipboard(event) || !selected.length || window.getSelection()?.toString()) return;
    event.preventDefault();
    copy(event.clipboardData);
  });
  const graphPaste = useEffectEvent((event: ClipboardEvent) => {
    if (!acceptsGraphClipboard(event)) return;
    const files = event.clipboardData?.files;
    if (files?.length) {
      event.preventDefault();
      void uploadFiles([...files]);
    } else if (clipboard.current && event.clipboardData?.getData("text/plain").replaceAll("\r\n", "\n") === clipboard.current.plainText) {
      event.preventDefault();
      paste();
    }
  });
  useEffect(() => {
    const root = workspaceRef.current;
    root?.addEventListener("keydown", escapeOnNode, true);
    window.addEventListener("keydown", graphKeyDown);
    window.addEventListener("copy", graphCopy);
    window.addEventListener("paste", graphPaste);
    return () => {
      root?.removeEventListener("keydown", escapeOnNode, true);
      window.removeEventListener("keydown", graphKeyDown);
      window.removeEventListener("copy", graphCopy);
      window.removeEventListener("paste", graphPaste);
    };
  }, []);
  useEffect(() => {
    const click = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest(".cv-menu,.menu-trigger")) {
        setMenu(null);
        setContext(null);
        setDownstream(null);
      }
    };
    document.addEventListener("pointerdown", click);
    return () => document.removeEventListener("pointerdown", click);
  }, []);
  const assetItems = useMemo(() => {
    const done=studio.jobs.filter(j=>j.status==="done"&&j.result).map(j=>({
      id:j.result!,kind:j.kind,w:j.width,h:j.height,seconds:j.actual?.duration||j.seconds,title:names[j.kind]+" #"+j.id,description:j.prompt,
    }));
    const known=new Set(done.map(a=>a.id));
    return [...done,...studio.assets.filter(a=>!known.has(a.id)).map(a=>{
      const kind=a.kind==="ref_audio"?"audio" as const:a.kind==="ref_video"?"video" as const:"image" as const;
      return {id:a.id,kind,w:a.w,h:a.h,seconds:a.seconds,title:a.name||"上传"+names[kind],description:a.id};
    })];
  }, [studio]);
  const workAssets=useMemo(()=>{
    const media=new Map(assetItems.map(a=>[a.id,a]));
    for(const n of doc.value.document.nodes){
      if(n.type!=="image"&&n.type!=="video"&&n.type!=="audio")continue;
      const {media:id,run}=resolveNodeFromIndex(n,runsByNode);
      if(id)media.set(id,{id,kind:n.type,w:n.width,h:n.height,seconds:run?.actual?.duration??media.get(id)?.seconds,title:n.title,description:n.prompt});
    }
    return [...media.values()];
  },[assetItems,doc.value.document.nodes,runsByNode]);
  const [assetError, setAssetError] = useState("");
  const openAssetLibrary = () => {
    setAssetError("");
    setPickerTarget(null);
    setAssetType("all");
    setAssetSelection(new Set());
    setPanel("assets");
  };
  function openMediaPicker(id: string) {
    setAssetError("");
    const node = doc.ref.current.document.nodes.find(n => n.id === id);
    if (!node || (node.type !== "audio" && node.type !== "video" && node.type !== "image")) return;
    setPickerTarget({ id, kind: node.type, media: resolveNode(node, runsRef.current).media });
    setAssetType(node.type);
    setAssetSelection(new Set());
    setPanel("assets");
  }

  async function placeAssets(assets: CanvasAsset[], replacing: ReplaceTarget | null, drop?: { x: number; y: number }) {
    if (!assets.length) return;
    const source = replacing && doc.ref.current.document.nodes.find(n => n.id === replacing.id);
    // A generation can finish without changing the document revision, including during a file upload.
    const sourceRuns = source && !source.use_media ? await loadRuns({ refreshStudio: false }) : runsRef.current;
    if (!aliveRef.current) return;
    const graph = doc.ref.current.document;
    const target = replacing && graph.nodes.find(n => n.id === replacing.id);
    if (replacing && !target) throw new Error("原节点已移除，素材仍在资产库中");
    if (replacing && target && resolveNode(target, sourceRuns).media !== replacing.media)
      throw new Error("节点素材已变更，请重新选择要替换的内容");
    if (target && (assets.length !== 1 || target.type !== assets[0].kind))
      throw new Error("请选择一个与节点类型一致的素材");
    if (!target && graph.nodes.length + assets.length > canvasNodeLimit)
      throw new Error(`每张画布最多 ${canvasNodeLimit} 个节点，素材仍在资产库中`);

    const center = drop ?? flow.screenToFlowPosition({
      x: managerInset + (windowSize.w - managerInset) * 0.48,
      y: windowSize.h * 0.38,
    });
    const placed = [...graph.nodes];
    const added = assets.map((asset, index) => {
      const node = target ?? makeCanvasNode(asset.kind);
      const ratio = asset.w && asset.h ? asset.h / asset.w : 0;
      const width = ratio ? 360 : node.width;
      const height = ratio ? Math.max(160, Math.min(480, Math.round(360 * ratio))) : node.height;
      const patch = { media_id: asset.id, use_media: true, active_job: null, width, height };
      if (target) return { ...target, ...patch };
      const x = center.x - width / 2, y = center.y - height / 2;
      const position = drop && index === 0 ? { x, y } : freePosition(placed, x, y, width, height);
      const result = { ...node, ...patch, ...position, title: assetNodeTitle(asset.title) };
      placed.push(result);
      return result;
    });

    doc.change(d => ({
      ...d,
      document: { ...d.document, nodes: target ? d.document.nodes.map(n => n.id === target.id ? added[0] : n) : placed },
    }));
    setSelected(added.map(n => n.id));
    setSelectedEdges([]);
    setEditing(null);
    setMenu(null);
    setContext(null);
    if (!drop && !target) requestAnimationFrame(() => {
      if (added.length === 1) reveal(added[0]);
      else focusNodes(added.map(n => n.id));
    });
  }

  const pendingImport = useRef<Promise<UploadReport | void> | null>(null);
  const uploadController = useRef<AbortController | null>(null);
  useEffect(() => () => uploadController.current?.abort(), []);
  function startImport(work: () => Promise<UploadReport | void>, onError: (message: string) => void = notify) {
    if (leaveInFlight.current) return onError("正在切换项目，请稍候");
    if (pendingImport.current) return onError("素材正在导入，请稍后再试");
    const confirmUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", confirmUnload);
    pendingImport.current = work().catch((error: Error) => onError(error.message)).finally(() => {
      pendingImport.current = null;
      window.removeEventListener("beforeunload", confirmUnload);
    });
  }

  function importAssetIds(ids: Set<string>, target: ReplaceTarget | null) {
    startImport(async () => {
      const assets = assetItems.filter(asset => ids.has(asset.id));
      if (assets.length !== ids.size) throw new Error("所选素材已变更，请重新选择");
      await placeAssets(assets, target);
      setPanel(null);
      setPickerTarget(null);
      setAssetSelection(new Set());
    }, panel === "assets" ? setAssetError : notify);
  }
  function actOnAssets(action: AssetAction, ids: string[]) {
    const document=doc.ref.current.document;
    if (action === "duplicate") paste(true, undefined, ids);
    if (action === "reference") {selectOne(ids[0]);setSourceIds([]);setFromInput(false);setConnectPoint(null);setDownstream(ids[0]);setPanel(null);}
    if (action === "chat") {setSelected(ids);setSelectedEdges([]);openAssistant();}
    if (action === "delete") removeNodes(ids, []);
    if (action === "links") {
      const related = new Set(ids);
      for (const e of document.edges) if(ids.includes(e.source)||ids.includes(e.target)){related.add(e.source);related.add(e.target);}
      setSelected([...related]); setSelectedEdges([]); focusNodes([...related]);
    }
  }
  async function importWorkbenchFile(file:File, format?: CanvasExportFormat, signal?: AbortSignal):Promise<CanvasAsset> {
    const kind=file.type.startsWith("audio/")?"audio":file.type.startsWith("video/")?"video":imageFile(file)?"image":null;
    if(!kind)throw new Error("不支持该素材格式");
    const asset=await uploadH3(file,true,format,signal);
    signal?.throwIfAborted();
    setStudio(s=>({...s,assets:[{...asset,name:file.name,owner:s.me.id},...s.assets.filter(a=>a.id!==asset.id)]}));
    return {id:asset.id,kind,title:file.name,seconds:asset.seconds,w:asset.w,h:asset.h};
  }
  async function publishWorkbenchFile(source: CanvasNode, file: File, signal?: AbortSignal, commit?: () => void) {
    const format = source.workbench?.kind === "layers" && file.type === "image/png" ? "canvas-png" : undefined;
    const asset = await importWorkbenchFile(file, format, signal);
    signal?.throwIfAborted();
    commit?.();
    await placeWorkbenchOutput(source,asset,true);
  }
  async function archiveStageTake(source:CanvasNode,file:File,signal?:AbortSignal,commit?:()=>void) {
    const asset=await importWorkbenchFile(file,undefined,signal);
    signal?.throwIfAborted();
    if (!aliveRef.current || asset.kind==="audio")return;
    commit?.();
    const take:StageTake={media:asset.id,kind:asset.kind,name:truncateCanvasLabel(source.title,72)+(asset.kind==="image"?" · 取景图":" · 录像")};
    if (!doc.ref.current.document.nodes.some(n=>n.id===source.id))throw new Error("源节点已移除，素材已保存在资产库");
    doc.change(d=>({...d,document:{...d.document,nodes:d.document.nodes.map(n=>n.id===source.id && n.workbench?
      {...n,workbench:{...n.workbench,takes:[...(n.workbench.takes??[]).filter(t=>t.media!==take.media),take].slice(-40)}}:n)}}));
    await doc.flush();
  }
  async function placeWorkbenchOutput(source: CanvasNode, asset: WorkAsset, fresh: boolean) {
    if (!aliveRef.current) return;
    if (!doc.ref.current.document.nodes.some(n => n.id === source.id))
      throw new Error("源节点已移除，导出素材已保存在资产库");
    if (doc.ref.current.document.nodes.length >= canvasNodeLimit)
      throw new Error("画布已满，导出素材已保存在资产库");
    const point = freePosition(doc.ref.current.document.nodes,source.x+source.width+92,source.y,320,240);
    const name = truncateCanvasLabel(source.title,74) + " · " + (asset.kind==="video"?"视频":source.workbench?.kind==="layers"?"合成图":"取景图");
    const output = {...newNode(asset.kind,point.x,point.y,1),title:name,media_id:asset.id,use_media:true};
    doc.change(d=>({...d,document:{...d.document,nodes:[...d.document.nodes.map(n=>{
      if (n.id !== source.id) return n;
      const media = n.type === asset.kind ? {media_id:asset.id,use_media:true,active_job:null} : {};
      const tool = n.workbench;
      if (!fresh || tool?.kind !== "director" || asset.kind === "audio") return {...n,...media};
      const take = {media:asset.id,kind:asset.kind,name:name};
      return {...n, ...media, workbench:{...tool,takes:[...(tool.takes??[]).filter(t=>t.media!==asset.id),take].slice(-40)}};
    }),output]}}));
    selectOne(output.id);
    setWorkbenchId(null);
    requestAnimationFrame(()=>reveal(output));
    await doc.flush();
  }
  function chooseFiles(target: ReplaceTarget | null) {
    const input = fileRef.current;
    if (!input) return;
    const kind = target?.kind;
    input.accept = kind === "image" ? IMAGE_ACCEPT : kind === "audio" || kind === "video" ? kind + "/*" : IMAGE_ACCEPT + ",video/*,audio/*";
    input.multiple = !target;
    input.value = "";
    fileTarget.current = target;
    input.click();
  }
  function uploadFiles(files: File[], target: ReplaceTarget | null = null, drop?: { x: number; y: number }) {
    if (files.length) startImport(() => uploadAndPlaceFiles(files, target, drop));
  }

  async function uploadAndPlaceFiles(files: File[], target: ReplaceTarget | null, drop?: { x: number; y: number }) {
    const room = () => Math.max(0, canvasNodeLimit - doc.ref.current.document.nodes.length);
    const limitMessage = `每张画布最多 ${canvasNodeLimit} 个节点`;
    if (target && !doc.ref.current.document.nodes.some(n => n.id === target.id)) throw new Error("原节点已移除");
    const uploaded: CanvasAsset[] = [];
    const failures: string[] = [];
    const controller = new AbortController();
    uploadController.current = controller;
    const { signal } = controller;
    let imageNote = "";
    try {
      for (const [index, file] of files.entries()) {
        const kind = file.type.startsWith("video/") ? "video" : file.type.startsWith("audio/") ? "audio" : imageFile(file) ? "image" : null;
        const showProgress = (percent?: number) => setProgress({ index: index + 1, total: files.length, percent });
        showProgress();
        try {
          if (!kind) throw new Error("不支持该素材格式");
          if (target && target.kind !== kind) throw new Error("请选择与节点类型一致的素材");
          if (kind === "image" && file.size > referenceImageByteLimit)
            throw new Error(`每张图片不能超过 ${referenceImageByteLimit / (1 << 20)} MB`);
          if (!target && uploaded.length >= room()) throw new Error(limitMessage);
          if (kind === "image") {
            const asset = await upload(file, showProgress, undefined, signal);
            if (asset.first_frame) imageNote = "动态图或多页图片已按首帧导入";
            else if (asset.resized) imageNote = `图片已适配为 ${asset.w} × ${asset.h}`;
            setStudio(s => ({ ...s, assets: [{ ...asset, name: file.name, owner: s.me.id }, ...s.assets.filter(a => a.id !== asset.id)] }));
            uploaded.push({ ...asset, kind, title: file.name });
          } else {
            uploaded.push(await importWorkbenchFile(file, undefined, signal));
          }
        } catch (error) {
          if (signal.aborted) break;
          failures.push(`${file.name}：${(error as Error).message}`);
        }
      }
    } finally {
      uploadController.current = null;
      setProgress(null);
    }
    if (!aliveRef.current) return;
    // Another edit may have used a slot while the last file was uploading.
    if (!target) {
      for (const asset of uploaded.splice(room())) failures.push(`${asset.title}：${limitMessage}，素材仍在资产库中`);
    }
    await placeAssets(uploaded, target, drop);
    if (signal.aborted) {
      const report = { text: `已取消上传，已导入 ${uploaded.length}/${files.length} 项。`, details: failures };
      notify(report.text, failures.length ? failures : undefined);
      return report;
    }
    if (failures.length) {
      const report = { text: `已导入 ${uploaded.length}/${files.length} 项。`, details: failures };
      if (files.length > 1) notify(report.text, report.details);
      else notify(failures[0]);
      return report;
    }
    if (imageNote) notify(imageNote);
  }
  async function requestCandidates(
    nid: string,
    count: number,
    authorization?: MediaQuote | Pick<MediaQuote, "price_revision">,
    requiresQuote = false,
    confirmedRevision?: number,
    expectedRefs?: string[],
  ) {
    const confirmedEdit = doc.editVersion.current;
    const rev = await doc.flush();
    if ((requiresQuote && doc.editVersion.current !== confirmedEdit) || (confirmedRevision !== undefined && rev !== confirmedRevision))
      throw new Error("画布已更新，请重新核对节点和报价");
    const storageKey = `fm-canvas-candidates-${studio.me.id}-${project.id}-${nid}`;
    let pending;
    try {
      pending = JSON.parse(localStorage.getItem(storageKey) || "null");
    } catch {}
    if (!pending) {
      if (requiresQuote && !authorization) throw new Error("请确认当前线路报价");
      pending = {
        uid: crypto.randomUUID(),
        expected_revision: rev,
        ...(expectedRefs && { expected_refs: expectedRefs }),
        price_revision: studio.pricing.revision,
        count,
        ...authorization,
      };
      localStorage.setItem(storageKey, JSON.stringify(pending));
    }
    try {
      await api(`/api/canvases/${project.id}/nodes/${nid}/candidates`, pending);
      localStorage.removeItem(storageKey);
    } catch (e) {
      if (e instanceof ApiError && e.status < 500)
        localStorage.removeItem(storageKey);
      if (e instanceof ApiError && e.status === 409) await fetchRuns().catch(() => {});
      throw e;
    }
    // The queue accepted the request. A refresh failure has its own history retry.
    await fetchRuns().catch(() => {});
  }
  const submit = async () => {
    if (!single || submitting) return;
    setCandidateError("");
    const nid = single.id;
    const { document } = doc.ref.current;
    commitGenerationSettings({
      params: displayParams,
      ...(!single.active_job && !keepsDirectorMedia(document, single) && { use_media: false }),
    });
    setSubmitting(nid);
    try {
      await requestCandidates(nid,candidateCount,nativeQuote?.authorization,nativeMedia);
      setConfirmCandidates(false);
      notify("已加入生成队列");
    } catch (e) {
      if (confirmCandidates) setCandidateError((e as Error).message);
      else notify((e as Error).message);
    } finally {
      setSubmitting(null);
    }
  };
  const pluginRequest = useRef<{ key: string; uid: string } | null>(null);
  async function executePlugin(id: string) {
    setSubmitting(id);
    try {
      const revision = await doc.flush();
      const snapshot = JSON.stringify(doc.ref.current);
      const key = id + ":" + revision;
      if (pluginRequest.current?.key !== key)
        pluginRequest.current = { key, uid: crypto.randomUUID() };
      const result = await api<Project>(
        `/api/canvases/${project.id}/nodes/${id}/execute`,
        { expected_revision: revision, uid: pluginRequest.current.uid },
      );
      doc.acceptRemote(result, snapshot, "运行节点");
      pluginRequest.current = null;
      notify("节点运行完成");
    } catch (error) {
      notify((error as Error).message);
    } finally {
      setSubmitting(null);
    }
  }
  const incoming = single
    ? doc.value.document.edges
        .filter((e) => e.target === single.id && !isCanvasDerivedPort(e.sourcePort) && (single.type === "plugin" || !e.targetPort))
        .map((e) => ({
          edge: e,
          node: doc.value.document.nodes.find((n) => n.id === e.source)!,
        }))
    : [];
  const refDrag = useRef<string|null>(null);
  function moveIncoming(id:string,toId:string) {
    if(!single || id===toId)return;
    doc.change(d=>{
      const positions=d.document.edges.flatMap((e,i)=>e.target===single.id?[i]:[]);
      const order=positions.map(i=>d.document.edges[i]),from=order.findIndex(e=>e.id===id),to=order.findIndex(e=>e.id===toId);
      if(from<0||to<0)return d;
      order.splice(to,0,order.splice(from,1)[0]);
      const edges=[...d.document.edges];positions.forEach((pos,i)=>{edges[pos]=order[i]});
      const reorderedMedia=order.flatMap(e=>{
        const src=d.document.nodes.find(n=>n.id===e.source);
        if(!src)return[];
        const out=linkedValue(src,e,runs);
        return out.value&&out.kind!=="text"?[out.value]:[];
      });
      const nodes=single.reference_order?.length
        ? d.document.nodes.map(n=>n.id===single.id?{
            ...n,
            reference_order:[
              ...reorderedMedia,
              ...(n.reference_order??[]).filter(k=>!reorderedMedia.includes(k)),
            ].slice(0,12),
          }:n)
        : d.document.nodes;
      return {...d,document:{...d.document,edges,nodes}};
    });
  }
  const h3Assets = useMemo(
    () => buildCanvasH3Assets(studio.assets, doc.value.document.nodes, runs, studio.jobs),
    [studio.assets, doc.value.document.nodes, runs, studio.jobs],
  );
  const missing = incoming.find(({node,edge}) => !linkedValue(node,edge,runs).value?.trim());
  const linkedReferenceMedia = incoming.map(({node,edge})=>linkedValue(node,edge,runs)).filter(v=>v.kind==='image'||v.kind==='audio'||v.kind==='video').map(v=>v.value ?? null);
  const h3Native=single?.type==="video" && !!form?.referenceModes;
  const inputChips = incoming.map(({ node, edge }) => ({
    node, edge, output: linkedValue(node, edge, runs),
  })).filter(({ output }) => !h3Native || output.kind === "text" || !output.value);
  const h3Ids=orderedCanvasRefs([...linkedReferenceMedia,...(single?.params.h3_refs||[])],single?.reference_order);
  const h3Options = single?.params.h3 ?? initialVideoReferenceMode(h3Ids, !!single?.asset_packs?.length);
  const h3Frames=h3Native&&h3Options.mode==="frames";
  const portableImages = h3Native ? [] : [...(single?.params.h3_refs ?? []),
    ...(single?.params.h3?.mode === "frames" ? [single.params.h3.first_frame, single.params.h3.last_frame] : []),
  ].filter((id): id is string => !!id && studio.assets.some(asset => asset.id === id && asset.kind === "ref"));
  const directMedia = h3Frames ? [h3Options.first_frame, h3Options.last_frame] : h3Native ? h3Ids : [...linkedReferenceMedia, ...portableImages];
  const legacySelections = single?.asset_packs ?? [];
  function referenceIds(direct: (string | null | undefined)[], selections = legacySelections) {
    return [...new Set([
      ...direct.filter((id): id is string => Boolean(id)),
      ...selections.flatMap(selection => legacyPacks?.get(selection.id)?.media ?? []),
    ])];
  }
  const referenceMedia = referenceIds(directMedia);
  const legacyReferenceError = hasLegacyReferences && (
    legacyRead === "failed" ? "读取历史参考失败"
    : !legacyPacks ? "正在读取历史参考"
    : legacySelections.some(selection => legacyPacks.get(selection.id)?.revision !== selection.revision)
      ? "历史参考已更新或不可用，可移除后从资产重新选择"
      : ""
  );
  const firstFrame = single?.type === "video" && !!form?.referenceModes &&
    !single.params.h3 && referenceMedia.length === 1 ? referenceMedia[0] : null;
  const submittedInput=current?.run?.inputs;
  const combinedPrompt = [...incoming.map(({node, edge}) => {
    const output = linkedValue(node, edge, runs);
    return output.kind === "text" ? output.value?.trim() : node.workbench?.kind === "subject" ? node.prompt.trim() : "";
  }), single?.prompt.trim()].filter(Boolean).join("\n\n");
  const sourceChanged=current?.run?.status==='done' && submittedInput &&
    (submittedInput.prompt!==combinedPrompt || JSON.stringify(submittedInput.refs||[])!==JSON.stringify(linkedReferenceMedia) ||
     JSON.stringify(submittedInput.asset_packs||[])!==JSON.stringify(single?.asset_packs||[]) ||
     JSON.stringify(submittedInput.params)!==JSON.stringify(single?.params));
  const outputSize = single ? studio.sizes[displayParams.ratio] : null;
  const sizeOffset = displayParams.quality === 768 ? 2 : 0;
  const cropRatio = outputSize ? `${outputSize[sizeOffset]} / ${outputSize[sizeOffset + 1]}` : "16 / 9";
  const hasPrompt = Boolean(combinedPrompt);
  const pendingRuns = current?.list.filter(job=>['queued','running'].includes(job.status)) || [];
  const pendingCancellations = useRef(new Set<number>());
  const [cancellingRuns, setCancellingRuns] = useState<ReadonlySet<number>>(() => new Set());
  async function cancelRun(id: number) {
    if (pendingCancellations.current.has(id)) return;
    pendingCancellations.current.add(id);
    setCancellingRuns(new Set(pendingCancellations.current));
    try {
      await api(`/api/jobs/${id}/cancel`, {});
      notify("已取消生成，积分已退回");
      await loadRuns({ silent: true });
    } catch (error) {
      notify((error as Error).message);
      if (error instanceof ApiError && error.status === 409)
        await loadRuns({ silent: true });
    } finally {
      pendingCancellations.current.delete(id);
      setCancellingRuns(new Set(pendingCancellations.current));
    }
  }
  const pendingRun = pendingRuns.length > 0;
  const latestBatch = current?.latest?.batch;
  const visibleCandidates = latestBatch?.count === 2 ? (current?.list.filter(job=>job.batch?.uid===latestBatch.uid)||[]) : pendingRuns;
  const creditTiers = single && form?.tiers.filter(t => matches(t.when, { seconds: displayParams.seconds, ratio: displayParams.ratio, resolution: displayParams.resolution, quality: displayParams.quality, image_quality: displayParams.image_quality }));
  const creditTier=creditTiers?.length===1 ? creditTiers[0].tier : undefined;
  const nativeValues: FormValues = Object.fromEntries(Object.entries(single?.extra_params ?? {}).filter(
    (entry): entry is [string, string | number | boolean] => !entry[0].startsWith("script_") && ["number", "string", "boolean"].includes(typeof entry[1]),
  ));
  if (single?.type === "video") nativeValues.seconds = Number(nativeValues.seconds ?? single.params.seconds);
  const parentShot = single?.type === "video" && single.tail_inherited && tailParentNode(doc.value.document, single.id);
  const quoteRefs = new Set(referenceMedia.filter((id): id is string => Boolean(id)));
  if (single?.generation_mode === "first_last_frame") {
    for (const frame of [single.params.h3?.first_frame, single.params.h3?.last_frame]) if (frame) quoteRefs.add(frame);
  } else if (single?.generation_mode === "omni_ref") {
    for (const ref of single.params.h3_refs ?? []) quoteRefs.add(ref);
  }
  const parentRun = parentShot ? runsByNode.get(parentShot)?.find(run => run.kind === "video") : undefined;
  const nativeQuote = useMediaQuote(nativeMedia && single ? {
    kind: single.type, model: selectedModel, params: nativeValues, count: candidateCount,
    refs: orderedCanvasRefs([...quoteRefs],single.generation_mode === "omni_ref" ? single.reference_order : undefined),
    ...(parentShot && { canvas_tail: { project: project.id, parent: parentShot } }),
  } : null, studio.workspace_id, studio.pricing.revision, parentRun);
  const creditPrice = nativeMedia ? nativeQuote?.authorization?.max_charge : studio.pricing?.items.find(p=>p.key===selectedModel+'|'+creditTier)?.amount;
  const candidateCost = creditPrice == null ? null : nativeMedia ? String(creditPrice) : Number(creditPrice) * candidateCount;
  const availableCredits = studio.credits.exact?.available ?? String(studio.credits.available);
  const creditAvailable = candidateCost !== null && (nativeMedia
    ? creditUnits(availableCredits) >= creditUnits(String(candidateCost))
    : studio.credits.available >= Number(candidateCost));
  const flowInputError=flowModel ? referenceMedia.length<(flowModel.min_refs||0)?`请添加至少 ${flowModel.min_refs} 张参考图片`:
    referenceMedia.length>(flowModel.max_refs||0)?flowModel.max_refs?`这个模型最多接收 ${flowModel.max_refs} 张参考图片`:'这个模型不接收参考图片':
    flowModel.mode==='extend'&&!single?.params.flow_source_job?'请选择来源视频':'' : '';
  const flowSources=studio.jobs.filter(j=>j.kind==='video'&&j.status==='done'&&j.actual?.flow_media_id&&j.ratio===flowModel?.ratio);
  const h3InputError = h3Native && form && !legacyReferenceError
    ? validateCanvasH3References(
        h3Options,
        h3Frames ? [h3Options.first_frame, h3Options.last_frame].filter((k): k is string => Boolean(k)) : referenceMedia,
        h3Assets,
        displayParams.seconds,
        form.references,
      )
    : !h3Native && incoming.some(({ node, edge }) => {
        const k = linkedValue(node, edge, runs).kind;
        return k === "video" || k === "audio";
      })
      ? "当前模型仅支持图片与文本参考，请切换为 MiniMax H3 全能参考或移除音视频连线"
      : "";
  const canGenerate =
    single &&
    ["image", "video"].includes(single.type) &&
    hasPrompt &&
    !missing &&
    !flowInputError && !h3InputError && !legacyReferenceError &&
    !pendingRun &&
    !submitting && !h3Busy &&
    doc.status !== "conflict" &&
    (single.type !== "image" || currentImageEnabled) && availableModel(selectedModel) && creditAvailable;
  const generationBlock = doc.status === "conflict" ? "请先处理画布保存冲突"
    : pendingRun ? "当前节点已有生成任务"
    : submitting ? "正在提交生成…"
    : legacyReferenceError ? legacyReferenceError
    : h3Busy ? "正在处理参考素材…"
    : flowInputError ? flowInputError
    : h3InputError ? h3InputError
    : single?.type === "image" && !currentImageEnabled ? "当前空间未开放图片生成"
    : !availableModel(selectedModel) ? "当前模型暂不可用"
    : nativeMedia && nativeQuote?.error ? `节点「${single?.title || single?.id}」：${nativeQuote.error}`
    : creditPrice == null ? (nativeMedia ? "正在估价" : "当前规格尚未定价")
    : !creditAvailable ? "当前空间积分不足"
    : "";
  const generate = () => {
    if (!canGenerate) return;
    if (candidateCount === 2) {
      setCandidateError("");
      setConfirmCandidates(true);
    } else void submit();
  };
  const generateShortcut = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || event.key !== "Enter" || !(event.metaKey || event.ctrlKey))
      return;
    event.preventDefault();
    event.stopPropagation();
    generate();
  };
  const measureTopChrome = useCallback(() => {
    const root = workspaceRef.current;
    const headerEl = root?.querySelector<HTMLElement>(".canvas-header");
    if (!root || !headerEl) return;
    const switcherEl = root.querySelector<HTMLElement>(".fm-surface-switcher");
    const toolsEl = headerEl.querySelector<HTMLElement>(".global-tools");
    const headingEl = headerEl.querySelector<HTMLElement>(".project-heading");
    const rootRect = root.getBoundingClientRect();
    const headerRect = headerEl.getBoundingClientRect();
    const effectiveHeaderBottom = Math.max(
      headerRect.bottom,
      headingEl?.getBoundingClientRect().bottom ?? 0,
    );
    const swRect = switcherEl?.getBoundingClientRect();
    const resolved = resolveCanvasWorkspaceTop({
      rootTop: rootRect.top,
      headerBottom: effectiveHeaderBottom,
      switcherTop: swRect?.top ?? null,
      switcherBottom: swRect?.bottom ?? null,
      switcherHeight: swRect?.height ?? null,
    });
    setHeaderBottom((prev) =>
      prev === resolved.headerBottom ? prev : resolved.headerBottom,
    );
    const toolsBottom = toolsEl?.getBoundingClientRect().bottom ?? 0;
    const top = toolsBottom > effectiveHeaderBottom
      ? Math.max(resolved.workspaceTop, Math.ceil(toolsBottom - rootRect.top) + 6)
      : resolved.workspaceTop;
    setWorkspaceTop(top);
  }, []);
  useLayoutEffect(() => {
    measureTopChrome();
  }, [
    measureTopChrome,
    headerBottom,
    windowSize.w,
    windowSize.h,
    surface,
  ]);
  useEffect(() => {
    const root = workspaceRef.current;
    const headerEl = root?.querySelector<HTMLElement>(".canvas-header");
    const switcherEl = root?.querySelector<HTMLElement>(".fm-surface-switcher");
    if (!root || !headerEl || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(measureTopChrome);
    obs.observe(headerEl);
    if (switcherEl) obs.observe(switcherEl);
    obs.observe(root);
    return () => obs.disconnect();
  }, [measureTopChrome]);

  const downloadLocalBackup = (baseDraft: {
    title: string;
    document: Project["document"];
  }) => {
    const unsavedScripts =
      scriptWorkspaceRef.current?.exportUnsavedScripts() ?? [];
    downloadJSON(
      baseDraft.title + "-本地副本",
      buildCanvasLocalBackup(baseDraft, unsavedScripts),
    );
  };

  function confirmUploadReport(report: UploadReport, action: string, created = false) {
    return new Promise<boolean>(resolve => {
      setReportConfirmation({
        report, action, created,
        finish(proceed) {
          setReportConfirmation(null);
          resolve(proceed);
        },
      });
    });
  }

  const executeLeaveTarget = async (target: LeaveTarget, report?: UploadReport) => {
    if (target.kind === "reload") {
      scriptWorkspaceRef.current?.prepareLeave();
      doc.reload();
      return;
    }
    const namedReport = report && (target.kind !== "navigate" || target.path.startsWith("/canvas/"))
      ? { ...report, text: `「${doc.ref.current.title}」${report.text}` } : null;
    const handoff = namedReport && prepareUploadReport(initial.me.id, project.workspace, namedReport,
      target.kind === "navigate" ? target.path : undefined);
    if (namedReport && !handoff) {
      const action = target.kind === "duplicate" ? "继续复制画布" : target.kind === "create" ? "继续新建画布" : "继续切换画布";
      if (!(await confirmUploadReport(namedReport, action))) return;
    }
    let path: string;
    if (target.kind === "navigate") {
      path = target.path;
    } else {
      const route = target.kind === "create" ? "/api/canvases" : `/api/canvases/${project.id}/duplicate`;
      const created = await api<Project>(route, {});
      path = "/canvas/" + created.id;
    }
    let url = workspaceURL(path);
    if (handoff && namedReport) {
      const withReport = handoff(url);
      if (withReport) url = withReport;
      else if (!(await confirmUploadReport(namedReport, "打开已创建的画布", true))) return;
    }
    scriptWorkspaceRef.current?.prepareLeave();
    doc.leave(url);
  };

  const guardedTransition = async (target: LeaveTarget, report?: UploadReport, { save = true } = {}) => {
    if (leaveInFlight.current) return;
    leaveInFlight.current = true;
    setLeaveAction(save ? "save" : "leave");
    setMenu(null);
    try {
      report = await pendingImport.current || report;
      if (save) {
        await Promise.all([
          target.kind === "reload" ? undefined : doc.flush(),
          scriptWorkspaceRef.current?.flushAll(),
        ]);
      }
    } catch (e) {
      const canvasRetained =
        target.kind === "reload" ? true : doc.remember();
      const scriptsRetained =
        scriptWorkspaceRef.current?.rememberAll() ?? true;
      setLeaveFailure({
        target,
        report,
        message: (e as Error).message,
        retained: canvasRetained && scriptsRetained,
      });
      leaveInFlight.current = false;
      setLeaveAction(null);
      return;
    }
    setLeaveFailure(null);
    try {
      await executeLeaveTarget(target, report);
    } catch (e) {
      notify((e as Error).message, report?.details);
    } finally {
      leaveInFlight.current = false;
      setLeaveAction(null);
    }
  };

  const closeAndLeave = async (url: string) =>
    guardedTransition({ kind: "navigate", path: url });
  const openCredits = () => void closeAndLeave("/studio?settings=credits");
  const showComposer =
    single && !single.workbench && ["image", "video"].includes(single.type) && !editing && !guided;
  const showCinePanel = cinePanelNodeId !== null && cinePanelNodeId === single?.id;
  useEffect(() => {
    if (cinePanelNodeId && (!showComposer || !showCinePanel || surface !== "canvas")) {
      setCinePanelNodeId(null);
    }
  }, [cinePanelNodeId, showComposer, showCinePanel, surface]);
  const composerOpen = !guided && isCanvasComposerOpen(single, editing);
  const selectionToolbarOpen = !guided && hasCanvasSelectionToolbar(single, editing);
  const mobileMiniMap = windowSize.w <= 760 && composerOpen;
  const historyState = useMemo(
    () =>
      resolveHistoryModalState({
        runs,
        loading: runsLoading,
        loaded: runsLoaded,
        error: runsError,
      }),
    [runs, runsLoading, runsLoaded, runsError],
  );
  const panelHeight = single?.type === "text" ? textPanelHeight : mediaPanelHeight;
  const defaultViewport = useMemo(() => {
    let view = { x: 200, y: 140, zoom: 1 };
    let restored = false;
    try {
      const saved = JSON.parse(localStorage.getItem("fm-canvas-view-" + project.id) || "null");
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y) &&
          Number.isFinite(saved.zoom) && saved.zoom >= 0.15 && saved.zoom <= 2.5) {
        view = { x: saved.x, y: saved.y, zoom: saved.zoom };
        restored = true;
        // The user may have panned to open space to continue working there.
        if (saved.screenWidth === innerWidth && saved.screenHeight === innerHeight) return view;
      }
    } catch {}
    // First visit on this device: frame the whole board instead of an
    // arbitrary origin that can leave nodes under the header or off screen.
    if (!restored)
      return firstCanvasView(doc.ref.current.document.nodes, innerWidth, innerHeight) ?? view;
    return keepCanvasInView(doc.ref.current.document.nodes, view, innerWidth, innerHeight);
  }, [project.id, doc.ref]);
  const isValidConnection = useCallback(
    (c: FlowEdge | Connection) =>
      !connectionError(
        doc.ref.current.document,
        c.source,
        c.target,
        c.sourceHandle,
        c.targetHandle,
      ),
    [doc.ref],
  );
  const onMoveStart = useCallback(() => {
    if (moveResumeTimerRef.current !== null) {
      clearTimeout(moveResumeTimerRef.current);
      moveResumeTimerRef.current = null;
    }
    canvasVideoThumbnails.pause("viewport-move");
  }, []);
  const onMoveEnd = useCallback(
    (_: unknown, vp: { x: number; y: number; zoom: number }) => {
      try {
        localStorage.setItem(
          "fm-canvas-view-" + project.id,
          JSON.stringify({ ...vp, screenWidth: innerWidth, screenHeight: innerHeight }),
        );
      } catch {}
      if (moveResumeTimerRef.current !== null) {
        clearTimeout(moveResumeTimerRef.current);
      }
      moveResumeTimerRef.current = setTimeout(() => {
        moveResumeTimerRef.current = null;
        canvasVideoThumbnails.resume("viewport-move");
      }, 180);
    },
    [project.id],
  );
  const virtualizeElements = shouldVirtualizeCanvas(
    doc.value.document.nodes.length,
    hasLoadedImage,
  );
  function commitGenerationSettings(patch: Partial<CanvasNode> & {params: Params}, clearNativeRefs = false) {
    if (!single) return;
    const id = single.id, params = patch.params;
    const supportsH3 = single.type === "video" && !!studio.model_forms[params.model]?.referenceModes;
    const nextPatch: Partial<CanvasNode> = {
      ...patch,
      params: supportsH3 && !params.h3
        ? { ...params, h3: initialVideoReferenceMode(h3Ids, !!single.asset_packs?.length) }
        : params,
      ...(!supportsH3 && single.reference_order ? { reference_order: undefined } : {}),
    };
    // Merge model/parameter changes and portable reference conversion into a single undoable step.
    doc.change(current => {
      let document: Doc = {
        ...current.document,
        nodes: current.document.nodes.map(node => node.id === id ? { ...node, ...nextPatch } : node),
      };
      if (!supportsH3 && (params.h3 || params.h3_refs?.length)) {
        document = portableReferences(document, id, h3Assets, node => resolveNode(node, runs).media);
        if (clearNativeRefs) {
          document = { ...document, nodes: document.nodes.map(node => node.id === id
            ? { ...node, params: { ...node.params, h3: null, h3_refs: [] } }
            : node) };
        }
      }
      return { ...current, document };
    });
  }
  const patchParams = (patch: Partial<Params>, flowMode?: string) => {
    if (!single) return;
    let model = patch.model ?? selectedModel;
    let params = { ...(patch.model ? single.params : displayParams), ...patch, model };
    const current = studio.model_catalog[model];
    if (current?.family) {
      model = FlowPicker.resolve(studio.model_catalog, model, availableModel, { ratio: params.ratio, seconds: params.seconds, mode: flowMode || current.mode });
      if (!model) return;
      if (studio.model_catalog[model].ratio !== single.params.ratio) params.flow_source_job = null;
    }
    const targetForm = studio.model_forms[model];
    if (targetForm && !published(model)) {
      const flow = studio.model_catalog[model]?.provider === "flow" ? studio.model_catalog[model] : null;
      const edited = Object.keys(patch).find(key => key in targetForm.fields);
      params = legacyGenerationParams(params, model, targetForm, flow, edited);
    }
    commitGenerationSettings({ params });
  };
  const updateH3 = (options: NonNullable<Params["h3"]>, ids: string[]) => {
    if (!single) return;
    const allowed = new Set(ids);
    const nextMedia = referenceIds(ids);
    doc.change(draft => ({
      ...draft,
      document: {
        ...draft.document,
        edges: draft.document.edges.filter(edge => {
          if (edge.target !== single.id) return true;
          const source = draft.document.nodes.find(node => node.id === edge.source);
          if (!source) return true;
          const {kind,value} = linkedValue(source,edge,runs);
          return kind === "text" || !value || allowed.has(value);
        }),
        nodes: draft.document.nodes.map(node => node.id === single.id ? {
          ...node,
          prompt: remapH3Prompt(node.prompt, h3Frames ? h3Ids : referenceMedia, nextMedia, h3Assets,
            options.mode === "frames" ? options : undefined),
          ...(options.mode === "reference" && { reference_order: ids.slice(0,12) }),
          params: { ...displayParams, h3: options, h3_refs: ids.filter(id => !linkedReferenceMedia.includes(id)) },
        } : node),
      },
    }));
  };
  const chooseH3Mode=(mode:'reference'|'frames')=>{
    if(!single)return;
    if(mode==='frames' && single.asset_packs?.length){notify('请先移除历史参考，再选择首尾帧');return;}
    if(mode==='reference'){
      edit(single.id,{
        generation_mode:'omni_ref',
        params:{
          ...displayParams,
          h3:{mode,video_audio:[]},
          h3_refs:[...new Set([...(single.params.h3_refs||[]),h3Options.first_frame,h3Options.last_frame].filter((k):k is string=>Boolean(k)))],
        },
      });
      setMenu(null);
      return;
    }
    const images=h3Ids.filter(k=>mediaType(h3Assets.find(a=>a.id===k))==='Picture');
    let last=images[1]||null;const a=h3Assets.find(a=>a.id===images[0]),b=h3Assets.find(a=>a.id===last);
    if(a&&b&&a.w&&a.h&&b.w&&b.h&&Math.abs(Math.log((a.w/a.h)/(b.w/b.h)))>.035)last=null;
    const options={mode,first_frame:images[0]||null,last_frame:last,video_audio:[]};
    edit(single.id,{generation_mode:'first_last_frame',prompt:remapH3Prompt(single.prompt,h3Ids,h3Ids,h3Assets,options),params:{...displayParams,h3:options}});setMenu(null);
  };
  const referenceCandidates = panel === "references" && single
    ? referenceOptions(doc.value.document, single) : [];
  const bgmRuns = useMemo(
    () => runs.filter((r) => r.canvas_node === "bgm:project"),
    [runs],
  );
  const latestBgmRun = bgmRuns[0] ?? null;
  const appliedBgmJobsRef = useRef<Set<number>>(new Set());
  const notifiedBgmFailedRef = useRef<Set<number>>(new Set());
  useEffect(() => {
    const candidate =
      latestBgmRun ??
      (pendingBgmJobId !== null
        ? (studio.jobs.find((j) => j.id === pendingBgmJobId) ?? null)
        : null);
    if (!candidate) return;
    if (BGM_ACTIVE_STATUSES.has(candidate.status)) {
      if (pendingBgmJobId !== candidate.id) setPendingBgmJobId(candidate.id);
      return;
    }
    const wasPending = pendingBgmJobId === candidate.id;
    if (wasPending) setPendingBgmJobId(null);
    if (candidate.status === "done" && candidate.result) {
      const currentDoc = doc.ref.current.document;
      if (
        currentDoc.bgm_applied_job === candidate.id ||
        appliedBgmJobsRef.current.has(candidate.id)
      ) {
        return;
      }
      appliedBgmJobsRef.current.add(candidate.id);
      doc.change((d) => ({
        ...d,
        document: {
          ...d.document,
          bgm_applied_job: candidate.id,
          bgm: {
            asset_id: candidate.result!,
            volume: d.document.bgm?.volume ?? 0.35,
            ducking: d.document.bgm?.ducking ?? true,
            loop: d.document.bgm?.loop ?? true,
          },
        },
      }));
      void doc.flush().catch(() => {});
      notify("AI 配乐已生成并自动挂载至背景音乐轨");
    } else if (
      ["failed", "cancelled"].includes(candidate.status) &&
      wasPending &&
      !notifiedBgmFailedRef.current.has(candidate.id)
    ) {
      notifiedBgmFailedRef.current.add(candidate.id);
      notify(candidate.note || "AI 配乐生成失败，请重试");
    }
  }, [latestBgmRun, pendingBgmJobId, studio.jobs, doc.change, doc.flush, doc.ref]);

  return (
    <div
      ref={workspaceRef}
      className="canvas-workspace"
      data-surface={surface}
      data-surface-returned={surfaceShown.returned || undefined}
      data-manager-open={managerInset > 0 || undefined}
      data-image-editing={fusionNode || (guided && !gradePicker && guided.tool!=="多角度" && guided.tool!=="全景") ? "" : undefined}
      data-grade-picking={gradePicker ? "" : undefined}
      data-arranging={arranging || undefined}
      data-graph-hidden={!graphVisible || undefined}
      data-composer-open={composerOpen ? "true" : "false"}
      data-selection-toolbar={selectionToolbarOpen ? "true" : "false"}
      style={
        {
          "--wb-manager-width": `${managerInset}px`,
          "--fm-header-bottom": `${headerBottom}px`,
          "--fm-workspace-top": `${workspaceTop}px`,
        } as React.CSSProperties
      }
      tabIndex={-1}
      onPointerDownCapture={e=>{
        if (gradePicker && (e.target as Element).closest(".react-flow__node")) e.stopPropagation();
      }}
      onMouseDownCapture={e=>{
        if (gradePicker && (e.target as Element).closest(".react-flow__node")) e.stopPropagation();
      }}
      onClickCapture={e=>{
        if (!gradePicker) return;
        const node=(e.target as Element).closest<HTMLElement>(".react-flow__node");
        if (node) {e.preventDefault();e.stopPropagation();endGradePick(node.dataset.id)}
      }}
      onKeyDownCapture={e=>{
        if (graphVisible && !workbenchId && !e.nativeEvent.isComposing && !e.altKey && !e.shiftKey &&
            (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" &&
            !(e.target as Element).closest('dialog,[role="dialog"],.fm-floating-agent')) {
          e.preventDefault();
          e.stopPropagation();
          void doc.flush().catch(error => notify(error.message));
          return;
        }
        if (e.key === "Escape" && !e.nativeEvent.isComposing && activeAudioEdit.current && !menu && !assistantOpen &&
            !(e.target as Element).closest('dialog,[role="dialog"],.wb-manager')) {
          e.preventDefault();
          e.stopPropagation();
          closeAudioEdit();
          return;
        }
        if (!gradePicker || !["Enter"," "].includes(e.key))return;
        const node=(e.target as Element).closest<HTMLElement>(".react-flow__node");
        if(node){e.preventDefault();e.stopPropagation();endGradePick(node.dataset.id)}
      }}
      onKeyDown={(e) => {
        const pop = (e.target as HTMLElement).closest(".cv-menu");
        if (!pop) return;
        if (e.nativeEvent.isComposing) return;
        if (["Home", "End"].includes(e.key) && (e.target as Element).matches("input,textarea")) return;
        if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
          e.preventDefault();
          e.stopPropagation();
          const buttons = Array.from(
            pop.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
          );
          const next = stepChoiceMenuFocus(
            buttons,
            buttons.indexOf(document.activeElement as HTMLButtonElement),
            e.key,
          );
          if (next >= 0) buttons[next]?.focus();
        }
        if (e.key === "Escape" && closeLayer(e.nativeEvent)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <CanvasViewportEffects
        workspaceRef={workspaceRef}
        anchorNode={downstream && sourceIds.length > 1 && selectedNodes.length > 1 ? {...boundsOf(selectedNodes), type:"group"} : (downstream && nodeById.get(downstream)) || single}
        hasDownstream={Boolean(downstream)}
        fromInput={fromInput}
        panelHeight={panelHeight}
        windowSize={windowSize}
      />
      <NodeContext.Provider value={contextValue}>
        <ReactFlow<RFNode>
          inert={!graphVisible}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          elevateNodesOnSelect={false}
          onKeyDown={(e) => {
            const target = e.target;
            if (
              hand ||
              e.key !== "Enter" ||
              !(target instanceof HTMLElement) ||
              !target.matches(".react-flow__node")
            ) return;
            const note = doc.ref.current.document.nodes.find(
              (n) => n.id === target.dataset.id,
            );
            if (note?.type !== "sticky" || note.extension) return;
            e.preventDefault();
            beginEditing(note.id);
          }}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={connect}
          isValidConnection={isValidConnection}
          onNodeDragStart={() => {
            dragging.current = true;
            doc.begin();
          }}
          onNodeDragStop={() => {
            dragging.current = false;
            doc.end();
          }}
          onSelectionDragStart={() => {
            dragging.current = true;
            doc.begin();
          }}
          onSelectionDragStop={() => {
            dragging.current = false;
            doc.end();
          }}
          onConnectEnd={(e,state)=>{
            if(state.isValid||!state.fromNode||state.toNode||!(e.target instanceof Element)||!e.target.closest(".react-flow__pane"))return;
            const pointer="changedTouches" in e?e.changedTouches[0]:e;
            setSourceIds([]);setFromInput(state.fromHandle?.type==="target");setDownstream(state.fromNode.id);setConnectPoint({x:pointer.clientX,y:pointer.clientY});
          }}
          onDoubleClick={e=>{if((e.target as Element).classList.contains("react-flow__pane")){e.preventDefault();setContext({x:e.clientX,y:e.clientY})}}}
          zoomOnDoubleClick={false}
          onPaneClick={() => {
            setSelected([]);
            setSelectedEdges([]);
            setEditing(null);
            setMenu(null);
          }}
          onNodeContextMenu={(e, n) => {
            e.preventDefault();
            if (!selected.includes(n.id)) {
              setSelected(nextContextSelection(selected, n.id));
              setSelectedEdges([]);
            }
            setContext({ x: e.clientX, y: e.clientY, node: n.id });
          }}
          onSelectionContextMenu={(e, selection) => {
            e.preventDefault();
            if (!selection.length) return;
            setContext({ x: e.clientX, y: e.clientY, node: selection[0].id });
          }}
          onPaneContextMenu={(e) => {
            e.preventDefault();
            setContext({ x: e.clientX, y: e.clientY });
          }}
          onMoveStart={onMoveStart}
          onMoveEnd={onMoveEnd}
          defaultViewport={defaultViewport}
          onDrop={(e) => {
            e.preventDefault();
            const type=e.dataTransfer.getData("application/x-fumiao-tool");
            const point=flow.screenToFlowPosition({x:e.clientX,y:e.clientY});
            const tool = insertWorkbenchTools.find(kind => kind === type);
            if (tool) addTool(tool, point);
            else if(["text","image","audio","video","sticky"].includes(type))add(type as Kind,undefined,point);
            else void uploadFiles([...e.dataTransfer.files], null, point);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }}
          style={FLOW_GRID_STYLE}
          minZoom={0.15}
          maxZoom={2.5}
          panOnDrag={hand ? true : [1, 2]}
          selectionOnDrag={!hand}
          selectionMode={SelectionMode.Partial}
          snapToGrid={snap} snapGrid={[16,16]}
          panOnScroll={scrollMode==="pan"}
          zoomOnScroll={scrollMode==="zoom"}
          zoomOnPinch
          multiSelectionKeyCode="Shift"
          panActivationKeyCode="Space"
          deleteKeyCode={null}
          colorMode={theme}
          onlyRenderVisibleElements={virtualizeElements}
          preventScrolling
          fitView={false}
          nodesDraggable={!hand && !editing}
          elementsSelectable={!hand}
          ariaLabelConfig={ARIA_LABEL_CONFIG}
        >
          {pendingAudio && nodeById.has(pendingAudio.sourceId) && <PendingAudio source={nodeById.get(pendingAudio.sourceId)!} result={pendingAudio.node} action={pendingAudio.action}/>}
          {minimap && (
            <MiniMap
              pannable
              zoomable
              position={mobileMiniMap ? "top-right" : "bottom-left"}
              nodeColor="var(--cv-map-node)"
              maskColor="var(--cv-map-mask)"
              style={
                mobileMiniMap
                  ? { width: 136, height: 92 }
                  : { bottom: 64, left: 12 }
              }
            />
          )}
        </ReactFlow>
      </NodeContext.Provider>
      {entry && single?.id === "tool-output" && !single.workbench && !imagesEnabled &&
        <div role="status" className="cv-tool-model-status">当前空间尚未启用 OpenAI 官方图片模型。可先保存创作内容，启用模型后再生成。</div>}
      <header className="canvas-header">
        <div className="project-heading">
          <a
            className="cv-brand"
            href={workspaceURL("/studio")}
            title="返回工作台"
            aria-label="返回工作台"
            onClick={(e) => {
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              void closeAndLeave("/studio");
            }}
          >
            <img src="/static/mark.svg" alt="弗淼 AIGC" />
          </a>
          <IconButton
            icon={ArrowLeft}
            label="所有画布"
            onClick={() => void closeAndLeave(canvasListPath)}
          />
          <input
            aria-label="画布名称"
            value={doc.value.title}
            maxLength={80}
            onFocus={doc.begin}
            onChange={(e) => {
              const original = titleEdit.current?.last === doc.ref.current.title
                ? titleEdit.current.original : doc.ref.current.title;
              titleEdit.current = { original, last: e.target.value };
              doc.change((d) => ({ ...d, title: e.target.value }), false);
            }}
            onBlur={() => {
              titleEdit.current = null;
              if (!doc.ref.current.title.trim())
                doc.change((d) => ({ ...d, title: "未命名画布" }), false);
              doc.end();
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                const edit = titleEdit.current;
                if (edit && edit.last === doc.ref.current.title)
                  doc.change(d => ({ ...d, title: edit.original }), false);
                e.currentTarget.blur();
              } else if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
          <span className="menu-trigger" ref={projectMenuTrigger}>
            <IconButton
              icon={ChevronDown}
              label="项目菜单"
              aria-expanded={menu === "project"}
              onClick={() => setMenu(menu === "project" ? null : "project")}
            />
          </span>
          {graphVisible && <button ref={managerTrigger} className="wb-assets-link" title="资产管理" aria-label="资产管理" aria-expanded={panel==="manager"} onClick={()=>setPanel(panel==="manager"?null:"manager")}><FolderOpen size={16}/><span>资产管理</span></button>}
          {archived && (
            <span className="canvas-archived-pill" title="已归档，仍可编辑">已归档</span>
          )}
          {nodes.length > 0 && <span className="menu-trigger wb-summary"><button type="button" className="node-count fm-number" aria-expanded={menu==="summary"} onClick={()=>setMenu(menu==="summary"?null:"summary")}>节点 {nodes.length}</button>
            {menu==="summary"&&<div className="cv-menu wb-count-menu">{Object.entries(doc.value.document.nodes.reduce<Record<string,number>>((counts,n)=>{const name=n.workbench?workbenchNames[n.workbench.kind]:names[n.type];counts[name]=(counts[name]??0)+1;return counts},{})).map(([name,n])=><div key={name}>{name}<span>{n}</span></div>)}<button onClick={()=>setMenu("info")}><Info size={15}/>查看画布信息</button></div>}</span>}
          <button
            className={
              "save-state " +
              (["error", "conflict"].includes(doc.status) ? "save-error" : "")
            }
            aria-disabled={!canSaveNow || undefined}
            tabIndex={canSaveNow ? undefined : -1}
            onClick={() => {
              if (canSaveNow)
                void doc.flush().catch((e) => notify(e.message));
            }}
            title={doc.error || (doc.status === "error" ? "点击重试保存" : "自动保存 · Ctrl / ⌘ S 立即保存")}
          >
            {doc.status === "saved" ? (
              <>
                <Check className="fm-state-change" size={13} />
                已保存
              </>
            ) : doc.status === "saving" ? (
              <>保存中</>
            ) : doc.status === "dirty" ? (
              <>待保存</>
            ) : doc.status === "conflict" ? (
              "保存冲突"
            ) : (
              "保存失败，重试"
            )}
          </button>
        </div>
        <div className="global-tools">
          {(session?.id === "cutout" || session?.id === "layers") && <div className="cv-tool-film"><button type="button"
            disabled={!toolMedia("tool-output","image") || !toolMedia("source-1-1","image")}
            title="先生成主体蒙版，然后调整选区并保存透明 PNG"
            onClick={() => setCutout({source:nodeById.get("source-1-1")!,media:toolMedia("source-1-1","image")!,
              matte:toolMedia("tool-output","image")!,layers:session.id === "layers"})}><Layers size={16}/>应用主体蒙版</button></div>}
          {session?.film && keyframes && <CreativeFilmExport session={session}
            grid={creativeGrid} gridSide={creativeGridSide} video={session.id === "video-generate" ? null : toolMedia("source-1-1", "video")}
            portrait={toolMedia("source-1-1", "image")} audio={toolMedia("source-2-1", "audio") || (speechRun?.status === "done" ? speechRun.result : null)}
            speech={speechLine ? { price:speechQuote ?? null, status:speechRun?.status,
              error:speechRun?.status === "failed" ? speechRun.note : undefined,
              key:JSON.stringify([speechLine.text,speechLine.voice_id,speechModel,studio.pricing.revision]),
              submit:async uid=>{
                await doc.flush();
                await api(`/api/canvases/${project.id}/nodes/tool-speaker/dialogue`,{uid,line_id:"speech",expected_revision:doc.revision.current,price_revision:studio.pricing.revision});
                await fetchRuns();
              }} : undefined}
            save={(file, signal) => publishWorkbenchFile(keyframes, file, signal)} />}
          {pendingRequests.length > 0 && <button type="button" className="secondary"
            onClick={() => setShowPendingBatches(true)}>待确认的提交（{pendingRequests.length}）</button>}
          <span className="wb-utility-group">
          <IconButton
            icon={Search}
            label="搜索节点"
            aria-keyshortcuts="Control+f Meta+f"
            onClick={openNodeSearch}
          />
          <IconButton
            icon={Clock}
            label="生成历史"
            onClick={() => {
              setHistoryKind("all");
              setPanelSession(n => n + 1);
              setPanel("history");
              if (runsError && !runsLoading) {
                void fetchRuns().catch(() => {});
              }
            }}
          />
          </span>
          <span className="menu-trigger wb-share-trigger">
            <button ref={shareTrigger} className="wb-share-link" title="分享画布" aria-label="分享画布" aria-expanded={menu==="share"}
              onClick={()=>{setShareCopied(false);setMenu(menu==="share"?null:"share");}}><Share2 size={16}/><span>分享</span></button>
            {menu==="share" && (() => {
              const space=studio.workspaces.find(s=>s.id===project.workspace);
              const personal=space?.kind==="personal";
              const url=new URL("/canvas/"+encodeURIComponent(project.id),location.origin);
              url.searchParams.set("workspace",String(project.workspace));
              return <section role="dialog" aria-label="分享画布" className="wb-share-panel cv-menu">
                <h2>分享画布</h2>
                <div className="wb-share-address"><input autoFocus aria-label="画布分享链接" readOnly value={url.href} onFocus={e=>e.target.select()}/>
                  <button className="primary" onClick={async e => {
                    const field = e.currentTarget.parentElement?.querySelector("input");
                    try {
                      await navigator.clipboard.writeText(url.href);
                      if (field?.isConnected) setShareCopied(true);
                    } catch {
                      if (!field?.isConnected) return;
                      field.focus();
                      field?.select();
                      notify("链接已选中，可手动复制");
                    }
                  }}>{shareCopied ? <><Check size={14} className="fm-icon-swap" /> 已复制</> : "复制链接"}</button></div>
                <strong>{personal?"仅自己可访问":"工作区成员可访问"}</strong>
                <p>{personal?"只有你可以通过此链接访问画布":"「"+(space?.name || "当前团队")+"」成员可以通过此链接协作编辑画布"}</p>
                {studio.me.role==="admin" && <button className="secondary" onClick={()=>void closeAndLeave("/studio?settings=workspaces")}>{personal?"创建团队":"管理团队空间"}</button>}
              </section>;
            })()}
          </span>
          <IconButton icon={FileText} label="AI 分镜" onClick={() => setAiStoryboard((n) => n + 1)} />
          {graphVisible && <span className="wb-account-group">
            <button type="button" className="wb-balance" aria-label={"可用积分 " + availableCredits} title="查看积分" onClick={openCredits}><span aria-hidden="true">✦</span>{availableCredits}</button>
            <button type="button" className="wb-account" aria-label="账号设置" title={studio.me.nickname || studio.me.name} onClick={()=>void closeAndLeave("/studio?settings=profile")}>
              {studio.me.avatar_url?<img src={studio.me.avatar_url} alt=""/>:<span>{(studio.me.nickname || studio.me.name).slice(0,1)}</span>}
            </button>
          </span>}
        </div>
      </header>
      <div
        className="fm-surface-switcher"
        role="tablist"
        aria-label="画布与文档"
        onKeyDown={e => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
          e.preventDefault();
          const canvas = e.key === "Home" || (e.key !== "End" && surface === "document");
          if (canvas) setSurface("canvas");
          else openScript();
          e.currentTarget.querySelectorAll("button")[canvas ? 0 : 1]?.focus();
        }}
      >
        <button
          type="button"
          role="tab"
          tabIndex={surface === "canvas" ? 0 : -1}
          aria-selected={surface === "canvas"}
          className={surface === "canvas" ? "active" : ""}
          onClick={() => setSurface("canvas")}
        >
          <LayoutGrid size={14} />
          画布
        </button>
        <button
          type="button"
          role="tab"
          tabIndex={surface === "document" ? 0 : -1}
          aria-selected={surface === "document"}
          className={surface === "document" ? "active" : ""}
          onClick={() => openScript()}
        >
          <BookOpen size={14} />
          文档
        </button>
      </div>
      {menu === "project" && (
        <div
          className="cv-menu project-menu fm-project-switcher-menu"
          ref={projectMenu}
        >
          <div className="fm-project-switcher-search">
            <Search size={14} />
            <input
              value={projectSearch}
              placeholder="搜索并切换工作区画布…"
              aria-label="搜索工作区画布"
              onChange={(e) => setProjectSearch(e.target.value)}
              onKeyDown={e => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing || !matchingProjects.length) return;
                const result = matchingProjects[0];
                if (result.id === project.id) closeProjectMenu();
                else void closeAndLeave("/canvas/" + result.id);
              }}
            />
          </div>
          {projectListLoading && <p className="project-list-state" role="status">正在读取画布…</p>}
          {projectListError && <div className="project-list-state" role="alert">{projectListError}
            <button onClick={() => setProjectListAttempt(value => value + 1)}>重新读取</button>
          </div>}
          {!projectListLoading && !projectListError && !matchingProjects.length && <p className="project-list-state" role="status">没有匹配的画布</p>}
          {matchingProjects.length > 0 && (
            <>
              <div
                className="fm-project-switcher-list"
                role="group"
                aria-label="工作区画布列表"
              >
                {matchingProjects.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={c.id === project.id ? "active" : ""}
                      aria-current={c.id === project.id ? "page" : undefined}
                      onClick={() => {
                        if (c.id === project.id) {
                          closeProjectMenu();
                          return;
                        }
                        void closeAndLeave("/canvas/" + c.id);
                      }}
                    >
                      <Layers size={14} />
                      <span>{c.title}</span>
                      {c.id === project.id ? (
                        <Check size={13} />
                      ) : (
                        <small className="fm-number">{c.count}</small>
                      )}
                    </button>
                  ))}
              </div>
              <div className="menu-divider" />
            </>
          )}
          <button onClick={() => void closeAndLeave(canvasListPath)}>
            <LayoutGrid size={16} />
            所有画布
          </button>
          <button
            onClick={() => {
              closeProjectMenu();
              void guardedTransition({ kind: "create" });
            }}
          >
            <Plus size={16} />
            新建画布
          </button>
          <button
            onClick={() => {
              closeProjectMenu();
              void guardedTransition({ kind: "duplicate" });
            }}
          >
            <Copy size={16} />
            复制画布
          </button>
          <button
            onClick={() => {
              downloadJSON(doc.value.title, doc.value);
              closeProjectMenu();
            }}
          >
            <Download size={16} />
            下载画布文档
          </button>
          <button onClick={() => setMenu("info")}>
            <Info size={16} />
            画布信息
          </button>
          {project.can_delete && (
            <button
              type="button"
              aria-busy={archivePending}
              aria-disabled={archivePending}
              onClick={() => void changeArchive()}
            >
              {archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
              {archived ? "恢复画布" : "归档画布"}
            </button>
          )}
          <div className="menu-divider" />
          <button onClick={() => closeAndLeave("/studio")}>
            <ArrowLeft size={16} />
            返回工作台
          </button>
        </div>
      )}
      <aside className="insert-toolbar" aria-label="添加节点">
        <div className="wb-rail-scroll">
          {(["text", "image", "video", "audio"] as const).map(kind => <RailButton key={kind}
            draggable onDragStart={event => dragTool(event, kind)} icon={icons[kind]}
            label={"添加" + names[kind]} caption={names[kind]} onClick={() => add(kind)}/>)}
          {insertWorkbenchTools.map(kind => <RailButton key={kind}
            draggable onDragStart={event => dragTool(event, kind)} icon={toolIcons[kind]}
            label={kind === "director" ? "3D 导演台" : workbenchNames[kind]} onClick={() => addTool(kind)}/>)}
          <RailButton icon={StickyNote} label="添加便签" caption="便签" onClick={() => add("sticky")}/>
          {(studio.canvas_nodes ?? []).map(def => <RailButton key={def.plugin + "/" + def.id}
            icon={Settings2} label={"添加" + def.title} caption={def.title}
            onClick={() => add("plugin", undefined, undefined, def)}/>)}
          <div className="menu-divider" />
          <RailButton icon={FolderOpen} label="资产库" onClick={openAssetLibrary}/>
          <RailButton
            icon={Upload}
            label="上传素材"
            caption="上传"
            disabled={progress !== null}
            onClick={() => chooseFiles(null)}
          />
        </div>
      </aside>
      <input
        ref={fileRef}
        type="file"
        accept={IMAGE_ACCEPT+",video/*,audio/*"}
        multiple
        hidden
        onChange={(e) => {
          const target = fileTarget.current;
          fileTarget.current = null;
          void uploadFiles([...(e.target.files || [])], target);
        }}
      />
      {!nodes.length && (
        <div className="canvas-empty">
          <p>从一个节点开始</p>
          <div>
            <button onClick={() => add("text")}>
              <Type size={18} />
              文本
            </button>
            <button onClick={() => add("image")}>
              <ImageIcon size={18} />
              图片
            </button>
            <button onClick={() => add("video")}>
              <SquarePlay size={18} />
              视频
            </button>
          </div>
        </div>
      )}
      {single && !editing && !guided && !fusionNode && audioEdit?.tool !== "变速" && (
        <div className="selection-toolbar" ref={measureToolbar} role="toolbar" aria-label="节点操作" data-finished={finishedKind||undefined} data-media-tools={current?.media ? "" : undefined} style={TOOLBAR_POSITION_STYLE}>
          {finishedKind&&<FinishedMediaTools kind={finishedKind} menu={menu} toggle={setMenu} splitGrid={(rows,cols)=>{void splitImageGrid(rows,cols)}}
            unavailable={unavailableFinished} act={label=>{void finishedAction(label).catch(e=>notify((e as Error).message))}}/>}
          {/* Finished media keeps the same delete as every other node (undo brings it back). */}
          {finishedKind&&<IconButton icon={Trash2} label="删除节点" onClick={removeSelected} />}
          {!finishedKind&&<>
          <IconButton
            icon={Copy}
            label="复制副本"
            onClick={() => paste(true)}
          />
          <IconButton
            icon={Maximize}
            label="聚焦节点"
            onClick={() => focusNodes([single.id])}
          />
          {single.workbench&&<IconButton icon={toolIcons[single.workbench.kind]} label={"打开"+workbenchNames[single.workbench.kind]} onClick={()=>setWorkbenchId(single.id)}/>}
          </>}
          {scriptSourceJump(single) && (
            <IconButton
              icon={BookOpen}
              label="查看源剧本"
              onClick={() => {
                const request = scriptSourceJump(single);
                if (request) openScript(request);
              }}
            />
          )}
          {!finishedKind&&<><span className="menu-trigger">
            <IconButton
              icon={Palette}
              label="颜色标签"
              onClick={() => setMenu(menu === "colors" ? null : "colors")}
            />
          </span>
          {canDownloadSelected && (
            <IconButton icon={Download} label="下载" onClick={downloadNodes} />
          )}
          <IconButton icon={Trash2} label="删除节点" onClick={removeSelected} /></>}
          {single.type === "image" && current?.media && shots.length > 0 && (
            <IconButton icon={Link2} label="应用参考图到镜头" onClick={() => openSharedReference(single.id)} />
          )}
          {completedVersions.length > 0 && (
              <span className="menu-trigger">
                <button
                  className="version-button"
                  onClick={() =>
                    setMenu(menu === "versions" ? null : "versions")
                  }
                >
                  {single.active_job ? "已采用" : "版本"} <ChevronDown size={14} />
                </button>
              </span>
            )}
          {menu === "colors" && (
            <div className="cv-menu color-menu">
              {colors.map((color, i) => (
                <button
                  key={color}
                  className={"color-choice " + color}
                  aria-label={colorNames[i]}
                  title={colorNames[i]}
                  aria-pressed={color==="none" ? activeColors.length===0 : activeColors.includes(color)}
                  onClick={() => {
                    const tags=color==="none" ? [] : activeColors.includes(color) ? activeColors.filter(c=>c!==color) : [...activeColors,color];
                    edit(single.id,{tags,color:tags[0]??"none"});
                  }}
                >
                  {(color==="none" ? activeColors.length===0 : activeColors.includes(color)) && <Check size={15} />}
                </button>
              ))}
            </div>
          )}
          {menu === "versions" && (
            <div className="cv-menu versions-menu">
              <button
                onClick={() => {
                  edit(single.id, { active_job: null, use_media: false });
                  setMenu(null);
                }}
              >
                跟随最新版本{!single.active_job && !single.use_media && <Check size={14} />}
              </button>
              {single.type === "video" && completedVersions.length > 1 && (
                <button onClick={() => { setCompareNode(single.id); setMenu(null); }}>
                  <Columns2 size={16} /> 并排对比
                </button>
              )}
              {completedVersions.map((j) => (
                  <button
                    key={j.id}
                    onClick={() => {
                      edit(single.id, { active_job: j.id, use_media: false });
                      setMenu(null);
                    }}
                  >
                    {single.active_job === j.id ? "版本" : "采用"} #{j.id}{" "}
                    <span>
                      {new Date(j.created * 1000).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    {single.active_job === j.id && <>已采用 <Check size={14} /></>}
                  </button>
                ))}
            </div>
          )}
        </div>
      )}
      {selectedNodes.length > 1 && <SelectionOverlay nodes={selectedNodes} tag={() => setMenu("multi-tags")}
        canConnect={selectedNodes.every(n => !["sticky","group","plugin"].includes(n.type))}
        connect={() => {setFromInput(false);setConnectPoint(null);setSourceIds(selectedNodes.map(n=>n.id));setDownstream(selectedNodes[0].id);}}>
        <div className="multi-toolbar" role="toolbar" aria-label="多选批量操作">
          <span className="wb-selection-count" aria-label={`已选 ${selectedNodes.length} 个节点`}>{selectedNodes.length} 节点</span>
          <button disabled={selectedNodes.some(n=>n.type==="group")} onClick={() => createGroupFromSelection(true)}><Images size={15}/>堆叠</button>
          <button className="menu-trigger" aria-expanded={menu==="multi-group"} onClick={() => setMenu(menu==="multi-group"?null:"multi-group")}><Layers size={15}/>编组<ChevronDown size={12}/></button>
          <button className="menu-trigger" aria-expanded={menu==="multi-layout"} onClick={() => setMenu(menu==="multi-layout"?null:"multi-layout")}><LayoutGrid size={15}/>布局<ChevronDown size={12}/></button>
          <IconButton icon={Download} label="批量下载" disabled={!canDownloadSelected} onClick={downloadNodes}/>
          <span className="menu-trigger"><IconButton icon={Ellipsis} label="更多选区操作" aria-expanded={menu==="multi-more"} onClick={() => setMenu(menu==="multi-more"?null:"multi-more")}/></span>
          {menu==="multi-group" && <div className="cv-menu wb-multi-menu"><button disabled={selectedNodes.filter(n=>n.type!=="group").length<2} onClick={() => createGroupFromSelection()}><Layers size={15}/>建工作流组<span aria-hidden="true">{keyHint("⌘G","Ctrl+G")}</span></button></div>}
          {menu==="multi-layout" && <div className="cv-menu wb-multi-menu">{(Object.keys(layouts) as Layout[]).map(key=><button key={key} disabled={(key==="across"||key==="down")&&selectedNodes.length<3} onClick={()=>arrange(key)}>{layouts[key]}</button>)}</div>}
          {menu==="multi-tags" && <div className="cv-menu wb-multi-menu wb-tag-menu">{colors.map((c,i)=><button key={c} title={colorNames[i]} aria-label={colorNames[i]} className={"color-choice "+c} onClick={()=>{
            const tagsOf=(n:CanvasNode)=>n.tags??(n.color==="none"?[]:[n.color]);
            const remove=selectedNodes.every(n=>tagsOf(n).includes(c));
            doc.change(d=>({...d,document:{...d.document,nodes:d.document.nodes.map(n=>{
              if(!selectedSet.has(n.id))return n;
              const tags=c==="none"?[]:remove?tagsOf(n).filter(t=>t!==c):[...new Set([...tagsOf(n),c])];
              return {...n,tags,color:tags[0]??"none"};
            })}}));
          }}/>)}</div>}
          {menu==="multi-more" && <div className="cv-menu wb-multi-menu">
            <button onClick={()=>{setMenu(null);addTool("timeline",undefined,selectedNodes);}}><Film size={15}/>编辑素材</button>
            <button onClick={()=>{setMenu(null);paste(true);}}><Copy size={15}/>复制副本</button>
            <button onClick={()=>{setMenu(null);chooseDestination();}}><FolderOpen size={15}/>保存到其他画布</button>
            <button onClick={()=>{setMenu(null);void doc.flush().then(()=>setPrecheckTarget({
              nodeIds:selected,title:`多选批量预检 (${selected.length} 节点)`,stages:["image","video","narration","dialogue"],
            })).catch(e=>notify(e.message));}}><Play size={15}/>预检并批量生成</button>
            <button onClick={removeSelected}><Trash2 size={15}/>删除所选节点</button>
          </div>}
        </div>
      </SelectionOverlay>}
      {audioEdit && activeAudioEdit.current === audioEdit && <div className="wb-audio-edit-anchor" data-speed={audioEdit.tool === "变速" || undefined}><AudioEditControls key={audioEdit.source.id + audioEdit.media + audioEdit.tool} media={audioEdit.media} title={audioEdit.source.title} tool={audioEdit.tool} onRate={setAudioPreviewRate} publish={publishAudioEdit} onCancel={closeAudioEdit}/></div>}
      {single?.type==="audio"&&!editing&&!current?.media&&<AudioComposer key={single.id} node={single} studio={studio} project={project.id} linkedText={incoming.flatMap(({node,edge})=>{const output=linkedValue(node,edge,runs);return output.kind==="text" && output.value ? [output.value] : []})} run={current?.latest} edit={p=>edit(single.id,p)} editVersion={doc.editVersion} revision={doc.revision} flush={doc.flush} refresh={fetchRuns} pick={()=>contextValue.selectMedia(single.id)} style={COMPOSER_POSITION_STYLE}/>}
      {single?.extension && (
        <section className="node-composer plugin-node-form" style={COMPOSER_POSITION_STYLE} aria-label={single.title + "参数"}>
          <PluginNodeForm extension={single.extension}
            available={!!studio.canvas_nodes?.some(n => n.id === single.extension!.definition.id && n.plugin === single.extension!.definition.plugin && n.version === single.extension!.definition.version)}
            busy={!!submitting}
            change={values => edit(single.id,{extension:{...single.extension!,values}})}
            run={() => void executePlugin(single.id)}/>
        </section>
      )}
      {showComposer && (
        <section
          className={"node-composer"+(expandedComposer?" wb-expanded-composer":"")}
          ref={mediaPanelRef}
          style={COMPOSER_POSITION_STYLE}
          aria-label={single.type === "image" ? "图片生成器" : "视频生成器"}
        >
          <button className="wb-expand-generator" aria-label={expandedComposer?"收起生成器":"展开生成器"} onClick={()=>setExpandedComposer(!expandedComposer)}><Maximize size={14}/></button>
          {inputChips.length > 0 && (
            <div className="reference-list">
              {inputChips.map(({ node, edge, output }, index) => {
                const Icon = icons[node.type];
                return (
                  <div
                    className="reference-chip" draggable tabIndex={0}
                    onDragStart={e=>{refDrag.current=edge.id;e.dataTransfer.setData("application/x-canvas-edge",edge.id);e.dataTransfer.effectAllowed="move"}}
                    onDragEnd={()=>{refDrag.current=null}}
                    onDragOver={e=>{if(refDrag.current)e.preventDefault()}}
                    onDrop={e=>{if(refDrag.current){e.preventDefault();e.stopPropagation();moveIncoming(refDrag.current,edge.id);refDrag.current=null}}}
                    onKeyDown={e=>{if(e.shiftKey && (e.key==="ArrowRight" || e.key==="ArrowLeft")){e.preventDefault();e.stopPropagation();const to=inputChips[index+(e.key==="ArrowRight"?1:-1)];if(to)moveIncoming(edge.id,to.edge.id)}}}
                    key={edge.id}
                    title={output.value ? node.title : node.title + " · 节点内容为空"}
                  >
                    {output.value && output.kind === "image" ? (
                      <img src={mediaURL(output.value)} alt={node.title} />
                    ) : output.value && output.kind === "video" ? (
                      <VideoThumb mediaId={output.value} alt={node.title} />
                    ) : <Icon size={17} />}
                    <span>{output.value ? node.title : node.title + " · 节点内容为空"}</span>
                    <div className="reference-actions">
                      {index > 0 && (
                        <IconButton
                          icon={ChevronLeft}
                          label={"前移 " + node.title}
                          onClick={()=>moveIncoming(edge.id,inputChips[index-1].edge.id)}
                        />
                      )}
                      <IconButton
                        icon={X}
                        label={"移除引用 " + node.title}
                        onClick={() =>
                          doc.change((d) => ({
                            ...d,
                            document: {
                              ...d.document,
                              edges: d.document.edges.filter(
                                (e) => e.id !== edge.id,
                              ),
                            },
                          }))
                        }
                      />
                    </div>
                  </div>
                );
              })}
              {!h3Native && <button
                className="add-reference"
                aria-label="添加引用"
                onClick={() => setPanel("references")}
              >
                <Plus size={17} />
              </button>}
              {firstFrame && (
                <button className="crop-trigger" onClick={() => setShowCrop(true)}>首帧裁切</button>
              )}
            </div>
          )}
          {legacySelections.length > 0 && (
            <div className="reference-list" aria-label="历史参考">
              {legacySelections.map((selection, index) => {
                const saved = legacyPacks?.get(selection.id);
                const name = saved?.name || selection.name || `第 ${index + 1} 组`;
                return (
                  <div className="reference-chip" key={selection.id} title={name}>
                    {saved?.media[0] && <img src={mediaURL(saved.media[0])} alt="" />}
                    <span>{name}</span>
                    <IconButton icon={X} label={`移除历史参考 ${name}`} onClick={() => {
                      const remaining = legacySelections.filter(item => item.id !== selection.id);
                      edit(single.id, {
                        asset_packs: remaining,
                        ...(saved && { prompt: remapH3Prompt(single.prompt, referenceMedia, referenceIds(directMedia, remaining), h3Assets) }),
                      });
                    }} />
                  </div>
                );
              })}
            </div>
          )}
          {h3Native&&<H3Inputs key={single.id} options={h3Options} ids={h3Ids} assets={h3Assets} onChange={updateH3} onAsset={a=>setStudio(s=>({...s,assets:[{...a,owner:s.me.id},...s.assets]}))} onMention={token=>edit(single.id,{prompt:single.prompt+token+' '})} onBusy={setH3Busy}/>}
          {(() => {
            const effectiveGenMode = resolveEffectiveGenerationMode(
              single,
              h3Native,
              h3Frames,
            );
            const activeCineCount = countActiveCinematography(
              single.cinematography,
            );
            const genModeIcon =
              effectiveGenMode === "grid_preview"
                ? LayoutGrid
                : effectiveGenMode === "omni_ref"
                  ? Link2
                  : effectiveGenMode === "first_last_frame"
                    ? Film
                    : ImageIcon;
            return (
              <div className="fm-composer-wave3-bar">
                <OptionSelect
                  ariaLabel="分镜生成链路"
                  icon={genModeIcon}
                  value={effectiveGenMode}
                  active={effectiveGenMode === "grid_preview"}
                  disabled={h3Busy}
                  options={GENERATION_MODE_OPTIONS}
                  onChange={(mode) => {
                    if (h3Native && mode === "omni_ref") {
                      chooseH3Mode("reference");
                      return;
                    }
                    if (h3Native && mode === "first_last_frame") {
                      chooseH3Mode("frames");
                      return;
                    }
                    edit(single.id, {
                      generation_mode: mode,
                      ...(mode === "grid_preview"
                        ? { grid_layout: single.grid_layout ?? "3x3" }
                        : {}),
                    });
                  }}
                />
                {effectiveGenMode === "grid_preview" && (
                  <SegmentedOptions
                    ariaLabel="宫格规格"
                    value={single.grid_layout ?? "3x3"}
                    options={GRID_LAYOUT_OPTIONS}
                    onChange={(layout) =>
                      edit(single.id, { grid_layout: layout })
                    }
                  />
                )}
                <button
                  type="button"
                  className={
                    "fm-ui-chip" +
                    (showCinePanel || activeCineCount > 0 ? " active" : "")
                  }
                  aria-haspopup="dialog"
                  aria-expanded={showCinePanel}
                  onClick={(event) => {
                    event.currentTarget.focus({ preventScroll: true });
                    setCinePanelNodeId(single.id);
                  }}
                >
                  <Clapperboard size={14} />
                  <span>导演参数</span>
                  {activeCineCount > 0 && (
                    <span className="fm-chip-badge">{activeCineCount}</span>
                  )}
                  <ChevronDown size={13} className="fm-ui-chevron" />
                </button>
                {single.type === "image" && current?.media && (
                  <button
                    type="button"
                    className="fm-ui-chip"
                    onClick={() =>
                      setGridCropTarget({
                        nodeId: single.id,
                        mediaId: current.media!,
                        layout: single.grid_layout ?? "3x3",
                      })
                    }
                  >
                    <Crop size={14} />
                    <span>宫格裁切</span>
                  </button>
                )}
              </div>
            );
          })()}
          {showCinePanel && (
            <CinematographyPanel
              key={single.id}
              value={single.cinematography}
              onChange={(cinematography) => edit(single.id, { cinematography })}
              onClose={() => setCinePanelNodeId(null)}
            />
          )}
          {h3Native?<H3Prompt
            value={single.prompt}
            ids={h3Frames ? h3Ids : referenceMedia}
            assets={h3Assets}
            frames={h3Frames}
            onChange={prompt=>edit(single.id,{prompt},false)}
            onFocus={doc.begin}
            onBlur={doc.end}
            onKeyDown={generateShortcut}
          />:<ReferencePromptInput
            value={single.prompt}
            refImages={referenceMedia}
            placeholder={`描述你想生成的${single.type === "image" ? "图片" : "视频"}，键入 @ 引用参考图`}
            onFocus={doc.begin}
            onChange={(prompt) => edit(single.id, { prompt }, false)}
            onBlur={doc.end}
            onKeyDown={generateShortcut}
          />}
          {flowModel?.mode==='extend'&&<label className="cv-flow-source">来源视频<select aria-label="画布续写来源视频" value={single.params.flow_source_job||''} onChange={e=>patchParams({flow_source_job:Number(e.target.value)||null})}><option value="">请选择已完成的 Flow 视频</option>{flowSources.map(j=><option key={j.id} value={j.id}>#{j.id} · {j.prompt.slice(0,42)}</option>)}</select></label>}
          {/* The composer message below already carries the hint when it blocks generation. */}
          {(flowInputError||h3InputError)&&(flowInputError||h3InputError)!==generationBlock&&<p className="cv-flow-hint" role="status">{flowInputError||h3InputError}</p>}
          {nativeMedia && form && <div className="fm-dynamic-form-fields" role="group" aria-label="模型专属参数">
            <ParameterFields form={form} keepHistorical values={nativeValues} change={values => {
              const { seconds, ...options } = values;
              const metadata = Object.fromEntries(Object.entries(single.extra_params ?? {}).filter(([k]) => k.startsWith("script_")));
              commitGenerationSettings({ extra_params: { ...metadata, ...options }, params: { ...displayParams, ...(typeof seconds === "number" && { seconds }) } });
            }} />
          </div>}
          {!nativeMedia && (customFormFields.length > 0 || formConstraints?.references.reason) && (
            <div className="fm-dynamic-form-fields" role="group" aria-label="模型专属参数">
              {customFormFields.map(([key, field]) => {
                const state = formConstraints?.fields[key];
                if (state && !state.visible) return null;
                const currentVal = single.extra_params?.[key] ?? field.default ?? "";
                const updateExtra = (nextVal: string | number | boolean) =>
                  commitGenerationSettings({
                    params: displayParams, extra_params: { ...(single.extra_params ?? {}), [key]: nextVal },
                  });
                const fieldTitle = field.title || key;
                if (field.type === "boolean") {
                  return (
                    <label key={key} className="fm-dynamic-field-check" title={state?.disabledReason}>
                      <input
                        type="checkbox"
                        aria-label={fieldTitle}
                        disabled={Boolean(state?.disabled)}
                        checked={Boolean(currentVal)}
                        onChange={(e) => updateExtra(e.target.checked)}
                      />
                      <span>{fieldTitle}</span>
                    </label>
                  );
                }
                if (field.enum?.length) {
                  return (
                    <label key={key} className="fm-dynamic-field" title={state?.disabledReason}>
                      <span>{fieldTitle}</span>
                      <select
                        aria-label={fieldTitle}
                        disabled={Boolean(state?.disabled)}
                        value={String(currentVal)}
                        onChange={(e) => {
                          const raw = e.target.value;
                          const matched = field.enum!.find((opt) => String(opt) === raw);
                          updateExtra(matched !== undefined ? matched : raw);
                        }}
                      >
                        {field.enum.map((opt) => {
                          const optReason =
                            state?.disabledOptions[JSON.stringify(opt)] ??
                            state?.incompatibleOptions[JSON.stringify(opt)];
                          return (
                            <option
                              key={String(opt)}
                              value={String(opt)}
                              disabled={Boolean(optReason)}
                            >
                              {field.optionLabels?.[String(opt)] ?? String(opt)}
                            </option>
                          );
                        })}
                      </select>
                    </label>
                  );
                }
                if (field.type === "number" || field.type === "integer") {
                  return (
                    <label key={key} className="fm-dynamic-field" title={state?.disabledReason}>
                      <span>{fieldTitle}</span>
                      <input
                        type="number"
                        aria-label={fieldTitle}
                        disabled={Boolean(state?.disabled)}
                        min={field.minimum}
                        max={field.maximum}
                        step={field.type === "integer" ? 1 : 0.1}
                        value={currentVal === "" ? "" : Number(currentVal)}
                        onChange={(e) => {
                          const num = Number(e.target.value);
                          if (Number.isFinite(num)) {
                            updateExtra(field.type === "integer" ? Math.round(num) : num);
                          }
                        }}
                      />
                    </label>
                  );
                }
                return (
                  <label key={key} className="fm-dynamic-field" title={state?.disabledReason}>
                    <span>{fieldTitle}</span>
                    <input
                      type="text"
                      aria-label={fieldTitle}
                      disabled={Boolean(state?.disabled)}
                      maxLength={field.maxLength}
                      value={String(currentVal)}
                      onChange={(e) => updateExtra(e.target.value)}
                    />
                  </label>
                );
              })}
              {formConstraints?.references.reason && (
                <small className="fm-dynamic-ref-hint" role="status">
                  参考图槽位 ({formConstraints.references.min}–{formConstraints.references.max})：{formConstraints.references.reason}
                </small>
              )}
            </div>
          )}
          <div className="composer-bottom">
            <div className="parameter-wrap menu-trigger composer-model" onKeyDown={modelKeys}>
              <button ref={modelButtonRef} className={"parameter" + (!availableModel(selectedModel) ? " model-unavailable" : "")} disabled={!selectedModel} aria-label="选择模型" aria-haspopup="listbox" aria-controls="canvas-model-options" aria-expanded={menu === "model"} onClick={() => menu === "model" ? closeModelMenu() : setMenu("model")}>
                <span title={FlowPicker.label(studio.model_catalog, selectedModel)}>{selectedModel ? FlowPicker.label(studio.model_catalog, selectedModel) : "无模型"}</span><ChevronDown size={13}/>
              </button>
              {menu === "model" && <div ref={modelMenuRef} id="canvas-model-options" className="cv-menu duration-menu model-menu" role="listbox" aria-label="选择模型">{modelChoices.length>12&&<input className="cv-model-search" aria-label="搜索画布模型" placeholder="搜索模型" value={modelSearch} onChange={e=>setModelSearch(e.target.value)} onKeyDown={e => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  modelMenuRef.current?.querySelector<HTMLButtonElement>('[role="option"]')?.click();
                }
              }}/>} {!matchingModels.length && <p className="empty" role="status">没有匹配的模型</p>}{matchingModels.map(([value,label]) => <button key={value} role="option" aria-selected={FlowPicker.sameFamily(studio.model_catalog,selectedModel,value)} tabIndex={FlowPicker.sameFamily(studio.model_catalog,selectedModel,value) ? 0 : -1} onClick={() => {
                const nextForm = studio.model_forms[value];
                if (value === single.params.model && nativeMedia) { closeModelMenu(); return; }
                if (published(value)) {
                  const { seconds, ...options } = normalizeForm(nextForm, value === selectedModel ? nativeValues : {});
                  const metadata = Object.fromEntries(Object.entries(single.extra_params ?? {}).filter(([k]) => k.startsWith("script_")));
                  commitGenerationSettings({ params: { ...single.params, model: value, seconds: Number(seconds ?? single.params.seconds), flow_source_job: null }, extra_params: { ...metadata, ...options } }, true);
                  setModelSearch(""); closeModelMenu(); return;
                }
                const spec = studio.model_catalog[value];
                patchParams(spec?.provider === "flow" ? { model: value, ratio: spec.ratio!, seconds: spec.seconds!, flow_source_job: null } : { model: value });
                setModelSearch(""); closeModelMenu();
              }}>{label}{FlowPicker.sameFamily(studio.model_catalog,selectedModel,value) && <Check size={14}/>}</button>)}</div>}
            </div>
            <div className="composer-options">
              {!nativeMedia && <div className="parameter-wrap menu-trigger">
                <button
                  className={"parameter " + (flowModel&&!flowParameters ? "fixed-parameter " : "") + (menu === "format" ? "active" : "")}
                  disabled={Boolean(flowModel&&!flowParameters)}
                  aria-label={flowParameters?'选择生成方式和比例':'选择比例和分辨率'}
                  onClick={() => setMenu(menu === "format" ? null : "format")}
                >
                  <Square size={14} />
                  {h3Frames&&referenceMedia.length?"自动":displayParams.ratio}
                  <span>
                    {flowModel ? flowModel.resolution : muse ? "原生" : single.type === "image"
                      ? displayParams.resolution
                      : displayParams.quality + "P"}
                  </span>
                </button>
                {menu === "format" && (
                  <div className="cv-menu parameter-menu">
                    {flowParameters&&flowParameters.modes.length>1&&<><span className="menu-label">生成方式</span><div className="resolution-options" role="group" aria-label="生成方式">{flowParameters.modes.map(mode=><button key={mode} className={flowModel?.mode===mode?'active':''} onClick={()=>patchParams({},mode)}>{FlowPicker.modeLabels[mode]}</button>)}</div></>}
                    <span className="menu-label">选择比例</span>
                    <div className="ratio-options">
                      {(flowParameters?.ratios ?? fields?.ratio?.enum?.map(String) ?? []).map((r) => {
                        const ratioDisabledReason = formConstraints?.fields.ratio?.disabledOptions[JSON.stringify(r)];
                        return (
                        <button
                          key={r}
                          disabled={(h3Frames&&referenceMedia.length>0) || Boolean(ratioDisabledReason)}
                          title={ratioDisabledReason}
                          className={displayParams.ratio === r ? "active" : ""}
                          onClick={() => patchParams({ ratio: r })}
                        >
                          <span
                            className="ratio-icon"
                            style={{ aspectRatio: r.replace(":", "/") }}
                          />
                          {r}
                        </button>
                        );
                      })}
                    </div>
                    {!muse && !flowModel && <><span className="menu-label">选择分辨率</span>
                    <div className="resolution-options">
                      {((single.type === "image" ? fields?.resolution : fields?.quality)?.enum ?? []).map(
                        (v) => {
                          const resField = single.type === "image" ? "resolution" : "quality";
                          const resDisabledReason = formConstraints?.fields[resField]?.disabledOptions[JSON.stringify(v)];
                          return (
                          <button
                            key={String(v)}
                            disabled={Boolean(resDisabledReason)}
                            title={resDisabledReason}
                            className={
                              (single.type === "image"
                                ? displayParams.resolution
                                : displayParams.quality) === v
                                ? "active"
                                : ""
                            }
                            onClick={() =>
                              patchParams(
                                single.type === "image"
                                  ? { resolution: v as "1K" | "2K" }
                                  : { quality: v as 480 | 768 },
                              )
                            }
                          >
                            {v}
                            {single.type === "video" ? "P" : ""}
                          </button>
                          );
                        },
                      )}
                    </div></>}
                  </div>
                )}
              </div>}
              {!nativeMedia && !((muse || flowModel) && single.type === 'image') && <div className="parameter-wrap menu-trigger">
                <button
                  className="parameter fm-choice-trigger"
                  disabled={Boolean(flowModel&&!flowParameters)}
                  aria-label={single.type === "image" ? "图片质量" : "视频时长"}
                  aria-expanded={menu === "duration"}
                  data-choice-direction="up"
                  onKeyDown={(event) => openComposerChoiceFromKeyboard(event, "duration")}
                  onClick={(event) => toggleComposerChoice(event, "duration")}
                >
                  {single.type === "image" ? (
                    <Settings2 size={15} />
                  ) : (
                    <Clock size={15} />
                  )}
                  <span>
                    {single.type === "image"
                      ? { low: "草稿", medium: "标准", high: "高清" }[
                          displayParams.image_quality
                        ]
                      : displayParams.seconds + "s"}
                  </span>
                  <ChevronDown size={13} className="fm-choice-chevron" />
                </button>
                {menu === "duration" && (
                  <div
                    ref={mountComposerChoice}
                    className="cv-menu duration-menu fm-choice-menu"
                    role="group"
                    aria-label={single.type === "image" ? "图片质量" : "视频时长"}
                    tabIndex={-1}
                  >
                    {(single.type === "image"
                      ? fields?.image_quality?.enum ?? []
                      : flowParameters?.seconds ?? fields?.seconds?.enum ?? []
                    ).map((v) => {
                      const durField = single.type === "image" ? "image_quality" : "seconds";
                      const durDisabledReason = formConstraints?.fields[durField]?.disabledOptions[JSON.stringify(v)];
                      const selected = displayParams[durField] === v;
                      return (
                      <button
                        key={String(v)}
                        aria-pressed={selected}
                        disabled={Boolean(durDisabledReason)}
                        title={durDisabledReason}
                        onClick={(event) => {
                          patchParams(
                            single.type === "image"
                              ? { image_quality: v as "low" | "medium" | "high" }
                              : { seconds: v as 5 | 6 | 8 | 10 | 15 },
                          );
                          restoreChoiceMenuTriggerFocus(event.currentTarget);
                          setMenu(null);
                        }}
                      >
                        <span>{single.type === "image"
                          ? { low: "草稿", medium: "标准", high: "高清" }[
                              v as "low"
                            ]
                          : v + "s"}</span>
                        {selected && <Check size={14} aria-hidden="true" />}
                      </button>
                      );
                    })}
                  </div>
                )}
              </div>}
              <IconButton
                icon={AtSign}
                label="引用画布节点"
                onClick={() => setPanel("references")}
              />
              {single.type === "video" && !!form?.fastSteps && (
                <div className="parameter-wrap menu-trigger">
                  <IconButton
                    icon={Settings2}
                    label="更多设置"
                    onClick={() =>
                      setMenu(menu === "advanced" ? null : "advanced")
                    }
                  />
                  {menu === "advanced" && (
                    <div className="cv-menu seed-menu">
                      <div className="advanced-mode-row">
                        <span>快速模式</span>
                        <button type="button" role="switch" aria-label="快速模式" aria-checked={Boolean(displayParams.fast_mode)} className="cv-fast-switch"
                          onClick={()=>patchParams({fast_mode:!displayParams.fast_mode})}><span aria-hidden="true" /></button>
                      </div>
                      {!displayParams.fast_mode && <div>
                      <div className="sampling-label">采样步数</div>
                      <div className="sampling-options" role="radiogroup" aria-label="采样步数">
                        {stepsOptions.map(steps=>(
                          <button key={steps} type="button" role="radio" aria-checked={(displayParams.sampling_steps ?? 20)===steps}
                            tabIndex={(displayParams.sampling_steps ?? 20)===steps?0:-1}
                            onClick={()=>patchParams({sampling_steps:steps})}
                            onKeyDown={event=>{
                              if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
                              event.preventDefault();event.stopPropagation();
                              const options=stepsOptions;const direction=['ArrowLeft','ArrowUp'].includes(event.key)?-1:1;
                              const next=(options.indexOf(steps)+direction+options.length)%options.length;patchParams({sampling_steps:options[next]});
                              (event.currentTarget.parentElement?.children[next] as HTMLElement)?.focus();
                            }}>{steps}</button>
                        ))}
                      </div>
                      </div>}
                      <input
                        type="number"
                        aria-label="随机种子"
                        min={0}
                        max={Number.MAX_SAFE_INTEGER}
                        placeholder="随机种子（留空随机）"
                        value={displayParams.seed ?? ""}
                        onChange={(e) => {
                          const n =
                            e.target.value === "" ? null : Number(e.target.value);
                          if (n === null || (Number.isSafeInteger(n) && n >= 0))
                            patchParams({ seed: n });
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
              <div className="parameter-wrap menu-trigger">
                <button className={'parameter fm-choice-trigger fm-choice-trigger-count ' + (menu === 'candidates' ? 'active' : '')}
                  aria-label="候选数量" aria-expanded={menu === 'candidates'}
                  data-choice-direction="up"
                  onKeyDown={(event) => openComposerChoiceFromKeyboard(event, "candidates")}
                  onClick={(event) => toggleComposerChoice(event, "candidates")}>{candidateCount} 个<ChevronDown size={13} className="fm-choice-chevron" /></button>
                {menu === 'candidates' && <div ref={mountComposerChoice} className="cv-menu duration-menu candidate-menu fm-choice-menu" role="group" aria-label="候选数量" tabIndex={-1}>
                  {([1, 2] as const).map(count => <button key={count} aria-pressed={candidateCount === count}
                    onClick={(event) => {setCandidateCount(count); restoreChoiceMenuTriggerFocus(event.currentTarget); setMenu(null);}}><span>{count} 个候选</span>{candidateCount === count && <Check size={16} aria-hidden="true" />}</button>)}
                </div>}
              </div>
            </div>
            <span className="canvas-credit" aria-label={!selectedModel?'':creditPrice==null?(nativeMedia?'待估价':'未定价'):`${candidateCost} 积分${creditAvailable?'':'，余额不足'}`} title={`当前空间可用 ${availableCredits} 积分${creditPrice!=null && !creditAvailable?'，余额不足':''}`}>
              {!selectedModel?'':creditPrice==null?(nativeMedia?'待估价':'未定价'):<><svg className="credit-spark" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C13.4 8.7 15.3 10.6 22 12C15.3 13.4 13.4 15.3 12 22C10.6 15.3 8.7 13.4 2 12C8.7 10.6 10.6 8.7 12 2Z"/></svg><span>{nativeMedia && "最高 "}{candidateCost}</span></>}
            </span>
            <button
              className="generate-button"
              aria-label="生成"
              disabled={!canGenerate}
              onClick={generate}
              title={generationBlock || flowInputError || (missing ? "参考内容尚未就绪" : !hasPrompt ? "请输入提示词，或连接文本节点" : "生成")}
            >
              {submitting === single.id ? (
                <LoaderCircle size={20} className="spin" />
              ) : (
                <ArrowUp size={21} />
              )}
            </button>
          </div>
          {generationBlock && (
            <div className="composer-message">
              <span role="status">{generationBlock}</span>
              {hasLegacyReferences && legacyRead === "failed" && (
                <button type="button" onClick={() => setLegacyReadAttempt(attempt => attempt + 1)}>重新读取</button>
              )}
              {nativeMedia && nativeQuote.retryable && <button type="button" onClick={nativeQuote.refresh}>重新报价</button>}
              {generationBlock === "当前空间积分不足" && <button onClick={openCredits}>去充值</button>}
            </div>
          )}
          {sourceChanged && <p className="composer-message">参考或参数已变更，下一次生成会使用新设置。{single.active_job ? '已采用版本保持不变。' : ''}</p>}
          {missing && (
            <div className="composer-message">
              <button
                onClick={() => {
                  selectOne(missing.node.id);
                  focusNodes([missing.node.id]);
                }}
              >
                “{missing.node.title}”尚未就绪 <ChevronRight size={12} />
              </button>
            </div>
          )}
          {current?.latest?.status === "failed" && (
            <p className="composer-message error">{current.latest.note}</p>
          )}
          {visibleCandidates.map(job=><div className="composer-message" key={job.id}>
            <span>{job.batch?.count===2?`候选 ${job.batch.index} · `:''}{timeLabel(job)||labels[job.status]}</span>
            {job.status==='queued'&&(job.owner===studio.me.id||studio.me.role==='admin')&&<button disabled={cancellingRuns.has(job.id)} onClick={()=>void cancelRun(job.id)}>{cancellingRuns.has(job.id)?"正在取消…":"取消生成"}</button>}
            {job.status==='done'&&job.result&&single.active_job!==job.id&&<button onClick={()=>edit(single.id,{active_job:job.id,use_media:false})}>采用</button>}
            {job.status==='done'&&single.active_job===job.id&&<span>已采用</span>}
          </div>)}
        </section>
      )}
      <footer className="viewport-dock">
        <IconButton icon={Undo2} label="撤销画布操作" disabled={!doc.canUndo} onClick={() => doc.travel()} />
        <IconButton icon={Redo2} label="重做画布操作" disabled={!doc.canRedo} onClick={() => doc.travel(true)} />
        <span className="dock-divider" />
        <IconButton icon={hand?Hand:MousePointer2} label={hand?"抓手 H":"选择 V"} active onClick={()=>setHand(!hand)} />
        <IconButton
          icon={MapIcon}
          label="小地图"
          active={minimap}
          aria-pressed={minimap}
          onClick={() => setMinimap(!minimap)}
        />
        <IconButton
          icon={showEdges ? Link2 : Link2Off}
          label={showEdges ? "隐藏连线" : "显示连线"}
          aria-pressed={showEdges}
          onClick={() => setShowEdges(!showEdges)}
        />
        <span className="dock-divider" />
        <span className="menu-trigger">
          <button
            className="zoom-button"
            aria-label="缩放菜单"
            aria-expanded={menu === "zoom"}
            onClick={() => setMenu(menu === "zoom" ? null : "zoom")}
          >
            <ZoomPercent />
          </button>
        </span>
        {menu === "zoom" && (
          <div className="cv-menu zoom-menu">
            <ZoomField apply={z=>{void flow.zoomTo(z,cameraMotion());setMenu(null)}}/>
            <button onClick={()=>{void flow.zoomIn(cameraMotion("step"));setMenu(null)}}><ZoomIn size={15}/>放大视图</button>
            <button onClick={()=>{void flow.zoomOut(cameraMotion("step"));setMenu(null)}}><Minus size={15}/>缩小视图</button>
            <button
              onClick={() => {
                focusNodes(nodes.map((n) => n.id));
                setMenu(null);
              }}
            >
              <Maximize size={16} />
              适配画布<span>⇧1</span>
            </button>
            <button
              disabled={!selected.length}
              onClick={() => {
                focusNodes(selected);
                setMenu(null);
              }}
            >
              <Focus size={16} />
              缩放至选中项<span>⇧2</span>
            </button>
            <div className="menu-divider" />
            <button aria-pressed={snap} onClick={()=>setSnap(!snap)}>网格吸附{snap&&<Check size={14}/>}</button>
            <button aria-pressed={scrollMode==="zoom"} onClick={()=>setScrollMode(scrollMode==="pan"?"zoom":"pan")}>滚轮缩放{scrollMode==="zoom"&&<Check size={14}/>}</button>
            <div className="menu-divider" />
            {[0.5, 1, 2].map((z) => (
              <button
                key={z}
                onClick={() => {
                  void flow.zoomTo(z, cameraMotion());
                  setMenu(null);
                }}
              >
                {z * 100}%
                <ZoomCheck target={z} />
              </button>
            ))}
          </div>
        )}
      </footer>
      {downstream && (
        <div
          className="cv-menu downstream-menu"
          style={connectPoint?{left:Math.max(8,Math.min(connectPoint.x,windowSize.w-190)),top:Math.max(8,Math.min(connectPoint.y,windowSize.h-210))}:DOWNSTREAM_POSITION_STYLE}
        >
          <span className="menu-label">{fromInput?"新建上游节点":"新建连接"}</span>
          {(fromInput?(["text","image","video","audio"] as const):(["image","video","audio"] as const)).map(kind=>{
            const anchor=nodeById.get(downstream);if(!anchor)return null;
            const probe=newNode(kind,0,0,1);
            const sources = sourceIds.length ? sourceIds : [downstream];
            if(!fromInput && kind === "video" && (sources.length>1 || anchor.type==="video" || anchor.type==="audio")) probe.generation_mode="omni_ref";
            const allowed = fromInput ? acceptsCanvasEdge(probe,anchor) : sources.every(id => {
              const source=nodeById.get(id);
              return source && acceptsCanvasEdge(source,probe);
            });
            if(!allowed)return null;
            const I=icons[kind];
            return <button key={kind} onClick={()=>add(kind,fromInput?undefined:downstream,connectPoint?flow.screenToFlowPosition(connectPoint):undefined,undefined,undefined,fromInput?downstream:undefined,fromInput?[]:sources)}><I size={16}/>{names[kind]}{!fromInput?"生成":""}</button>
          })}
        </div>
      )}
      {context && (
        <div
          className="cv-menu context-menu"
          ref={el => {
            if (!el) return;
            const box = el.getBoundingClientRect();
            el.style.left = Math.max(8,Math.min(context.x,windowSize.w-box.width-8))+"px";
            el.style.top = Math.max(8,Math.min(context.y,windowSize.h-box.height-8))+"px";
          }}
          style={{left:context.x,top:context.y}}
        >
          {context.node ? (
            <>
              <button
                onClick={() => {
                  copy();
                  setContext(null);
                }}
              >
                <Copy size={16} />
                复制<span>{keyHint("⌘C","Ctrl+C")}</span>
              </button>
              <button onClick={() => paste(true)}>
                <CopyPlus size={16} />
                复制副本<span>{keyHint("⌘D","Ctrl+D")}</span>
              </button>
              <button disabled={single?.type !== "image" || !current?.media} onClick={() => {
                if(current?.media) void copyRaster(current.media).then(()=>notify("已复制图片")).catch(e=>notify(e.message));
                setContext(null);
              }}><ImageIcon size={16}/>复制为图片</button>
              <button disabled={!clipboard.current?.nodes.length} onClick={() => paste(false,flow.screenToFlowPosition(context))}><ClipboardPaste size={16}/>粘贴<span>{keyHint("⌘V","Ctrl+V")}</span></button>
              <div className="menu-divider"/>
              <button onClick={() => {actOnAssets("links",selected);setContext(null);}}><Link2 size={16}/>查看引用节点</button>
              <button onClick={chooseDestination}><FolderOpen size={16}/>保存到其他画布</button>
              {finishedKind && <details className="wb-context-media" onToggle={e=>{
                const box=e.currentTarget.closest<HTMLElement>(".context-menu");
                if(box)box.style.top=Math.max(8,Math.min(context.y,windowSize.h-box.offsetHeight-8))+"px";
              }}>
                <summary><WandSparkles size={16} aria-hidden="true" />素材操作<ChevronRight size={14} aria-hidden="true" /></summary>
                <div>
                  {(finishedKind==="image"
                    ? [...(editTemplate?["应用重绘结果"]:[]),"替换内容","编辑图片","在图层编辑器中打开","在多轨编辑器中打开","颜色标签",...Object.keys(legacyImageRecipes).filter(k=>!Object.hasOwn(imageRecipes,k))]
                    : finishedKind==="audio" ? ["替换内容","编辑音频","倒放","在多轨编辑器中打开","颜色标签"] : ["替换内容","拉片","光效","清晰度","旋转","倒放","倍速","在多轨编辑器中打开","颜色标签"]
                  ).map(label=><button key={label} onClick={()=>{setContext(null);void finishedAction(label).catch(e=>notify((e as Error).message))}}>{label}</button>)}
                </div>
              </details>}
              <button disabled={!canDownloadSelected} onClick={downloadNodes}><Download size={16}/>下载</button>
            </>
          ) : (
            <>
              {(["text", "image", "video","audio", "sticky"] as Kind[]).map((kind) => (
                <button
                  key={kind}
                  onClick={() =>
                    add(
                      kind,
                      undefined,
                      flow.screenToFlowPosition({ x: context.x, y: context.y }),
                    )
                  }
                >
                  {React.createElement(icons[kind], { size: 16 })}
                  {names[kind]}
                </button>
              ))}
              {insertWorkbenchTools.map(kind=>{const I=toolIcons[kind];return <button key={kind} onClick={()=>addTool(kind,flow.screenToFlowPosition({x:context.x,y:context.y}))}><I size={16}/>{kind==="director"?"3D 导演台":workbenchNames[kind]}</button>})}
              <div className="menu-divider" />
              <button
                disabled={!clipboard.current?.nodes.length}
                onClick={() =>
                  paste(
                    false,
                    flow.screenToFlowPosition({ x: context.x, y: context.y }),
                  )
                }
              >
                <ClipboardPaste size={16} />
                粘贴<span>{keyHint("⌘V","Ctrl+V")}</span>
              </button>
            </>
          )}
          <div className="menu-divider" />
          <button disabled={!doc.canUndo} onClick={() => {doc.travel();setContext(null);}}><Undo2 size={16}/>撤销<span>{keyHint("⌘Z","Ctrl+Z")}</span></button>
          <button disabled={!doc.canRedo} onClick={() => {doc.travel(true);setContext(null);}}><Redo2 size={16}/>重做<span>{keyHint("⌘⇧Z","Ctrl+Shift+Z")}</span></button>
          {context.node && <button onClick={removeSelected}><Trash2 size={16}/>删除节点<span>⌫</span></button>}
        </div>
      )}
      {stackGallery && surface==="canvas" && (() => {
        const members=doc.value.document.nodes.filter(n=>stackOwners.get(n.id)===stackGallery);
        return <Modal title={"堆叠 · "+members.length+" 节点"} wide onClose={()=>setStackGallery(null)}>
          <div className="wb-stack-gallery">{members.map(n=>{
            const media=resolveNode(n,runsByNode.get(n.id) ?? []).media;
            const Icon=icons[n.type];
            return <figure key={n.id} aria-current={galleryMatch === n.id || undefined}
              ref={galleryMatch === n.id ? scrollToGalleryMatch : undefined}>
              <div>{media && n.type==="image" ? <img src={mediaURL(media)} alt={n.title}/> :
                media && n.type==="video" ? <DirectVideo source={mediaURL(media)} controls playsInline preload="metadata"/> :
                media && n.type==="audio" ? <DirectAudio source={mediaURL(media)} controls preload="metadata"/> :
                n.text ? <p>{n.text}</p> : <Icon size={28}/>}</div>
              <figcaption>{n.title}</figcaption>
            </figure>;
          })}</div>
          <div className="dialog-actions"><button onClick={()=>{edit(stackGallery,{stack_collapsed:false});setStackGallery(null);
            if (galleryMatch) {
              const owner = collapsedStackOwners(doc.ref.current.document.nodes).get(galleryMatch);
              const visible = owner ?? galleryMatch;
              selectOne(visible);
              requestAnimationFrame(() => focusNodes([visible]));
            }}}>展开堆叠到画布</button></div>
        </Modal>;
      })()}
      {gradePicker && <div className="wb-grade-picking" role="status">选择画布上的参考图<button onClick={()=>endGradePick()}>取消</button></div>}
      {guided && <Modal key={guidedSession.current?.id} onDismiss={() => guidedSession.current?.controller.abort()} suspended={!!gradePicker} title={guided.tool === "多角度" ? "多角度编辑" : guided.tool === "全景" ? "全景取景" : guided.tool} wide onCanvas={guided.tool !== "全景"} onClose={dismissGuided}>
        {guided.tool === "全景" ? <PanoramaEdit media={guided.media} title={guided.source.title} panoramic={!!guided.source.panoramic && !guided.source.use_media} studio={studio} models={imageReferenceChoices} save={saveGuided}/> :
          guided.tool === "电商主图" || guided.tool === "商品套图" || guided.tool === "商品替换" ? <CommerceEdit key={guided.tool + guided.media} tool={guided.tool} media={guided.media} studio={studio} assets={workAssets} upload={importWorkbenchFile} models={imageReferenceChoices} save={saveCommerce} close={dismissGuided}/> :
          guided.tool === "动态海报" ? <AnimatedPoster key={guided.media} media={guided.media} studio={studio} models={posterModels} save={savePoster}/> :
          guided.tool === "裁剪" || guided.tool === "裁剪与旋转" ? <MediaCropEdit key={guided.tool + guided.media} media={guided.media} title={guided.source.title} kind={guided.tool === "裁剪" ? "video" : "image"} publish={publishMediaEdit}/> :
          guided.tool === "视频修剪" ? <VideoTrim key={guided.media} media={guided.media} title={guided.source.title} publish={publishMediaEdit}/> :
          guided.tool === "截取帧" ? <VideoFrameCapture key={guided.media} media={guided.media} title={guided.source.title} publish={publishCapturedFrames}/> :
          guided.tool === "智能打光" ? <RelightEdit key={guided.media} media={guided.media} studio={studio} models={imageReferenceChoices} save={saveGuided}/> :
          guided.tool === "编辑文字" ? <ImageTextEdit key={guided.media} media={guided.media} studio={studio} models={imageReferenceChoices} save={saveGuided} close={dismissGuided}/> :
          guided.tool === "智能多尺寸" ? <MultiSizeEdit media={guided.media} studio={studio} models={imageReferenceChoices} save={saveSizeBatch}/> :
          guided.tool === "人像质感" || guided.tool === "表情调节" ? <PortraitEdit key={guided.tool + guided.media} tool={guided.tool} media={guided.media} studio={studio} models={imageReferenceChoices} save={saveGuided}/> :
          guided.tool === "超清" ? <UpscaleEdit media={guided.media} title={guided.source.title} studio={studio} models={imageReferenceChoices} save={saveGuided}/> :
          guided.tool === "图片调色" ? <ColorGradeEdit key={guided.media} media={guided.media} title={guided.source.title} assets={assetItems} pickCanvas={beginGradePick} save={saveGuided}
            initial={colorSessions.current.get(guided.source.id)} remember={settings=>colorSessions.current.set(guided.source.id,settings)}/> :
          guided.tool === "多角度" ? <MultiAngleEdit media={guided.media} studio={studio} models={imageReferenceChoices} save={saveGuided}/> :
          <GuidedImageEdit media={guided.media} title={guided.source.title} tool={guided.tool} preserveRepaintSize save={saveGuided} studio={studio} models={imageReferenceChoices}/>}
      </Modal>}
      {poseInput&&<Modal title="深度动作捕捉" wide onClose={()=>setPoseInput(null)}><PoseCapture media={poseInput.media} apply={savePose}/></Modal>}
      {cutout && <Modal key={activeCutout.current?.id} title={cutout.layers?"图层分离":"抠图"} wide onDismiss={()=>activeCutout.current?.controller.abort()} onClose={()=>setCutout(null)}>
        <CutoutEditor matte={cutout.matte} media={cutout.media} title={cutout.source.title} layers={cutout.layers} save={publishCutout}/>
      </Modal>}
      {frameStudy && (() => {
        return <Modal key={activeFrameStudy.current?.id} title="视频拉片" wide onDismiss={()=>activeFrameStudy.current?.controller.abort()} onClose={()=>setFrameStudy(null)}>
          <Filmstrip media={frameStudy.media} save={async(frame,label)=>{
            const session = activeFrameStudy.current;
            if (session?.value !== frameStudy) return;
            const source = frameStudy.source, title = truncateCanvasLabel(source.title, 70) + " · " + label;
            const file = new File([await png(frame)], title + ".png", { type: "image/png" });
            await publishDerived(source.id, frameStudy.media, file, frame, session.controller.signal, label);
            if (activeFrameStudy.current === session) setFrameStudy(null);
          }}/>
        </Modal>;
      })()}
      {clipEdit && <Modal key={activeClipEdit.current?.id} onDismiss={()=>activeClipEdit.current?.controller.abort()} title={clipEdit.tool==="片段重拍"?"局部重拍":["视频编辑","字幕擦除","视频抠像"].includes(clipEdit.tool)?clipEdit.tool:clipEdit.kind==="video"?"编辑视频":"编辑音频"} wide onClose={()=>showClipEdit(null)}>
        <ClipEditor clip={clipEdit} referenceForm={videoReferenceModel ? studio.model_forms[videoReferenceModel] : undefined} publish={async(file,size,reshoot)=>{
          if (reshoot) return createReshoot(clipEdit, file, reshoot);
          const session = activeClipEdit.current;
          if (session?.value !== clipEdit) return;
          await publishDerived(clipEdit.nodeId, clipEdit.media, file, size, session.controller.signal);
          if (activeClipEdit.current === session) showClipEdit(null);
        }}/>
      </Modal>}
      {imageEdit && <Modal key={activeImageEdit.current?.id} title="编辑图片" wide onDismiss={() => activeImageEdit.current?.controller.abort()} onClose={() => setImageEdit(null)}>
        <ImageEditor media={imageEdit.media} title={imageEdit.node.title} initial={imageEdit.tool} publish={async(file,size)=>{
          const session = activeImageEdit.current;
          if (session?.value !== imageEdit) return;
          await publishDerived(imageEdit.node.id, imageEdit.media, file, size, session.controller.signal);
          if (activeImageEdit.current === session) setImageEdit(null);
        }}/>
      </Modal>}
      {transfer && <Modal title="保存到其他画布" onClose={() => setTransfer(null)}>
        <SaveSelection current={project.id} selection={transfer} saved={title => {setTransfer(null); notify(`已保存到「${title}」`);}}/>
      </Modal>}
      {doc.status === "conflict" && (
        <div className="save-banner" role="alert">
          <span>{doc.error || "画布已被其他成员修改，你的修改尚未保存到服务器。"}</span>
          <button onClick={() => downloadLocalBackup(doc.value)}>
            下载本地副本
          </button>
          <button
            onClick={() =>
              setConfirm(() => () =>
                void guardedTransition({ kind: "reload" }),
              )
            }
          >
            重新载入
          </button>
        </div>
      )}
      {graphVisible&&toolNode?.workbench&&(()=>{
        const data=toolNode.workbench, close=()=>setWorkbenchId(null);
        const change=(workbench:Workbench)=>edit(toolNode.id,{workbench});
        const session = activeWorkbench.current;
        if (data.kind === "layers" && data.fusion && session?.value === toolNode.id) {
          const board = data.fusion;
          const scale = Math.min(
            1,
            Math.max(64, Math.min(440, windowSize.w - managerInset - 48)) /
              board.width,
            Math.max(48, Math.min(294, windowSize.h - 240)) / board.height,
          );
          const dismiss = () => {
            if (activeWorkbench.current === session) void closeFusion(toolNode.id);
          };
          return (
            <Modal
              key={session.id}
              onDismiss={() => session.controller.abort()}
              title="多图融合"
              wide
              onCanvas
              onClose={dismiss}
            >
              <FusionEditor
                signal={session.controller.signal}
                data={data}
                assets={workAssets}
                studio={studio}
                models={imageReferenceChoices}
                compact={{
                  width: Math.round(board.width * scale),
                  height: Math.round(board.height * scale),
                }}
                change={(next) => changeFusionBoard(toolNode.id, next)}
                upload={importWorkbenchFile}
                deferRemoteRefresh={doc.deferRemoteRefresh}
                close={dismiss}
                onMerge={(file, stillOpen) => outputFusion(toolNode, file, stillOpen)}
                onGenerate={(prepared, stillOpen) => {
                  if (!prepared.file)
                    return Promise.reject(new Error("未能取得融合参考图"));
                  return outputFusion(toolNode, prepared.file, stillOpen, prepared);
                }}
              />
            </Modal>
          );
        }
        if (data.kind === "director" && data.scene) return (
          <DirectorEditor key={toolNode.id} workbench={data} planRef={applyStagePlan} flush={doc.flush}
            saved={doc.status === "saved" ? "已保存" : doc.status === "error" || doc.status === "conflict" ? "保存失败" : "保存中"}
            takes={data.takes ?? []} archive={(f, signal, commit) => archiveStageTake(toolNode, f, signal, commit)}
            recall={(take) => placeWorkbenchOutput(toolNode, { id: take.media, kind: take.kind, title: take.name }, false)}
            assets={workAssets} upload={importWorkbenchFile} save={change}
            agentHost={setStageChatHost} assistantOpen={stageAssistantOpen}
            assistant={toggleStageAssistant}
            onOutput={(f, signal, commit) => publishWorkbenchFile(toolNode, f, signal, commit)}
            onClose={close} />
        );
        if(data.kind==="timeline"||data.kind==="layers")return <CompositionEditor key={toolNode.id} data={data} assets={workAssets} change={change} upload={importWorkbenchFile} output={(file, signal)=>publishWorkbenchFile(toolNode,file,signal)} close={close}/>;
        return <ToolSettings key={toolNode.id} node={toolNode} change={p=>edit(toolNode.id,p)} assets={workAssets} onUpload={(file, signal)=>importWorkbenchFile(file, undefined, signal)} close={close}/>;
      })()}
      {graphVisible && panel === "manager" && <AssetManager width={assetWidth} maxWidth={maxAssetWidth} setWidth={setAssetPanelWidth} nodes={doc.value.document.nodes} runs={runsByNode} assets={assetItems}
        close={closeAssetManager} focus={ids=>{
          if (windowSize.w <= 760) setPanel(null);
          if (ids.length === 1) openCanvasNode(ids[0]);
          else {
            const visible = [...new Set(ids.map(id => stackOwners.get(id) ?? id))];
            setSelected(visible);
            setSelectedEdges([]);
            focusNodes(visible);
          }
        }}
        rename={(id,title)=>edit(id,{title})} act={actOnAssets} insert={ids=>importAssetIds(new Set(ids),null)}/>}
      {menu==="info"&&<Modal title="画布信息" onClose={()=>setMenu(null)}><dl className="wb-info"><dt>画布名称</dt><dd>{doc.value.title}</dd><dt>节点</dt><dd>{nodes.length}</dd><dt>连线</dt><dd>{doc.value.document.edges.length}</dd><dt>创建时间</dt><dd>{new Date(project.created*1000).toLocaleString()}</dd><dt>已保存版本</dt><dd>{doc.revision.current}</dd></dl></Modal>}
      {uploadPresence.shown && (
        <div className="upload-progress fm-number" role="status" data-leaving={uploadPresence.leaving || undefined}>
          正在上传{uploadPresence.shown.total > 1 ? `第 ${uploadPresence.shown.index}/${uploadPresence.shown.total} 项` : "素材"}{uploadPresence.shown.percent !== undefined && ` · ${uploadPresence.shown.percent}%`}
          <button type="button" className="secondary" disabled={!progress} onClick={() => uploadController.current?.abort()}>取消上传</button>
        </div>
      )}
      {toastPresence.shown && (
        <div key={`toast-${toastPresence.version}`} className="canvas-toast" role="status" data-leaving={toastPresence.leaving || undefined}>
          {toastPresence.shown.text}
          {toastPresence.shown.details && <>
            <ul className="canvas-import-failures">{toastPresence.shown.details.map((reason, index) => <li key={index}>{reason}</li>)}</ul>
            <button type="button" onClick={() => setToast(null)}>关闭提示</button>
          </>}
        </div>
      )}
      {[...new Set([...activeTextNodes,...(single?.type==='text'?[single.id]:[])])].map(id=>{
        const textNode=doc.value.document.nodes.find(n=>n.id===id&&n.type==='text');
        if(!textNode||textNode.workbench)return null;
        const visible=single?.id===id&&!editing;
        return <section key={id} ref={visible?textPanelRef:undefined} className="node-composer text-node-composer" style={{...COMPOSER_POSITION_STYLE,display:visible?undefined:'none'}} hidden={!visible} aria-label="文本生成器" onKeyDown={e=>e.stopPropagation()}>
          <ChatWorkspace allowedModels={project.tool_models?.chat} inline compact workspace={project.workspace} userId={initial.me.id} isAdmin={studio.me.role === "admin"}
            configureHref={studio.me.role === "admin" ? workspaceURL(chatSettingsPath(studio)) : undefined}
            onConfigureModels={studio.me.role === "admin" ? (e => {
              if (e.button === 0 && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
                e.preventDefault();
                void closeAndLeave(chatSettingsPath(studio));
              }
            }) : undefined}
            onRecharge={openCredits}
            project={project.id} node={id} nodeTitle={textNode.title}
            onActivityChange={active=>setActiveTextNodes(ids=>active?(ids.includes(id)?ids:[...ids,id]):(ids.includes(id)?ids.filter(n=>n!==id):ids))}
            getContext={async()=>({project:project.id,node:id,expected_revision:await doc.flush(),writeback:true})}
            onApply={(cid,message,_mode,options)=>{
              const apply=async()=>{
                const target=doc.ref.current.document.nodes.find(n=>n.id===id&&n.type==='text');
                if(!target)throw new Error('文本节点已删除，未写入结果');
                const baseline=options?.expectedText??textNode.text;
                if(target.text!==baseline&&target.text!==message.content)throw new Error('节点文字已被修改，未覆盖。请基于当前文字重新生成。');
                const expectedText=target.text;
                const revision=await doc.flush();
                if(doc.ref.current.document.nodes.find(n=>n.id===id)?.text!==expectedText)throw new Error('节点文字已被修改，未覆盖。请基于当前文字重新生成。');
                const snapshot=JSON.stringify(doc.ref.current);
                const result=await chatRequest<Project & {applied_node:string}>(project.workspace,'/api/chats/'+cid+'/apply',{uid:options?.uid||crypto.randomUUID(),message:message.id,project:project.id,expected_revision:options?.expectedRevision??revision,mode:'replace',node:id,expected_text:expectedText});
                doc.acceptRemote(result,snapshot);
              };
              const queued=textApplyQueue.current.then(apply);
              textApplyQueue.current=queued.catch(()=>{});
              return queued;
            }}/>
        </section>;
      })}
      {panel === "assets" && (
        <Modal
          title="资产库"
          wide
          onClose={() => {
            setPanel(null);
            setAssetSelection(new Set());
          }}
        >
          <div className="picker-filter">
            <div>
              {(["all", "image", "video","audio"] as const)
                .filter((t) => !pickerTarget || t === pickerTarget.kind)
                .map((t) => (
                  <button
                    className={assetType === t ? "active" : ""}
                    aria-pressed={assetType === t}
                    key={t}
                    onClick={() => setAssetType(t)}
                  >
                    {{ all: "全部", image: "图片", video: "视频",audio:"音频" }[t]}
                  </button>
                ))}
            </div>
            <button
              className="secondary"
              onClick={() => {
                chooseFiles(pickerTarget);
                setPanel(null);
              }}
            >
              <Upload size={16} />
              {pickerTarget?"上传"+names[pickerTarget.kind]:"上传素材"}
            </button>
          </div>
          <div className="picker-grid">
            {assetItems
              .filter((a) => assetType === "all" || a.kind === assetType)
              .map((a) => (
                <button
                  className={
                    "picker-item " +
                    (assetSelection.has(a.id) ? "selected" : "")
                  }
                  aria-pressed={assetSelection.has(a.id)}
                  key={a.id}
                  onClick={() => {
                    setAssetError("");
                    setAssetSelection((current) => {
                      const set = pickerTarget
                        ? new Set<string>()
                        : new Set(current);
                      if (current.has(a.id)) set.delete(a.id);
                      else set.add(a.id);
                      return set;
                    });
                  }}
                >
                  {a.kind === "image" ? (
                    <img
                      src={mediaURL(a.id)}
                      alt={a.title}
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    a.kind==="audio"?<Music2/>:<VideoThumb mediaId={a.id} alt={a.title} />
                  )}
                  <span>{a.title}</span>
                  {assetSelection.has(a.id) && (
                    <Check className="picked" size={18} />
                  )}
                </button>
              ))}
          </div>
          {!assetItems.some(a => assetType === "all" || a.kind === assetType) && (
            <p className="empty" role="status">{assetType === "all" ? "暂无素材" : `暂无${names[assetType]}素材`}</p>
          )}
          <div className="dialog-actions">
            <span>
              {assetError ? <span role="alert" className="error">{assetError}</span> : assetSelection.size ? `已选 ${assetSelection.size} 项` : ""}
            </span>
            <button
              className="primary"
              disabled={!assetSelection.size}
              onClick={() => importAssetIds(assetSelection, pickerTarget)}
            >
              {pickerTarget ? "替换内容" : "添加到画布"}
            </button>
          </div>
        </Modal>
      )}
      {panel === "references" && single && (
        <Modal title="引用画布节点" onClose={() => setPanel(null)}>
          <div className="source-list">
            {referenceCandidates.map(({node: n, reason}) => {
              const m = resolveNodeFromIndex(n, runsByNode).media;
              return (
                <button
                  key={n.id}
                  disabled={!!reason}
                  title={reason}
                  onClick={() => {
                    connect({
                      source: n.id,
                      target: single.id,
                      sourceHandle: null,
                      targetHandle: null,
                    });
                    setPanel(null);
                  }}
                >
                  {m && n.type === "image" ? <img src={mediaURL(m)} alt="" /> :
                    m && n.type === "video" ? <VideoThumb mediaId={m} /> :
                    React.createElement(icons[n.type], { size: 22 })}
                  <span>
                    <strong>{n.title}</strong>
                    <small>
                      {n.type === "text"
                        ? n.text.slice(0, 60)
                        : m
                          ? names[n.type]
                          : "尚未生成"}
                    </small>
                  </span>
                  <Plus size={16} />
                </button>
              );
            })}
            {!referenceCandidates.length && (
              <p className="empty">暂无可引用的节点</p>
            )}
          </div>
        </Modal>
      )}
      {panel === "search" && (
        <Modal key={panelSession} title="搜索节点" onClose={() => setPanel(null)}>
          <NodeSearch nodes={doc.value.document.nodes} icons={searchIcons} open={id => {
            setPanel(null);
            openCanvasNode(id);
          }} />
        </Modal>
      )}
      {panel === "history" && (
        <Modal key={panelSession} title="生成历史" onClose={() => setPanel(null)}>
          <div className="wb-filters">{["all","image","video","audio"].map(k=><button key={k} aria-pressed={historyKind===k} onClick={()=>setHistoryKind(k)}>{k==="all"?"全部":names[k as Kind]}</button>)}</div>
          <div className="run-list">
            {historyState.kind === "error" ? (
              <div className="run-list-state run-list-error" role="alert">
                <AlertCircle size={22} />
                <p className="run-list-error-title">无法加载生成历史</p>
                <p className="run-list-detail">{historyState.error}</p>
                <button
                  type="button"
                  className="secondary"
                  disabled={runsLoading}
                  onClick={() => void fetchRuns().catch(() => {})}
                >
                  <RefreshCw
                    size={14}
                    className={runsLoading ? "spin" : undefined}
                  />
                  {runsLoading ? "正在重试…" : "重试"}
                </button>
              </div>
            ) : historyState.kind === "loading" ? (
              <div className="run-list-state" role="status">
                <LoaderCircle size={20} className="spin" />
                <p>正在加载生成历史…</p>
              </div>
            ) : historyState.kind === "empty" ? (
              <p className="empty">暂无生成记录</p>
            ) : (
              <>
                {historyState.error && (
                  <div className="run-list-error-banner" role="alert">
                    <span>生成历史刷新失败：{historyState.error}</span>
                    <button
                      type="button"
                      className="secondary"
                      disabled={runsLoading}
                      onClick={() => void fetchRuns().catch(() => {})}
                    >
                      {runsLoading ? "重试中…" : "重试"}
                    </button>
                  </div>
                )}
                {historyKind !== "all" && !historyState.items.some(j => j.kind === historyKind) && <p className="empty">该类型暂无生成记录</p>}
                {historyState.items.filter(j=>historyKind==="all"||j.kind===historyKind).map((j) => (
                  <button
                    key={j.id}
                    onClick={async () => {
                      const source = historyNodeId(j, nodeById);
                      if (source) {
                        setPanel(null);
                        openCanvasNode(source);
                      } else if (j.result) {
                        try {
                          await placeAssets([{ id: j.result, kind: j.kind, title: names[j.kind] + " #" + j.id, w: j.width, h: j.height }], null);
                          setPanel(null);
                          setSurface("canvas");
                        } catch (error) {
                          notify((error as Error).message);
                        }
                      } else notify("此任务没有可定位的节点或成品");
                    }}
                  >
                    {j.result ? (
                      j.kind === "image" ? (
                        <img
                          src={mediaURL(j.result)}
                          alt=""
                          loading="lazy"
                          decoding="async"
                        />
                      ) : (
                        j.kind==="audio"?<Music2 size={20}/>:<VideoThumb mediaId={j.result} />
                      )
                    ) : (
                      React.createElement(
                        icons[j.kind],
                        {
                          size: 22,
                        },
                      )
                    )}
                    <span>
                      <strong>{j.prompt.slice(0, 60) || names[j.kind] + "生成"}</strong>
                      <small>
                        #{j.id} · {names[j.kind]} · {labels[j.status]} ·{" "}
                        {new Date(j.created * 1000).toLocaleString()}
                      </small>
                    </span>
                  </button>
                ))}
              </>
            )}
          </div>
        </Modal>
      )}
      {aiStoryboard > 0 && <Modal key={aiStoryboard} title="AI 分镜" wide locked={applyingStoryboard} onClose={() => setAiStoryboard(0)}>
        <AiStoryboard onApplyingChange={setApplyingStoryboard} key={`${studio.me.id}-${project.workspace}-${project.id}`} workspace={project.workspace} userId={studio.me.id} project={project.id}
          onRecharge={openCredits}
          onConfigureModels={studio.me.role === "admin" ? () => void closeAndLeave(chatSettingsPath(studio)) : undefined}
          onApply={async (shots, options)=>{
          await doc.flush();const current=doc.ref.current.document;
          const isGridPreview=options.generationMode==='grid_preview';
          const nodesPerShot=isGridPreview?3:2;
          const edgesPerShot=isGridPreview?2:1;
          if(current.nodes.length+shots.length*nodesPerShot>canvasNodeLimit||current.edges.length+shots.length*edgesPerShot>canvasEdgeLimit)throw new Error(`画布容量不足（最多 ${canvasNodeLimit} 节点 / ${canvasEdgeLimit} 连线），请先整理节点`);
          if ((current.shots?.length ?? 0) + shots.length > canvasShotLimit) throw new Error(`每张画布最多 ${canvasShotLimit} 个镜头`);
          const x=current.nodes.length?Math.max(...current.nodes.map(n=>n.x+n.width))+120:0;
          const created=shots.map((shot,i)=>{
            const text={...newNode('text',x+i*420,0,i+1),title:storyboardChildTitle(shot.title, "文案"),text:shot.prompt};
            const gridImage=isGridPreview?{
              ...newNode('image',x+i*420,280,i+1),
              title:storyboardChildTitle(shot.title, "宫格预览"),
              prompt:shot.prompt,
              generation_mode:'grid_preview' as const,
              grid_layout:(options.gridLayout??'3x3') as '2x2'|'3x3',
            }:null;
            const video={
              ...newNode('video',x+i*420,isGridPreview?580:330,i+1),
              title:shot.title,
              narration_text:shot.narration,
              generation_mode:isGridPreview?'first_frame':options.generationMode,
              ...(options.gridLayout&&!isGridPreview?{grid_layout:options.gridLayout}:{}),
              ...(options.tailChain&&i>0?{tail_inherited:true}:{}),
              params:{...newNode('video',0,0,1).params,model:defaultVideoModel,seconds:shot.seconds},
            };
            return {text,gridImage,video};
          });
          doc.change(d=>({
            ...d,
            document:{
              ...d.document,
              nodes:[...d.document.nodes,...created.flatMap(n=>n.gridImage?[n.text,n.gridImage,n.video]:[n.text,n.video])],
              edges:[
                ...d.document.edges,
                ...created.flatMap(n=>n.gridImage
                  ? [
                      {id:crypto.randomUUID(),source:n.text.id,target:n.gridImage.id},
                      {id:crypto.randomUUID(),source:n.gridImage.id,target:n.video.id},
                    ]
                  : [{id:crypto.randomUUID(),source:n.text.id,target:n.video.id}]),
              ],
              shots:[...(d.document.shots||[]),...created.map(n=>n.video.id)],
            },
          }));
          setAiStoryboard(0);
          setSurface("canvas");
          setSelectedEdges([]);
          const firstFocus=created[0].gridImage?created[0].gridImage.id:created[0].video.id;
          setSelected([firstFocus]);
          requestAnimationFrame(()=>focusNodes(created.map(n=>n.gridImage?n.gridImage.id:n.video.id)));
          notify(isGridPreview?`已加入 ${shots.length} 个宫格预览图 + 视频分镜，可先低成本生图并裁切首帧`:`已加入 ${shots.length} 个分镜，可编辑后再生成`);
        }}/>
      </Modal>}
      {confirmCandidates && single && <Modal title="生成两个候选" locked={!!submitting} onClose={() => setConfirmCandidates(false)}>
        <p>为“{single.title}”生成 2 个候选，共 {candidateCost} 积分。各候选独立完成，失败或取消的候选会退回积分。</p>
        {candidateError && <p className="error" role="alert">{candidateError}</p>}
        <div className="dialog-actions"><DismissButton className="secondary" disabled={!!submitting}>取消</DismissButton>
          <button className="primary" disabled={!canGenerate} aria-busy={!!submitting} onClick={() => void submit()}>
            {submitting ? "正在提交…" : `确认生成 · ${candidateCost}`}
          </button></div>
      </Modal>}
      {showCrop && firstFrame && (
        <Modal title="首帧裁切预览" onClose={() => setShowCrop(false)}>
          <p>
            {studio.video_models?.[selectedModel] ||
              studio.model_catalog?.[selectedModel]?.label ||
              selectedModel ||
              "当前视频模型"}{" "}
            会按 {single?.params.ratio} 居中裁切单张参考图，并将它用作首帧。
          </p>
          <div className="crop-preview">
            <img src={mediaURL(firstFrame)} alt="生成画幅中的首帧" style={{ aspectRatio: cropRatio }} />
          </div>
        </Modal>
      )}
      {compared && comparisonRuns.length > 1 && (
        <Modal title={`对比版本 · ${compared.title}`} wide onClose={() => setCompareNode(null)}>
          <VideoVersions runs={comparisonRuns} adopted={compared.active_job}
            onAdopt={(id) => edit(compared.id, { active_job: id, use_media: false })} />
        </Modal>
      )}
      {sharedReference && (
        <Modal title="应用参考图到镜头" onClose={() => setSharedReference(null)}>
          <p>勾选需要共用这张图的镜头。修改连线会影响后续生成。</p>
          <div className="reference-targets">
            <label>
              <input type="checkbox" checked={referenceTargets.length === shots.length && shots.length > 0}
                onChange={(event) => setReferenceTargets(event.target.checked ? shots.map((shot) => shot.id) : [])} />
              全选镜头
            </label>
            {shots.map((shot, index) => (
              <label key={shot.id}>
                <input type="checkbox" checked={referenceTargets.includes(shot.id)} onChange={(event) => {
                  const checked = event.target.checked;
                  setReferenceTargets((ids) => checked ? [...ids, shot.id] : ids.filter((id) => id !== shot.id));
                }} />
                {String(index + 1).padStart(2, "0")} · {shot.title || "未命名镜头"}
              </label>
            ))}
          </div>
          {referenceError && <p className="error" role="alert">{referenceError}</p>}
          <div className="dialog-actions">
            <button className="primary" onClick={applySharedReference}>应用到所选镜头</button>
          </div>
        </Modal>
      )}
      {preview && (() => {
        const previewContinuation =
          preview.node.type === "video"
            ? resolveNodeTailContinuation(preview.node, preview.run)
            : null;
        return (
        <Modal title={preview.node.title} wide locked={extracting} onClose={() => {
          if (!extracting) { setPreview(null); setFrameError(""); }
        }}>
          <div className="media-preview">
            {preview.node.type === "audio" ? <DirectAudio source={mediaURL(preview.media)} controls autoPlay/> : preview.node.type === "video" ? (
              <video
                ref={previewPlayer}
                src={mediaURL(preview.media)}
                controls
                autoPlay={!preview.tail}
                loop={preview.node.animated_poster && !preview.tail}
                onLoadedMetadata={e=>{const v=e.currentTarget;if(preview.tail&&Number.isFinite(v.duration)){v.pause();v.currentTime=Math.max(0,v.duration-.05)}}}
                playsInline
              />
            ) : (
              <img
                src={mediaURL(preview.media)}
                alt={preview.node.title}
              />
            )}
          </div>
          {frameError && <p className="error" role="alert">{frameError}</p>}
          {preview.node.type === "video" && (
            <p>
              暂停在想保留的画面，可提取为图片
              {previewContinuation
                ? previewContinuation.previewHint
                : "保存到画布与素材库。"}
            </p>
          )}
          <div className="dialog-actions preview-actions">
            {preview.node.type === "video" && <>
              <button className="secondary" disabled={extracting} aria-busy={extractingTarget === "frame"} onClick={() => extractFrame(preview, false)}>
                {extractingTarget === "frame" ? "正在提取…" : "提取当前帧"}
              </button>
              {Boolean(previewContinuation) && (
                <button className="primary" disabled={extracting} aria-busy={extractingTarget === "next"} onClick={() => extractFrame(preview, true)}>
                  {extractingTarget === "next" ? "正在提取并创建镜头…" : previewContinuation!.previewButtonLabel}
                </button>
              )}
            </>}
            <a
              className="secondary"
              href={mediaURL(preview.media) + "?download=true"}
              download={
                canvasMediaDownloadFilename(preview.media, {
                  runs,
                  studio,
                  node: preview.node,
                  run: preview.run,
                }) || true
              }
            >
              <Download size={16} />
              下载
            </a>
          </div>
        </Modal>
        );
      })()}
      {confirm && (
        <Modal title="重新载入画布？" onClose={() => setConfirm(null)}>
          <p>将载入团队最新版本。请先下载需要保留的本地修改。</p>
          <div className="dialog-actions">
            <DismissButton className="secondary">取消</DismissButton>
            <button className="primary" onClick={() => confirm()}>
              重新载入
            </button>
          </div>
        </Modal>
      )}
      {showPendingBatches && (
        <Modal title="待确认的提交" onClose={() => setShowPendingBatches(false)}>
          <div className="fm-project-switcher-list">
            {pendingRequests.map(request => (
              <button type="button" key={request.uid} onClick={() => {
                setShowPendingBatches(false);
                setPrecheckTarget({ nodeIds: request.node_ids, stages: request.stages, uid: request.uid });
              }}>
                <span>{request.node_ids.map(id => nodeById.get(id)?.title || id).join("、")}</span>
                <small>{STAGE_LABELS.filter(stage => request.stages.includes(stage.id)).map(stage => stage.label).join("、")}
                  {request.expected_total_credits !== undefined && ` · ${request.expected_total_credits} 积分`}</small>
              </button>
            ))}
          </div>
        </Modal>
      )}
      {precheckTarget && (
        <Modal
          title={precheckTarget.title || "批量生成预检与积分确认"}
          wide
          locked={precheckSubmitting}
          onClose={() => setPrecheckTarget(null)}
        >
          <PrecheckCostModal
            userId={studio.me.id}
            workspace={project.workspace}
            projectId={project.id}
            revision={doc.revision.current}
            requestedUid={precheckTarget.uid}
            nodeIds={precheckTarget.nodeIds}
            title={precheckTarget.title}
            initialStages={precheckTarget.stages}
            onSubmitted={async (res, expectedRevision) => {
              if (res.revision !== undefined) await doc.refreshFromRemote();
              // F010/F027 (#9): Write back submitted narration_pending & dialogue_lines[].audio_pending
              // so completed batch audio jobs promote cleanly for playback and storyboard export.
              const narrMap = new Map<string, number>();
              const dlgMap = new Map<string, Map<string, number>>();
              for (const item of res.submitted) {
                if (item.stage === "narration") {
                  narrMap.set(item.node, item.job_id);
                } else if (item.stage === "dialogue" && item.line_id) {
                  let byLine = dlgMap.get(item.node);
                  if (!byLine) {
                    byLine = new Map();
                    dlgMap.set(item.node, byLine);
                  }
                  byLine.set(item.line_id, item.job_id);
                }
              }
              const hasAudio = narrMap.size > 0 || dlgMap.size > 0;
              const canAttachAudio = doc.revision.current === (res.revision ?? expectedRevision) &&
                !doc.hasUnsavedChanges();
              if (hasAudio && canAttachAudio) {
                doc.change((d) => ({
                  ...d,
                  document: {
                    ...d.document,
                    nodes: d.document.nodes.map((n) => {
                      const nextNarr = narrMap.get(n.id);
                      const nextDlg = dlgMap.get(n.id);
                      if (!nextNarr && !nextDlg) return n;
                      return {
                        ...n,
                        ...(nextNarr ? { narration_pending: nextNarr } : {}),
                        ...(nextDlg && n.dialogue_lines
                          ? {
                              dialogue_lines: n.dialogue_lines.map((l) =>
                                nextDlg.has(l.id)
                                  ? { ...l, audio_pending: nextDlg.get(l.id)! }
                                  : l,
                              ),
                            }
                          : {}),
                      };
                    }),
                  },
                }));
                await doc.flush();
              }
              await fetchRuns();
              notify(
                `已提交 ${res.submitted.length} 项任务（跳过 ${res.skipped.length} 项），合计冻结 ${res.exact_total_credits ?? res.total_credits} 积分` +
                (hasAudio && !canAttachAudio ? "。画布版本已变更，音频可在节点历史中查看。" : ""),
              );
            }}
            onClose={() => setPrecheckTarget(null)}
            onRecharge={openCredits}
            onSync={async () => {
              await doc.flush();
              await doc.refreshFromRemote();
            }}
            onBusyChange={setPrecheckSubmitting}
          />
        </Modal>
      )}
      {gridCropTarget && (
        <Modal
          key={activeGridCrop.current?.id}
          title="宫格构图单格裁切"
          wide
          onDismiss={() => activeGridCrop.current?.controller.abort()}
          onClose={() => setGridCropTarget(null)}
        >
          <GridCropModal
            mediaId={gridCropTarget.mediaId}
            defaultLayout={gridCropTarget.layout}
            onCrop={async (opts) => {
              const session = activeGridCrop.current;
              if (session?.value !== gridCropTarget) return false;
              const { signal } = session.controller;
              await doc.flush();
              if (signal.aborted) return false;
              const res = await api<{
                asset_id: string;
                width: number;
                height: number;
              }>(
                `/api/canvases/${project.id}/nodes/${gridCropTarget.nodeId}/grid-crop`,
                opts,
              );
              if (signal.aborted) return false;
              const src = doc.ref.current.document.nodes.find(
                (n) => n.id === gridCropTarget.nodeId,
              );
              const downstreamVideos = doc.ref.current.document.edges
                .filter((e) => e.source === gridCropTarget.nodeId)
                .map((e) =>
                  doc.ref.current.document.nodes.find((n) => n.id === e.target),
                )
                .filter((n): n is CanvasNode => Boolean(n && n.type === "video"));
              const nextIdx = doc.ref.current.document.nodes.length + 1;
              const cropped = newNode(
                "image",
                (src?.x ?? 0) + (src?.width ?? 320) + 64,
                src?.y ?? 0,
                nextIdx,
              );
              cropped.title = `${src?.title || "宫格"} · 格#${opts.row * opts.cols + opts.col + 1}`;
              cropped.media_id = res.asset_id;
              cropped.use_media = true;
              const downstreamIds = new Set(downstreamVideos.map((v) => v.id));
              doc.change((d) => ({
                ...d,
                document: {
                  ...d.document,
                  nodes: [
                    ...d.document.nodes.map((n) =>
                      downstreamIds.has(n.id)
                        ? {
                            ...n,
                            params: {
                              ...n.params,
                              h3: {
                                mode: "frames" as const,
                                first_frame: res.asset_id,
                                last_frame: n.params.h3?.last_frame ?? null,
                                video_audio: n.params.h3?.video_audio ?? [],
                              },
                            },
                          }
                        : n,
                    ),
                    cropped,
                  ],
                  edges: [
                    ...d.document.edges,
                    ...downstreamVideos.map((v) => ({
                      id: crypto.randomUUID(),
                      source: cropped.id,
                      target: v.id,
                    })),
                  ],
                },
              }));
              setSelected([cropped.id]);
              focusNodes([cropped.id]);
              notify(
                downstreamVideos.length
                  ? `已裁切单格并设为 ${downstreamVideos.length} 个下游视频分镜的首帧`
                  : "已裁切单格为独立参考图 / 首帧节点",
              );
              return true;
            }}
            onClose={() => setGridCropTarget(null)}
          />
        </Modal>
      )}
      {(surface === "document" || scriptWorkspaceMounted) && (
        <ScriptWorkspace
          ref={scriptWorkspaceRef}
          active={surface === "document"}
          workspace={project.workspace}
          userId={initial.me.id}
          canvasId={project.id}
          canvasTitle={doc.value.title}
          canvasDoc={doc.value.document}
          runs={runs}
          runsKnown={runsLoaded && !runsError}
          ensureFreshRuns={ensureFreshRuns}
          assets={studio.assets}
          defaultVideoModel={defaultVideoModel}
          defaultImageModel={defaultImageModel}
          externalOpenRequest={scriptJumpReq}
          onActiveScriptChange={setActiveScript}
          onChangeCanvasDoc={changeCanvasDocument}
          onSyncCanvas={doc.syncScript}
          onEditCanvasNode={(nodeId, patch, history) =>
            edit(nodeId, patch, history)
          }
          onFocusCanvasNode={openCanvasNode}
          onSwitchToCanvas={(focusIds) => {
            setSurface("canvas");
            if (focusIds?.length) {
              setSelected(focusIds);
              requestAnimationFrame(() => focusNodes(focusIds));
            }
          }}
          onSwitchCanvasProject={(targetCanvasId) => {
            void closeAndLeave("/canvas/" + targetCanvasId);
          }}
          onAssetUploaded={(asset) =>
            setStudio((s) => ({
              ...s,
              assets: [{ ...asset, owner: s.me.id }, ...s.assets],
            }))
          }
          onNotify={notify}
        />
      )}
      {!assistantOpen && (
        <button ref={assistantLauncher} type="button" className="fm-agent-orb" aria-label="AI 创作助手"
          onClick={e => openAssistant(e.currentTarget)}>
          <span className="fm-agent-orb-dot" aria-hidden="true" />
          <span className="fm-agent-orb-label">AI 创作助手</span>
        </button>
      )}
      {(assistantMounted || Boolean(stageChatHost && stageAssistantOpen)) && <FloatingCanvasAgent allowedModels={stageChatHost ? undefined : project.tool_models?.chat}
        onPose={session?.id === "pose" ? async reply => {
          const src=nodeById.get("source-1-1"),media=toolMedia("source-1-1","video");
          if (!src || !media) throw new Error("原视频已移除，请重新创建动作捕捉画布");
          const {poseStage}=await import("../studio/creative/film-frames");
          const stage=await poseStage(reply,media);
          if (!aliveRef.current) return;
          checkEditSource(src.id,media,1,1);
          savePose(stage,src);setAssistantOpen(false);await doc.flush();
        } : undefined} portalHost={stageChatHost}
        director={stageChatHost && toolNode?.workbench?.kind === "director" ? {
          node: toolNode.id,
          revision: doc.revision.current,
          apply: async (plan, basis) => {
            const apply = applyStagePlan.current;
            if (!apply) throw new Error("请先打开对应的 3D 导演台");
            await apply(plan, basis);
            dismissStageAssistant();
          },
        } : undefined}
        visible={stageChatHost ? stageAssistantOpen : assistantOpen}
        dismissLayerRef={dismissAssistantLayer}
        draftSuggestion={suggestion}
        runs={runById}
        onClose={stageChatHost ? dismissStageAssistant : dismissAssistant}
        workspace={project.workspace}
        userId={initial.me.id}
        isAdmin={studio.me.role === "admin"}
        projectId={project.id}
        configureHref={
          studio.me.role === "admin"
            ? workspaceURL(chatSettingsPath(studio))
            : undefined
        }
        onConfigureModels={
          studio.me.role === "admin"
            ? (e) => {
                if (
                  e.button === 0 &&
                  !e.altKey &&
                  !e.ctrlKey &&
                  !e.metaKey &&
                  !e.shiftKey
                ) {
                  e.preventDefault();
                  void closeAndLeave(chatSettingsPath(studio));
                }
              }
            : undefined
        }
        onRecharge={openCredits}
        selectedNodes={selectedNodes}
        activeScript={activeScript}
        canvasNodes={doc.value.document.nodes}
        flushScripts={(ids) =>
          scriptWorkspaceRef.current?.flushScripts(ids) ?? Promise.resolve()
        }
        getCanvasRevision={() => doc.flush()}
        onApplyChatToCanvas={(cid, message, mode, options) => {
          const apply = async () => {
            if (mode === "replace") {
              const precheck = resolveChatReplaceTarget({
                currentProjectId: project.id,
                nodes: doc.ref.current.document.nodes,
                messageContent: message.content,
                options,
              });
              const revision = await doc.flush();
              const postFlush = resolveChatReplaceTarget({
                currentProjectId: project.id,
                nodes: doc.ref.current.document.nodes,
                messageContent: message.content,
                options: {
                  ...options,
                  targetProject: project.id,
                  targetNode: precheck.nodeId,
                  expectedText: precheck.expectedText,
                },
              });
              const snapshot = JSON.stringify(doc.ref.current);
              const result = await chatRequest<
                Project & { applied_node: string }
              >(project.workspace, "/api/chats/" + cid + "/apply", {
                uid: options?.uid || crypto.randomUUID(),
                message: message.id,
                project: project.id,
                expected_revision: options?.expectedRevision ?? revision,
                mode: "replace",
                node: postFlush.nodeId,
                expected_text: postFlush.expectedText,
              });
              doc.acceptRemote(result, snapshot);
              return;
            }

            const revision = await doc.flush();
            const anchorId =
              (options?.targetProject === project.id
                ? options?.targetNode
                : undefined) || single?.id;
            const snapshot = JSON.stringify(doc.ref.current);
            const result = await chatRequest<
              Project & { applied_node: string }
            >(project.workspace, "/api/chats/" + cid + "/apply", {
              uid: options?.uid || crypto.randomUUID(),
              message: message.id,
              project: project.id,
              expected_revision: revision,
              mode: "new",
              ...(anchorId ? { node: anchorId } : {}),
            });
            doc.acceptRemote(result, snapshot);
          };
          const queued = textApplyQueue.current.then(apply);
          textApplyQueue.current = queued.catch(() => {});
          return queued;
        }}
        onCanvasSend={doc.prepareAssistantUndo}
        onCanvasRevision={doc.syncAssistantRevision}
      />}
      {reportConfirmation && (
        <Modal title="素材导入结果" onClose={() => reportConfirmation.finish(false)}>
          <p>{reportConfirmation.report.text}</p>
          <ul className="canvas-import-failures">{reportConfirmation.report.details.map((detail, i) => <li key={i}>{detail}</li>)}</ul>
          <p>{reportConfirmation.created && "目标画布已创建，可从项目菜单打开。"}浏览器无法把这份报告带到目标画布，请在此查看失败文件。</p>
          <div className="dialog-actions">
            <button className="secondary" onClick={() => reportConfirmation.finish(false)}>留在当前画布</button>
            <button className="primary" onClick={() => reportConfirmation.finish(true)}>{reportConfirmation.action}</button>
          </div>
        </Modal>
      )}
      {leaveFailure && !reportConfirmation && (
        <Modal
          title="保存失败，仍要离开？"
          locked={retryingLeave}
          onClose={() => {
            if (!leaveInFlight.current) setLeaveFailure(null);
          }}
        >
          <p className="error">{leaveFailure.message}</p>
          <p>当前修改尚未同步到服务器。{leaveFailure.retained
            ? "本地草稿已保留。画布或剧本文档仍可访问时，重新打开即可继续编辑。"
            : "浏览器无法保留本地草稿，离开后未保存的修改将丢失。"}</p>
          <div className="dialog-actions" style={{ flexWrap: "wrap" }}>
            <DismissButton className="secondary" disabled={retryingLeave}>
              取消
            </DismissButton>
            <button
              className="secondary"
              disabled={retryingLeave}
              onClick={() => downloadLocalBackup(doc.ref.current)}
            >
              下载本地副本
            </button>
            <button
              className="secondary"
              disabled={retryingLeave}
              aria-busy={leaveAction === "leave"}
              onClick={() => {
                const okCanvas =
                  leaveFailure.target.kind === "reload" ? true : doc.remember();
                const okScripts =
                  scriptWorkspaceRef.current?.rememberAll() ?? true;
                if (leaveFailure.retained && !(okCanvas && okScripts)) {
                  setLeaveFailure({ ...leaveFailure, retained: false });
                  return;
                }
                void guardedTransition(leaveFailure.target, leaveFailure.report, { save: false });
              }}
            >
              {leaveAction === "leave" ? "正在离开…" : "仍要离开"}
            </button>
            <button
              className="primary"
              disabled={
                retryingLeave ||
                (leaveFailure.target.kind !== "reload" &&
                  doc.status === "conflict") ||
                Boolean(scriptWorkspaceRef.current?.hasConflictChanges())
              }
              aria-busy={leaveAction === "save"}
              onClick={() => void guardedTransition(leaveFailure.target, leaveFailure.report)}
            >
              {leaveAction === "save" ? "正在重试保存…" : "重试保存"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
