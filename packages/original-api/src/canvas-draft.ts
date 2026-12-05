import { creativeTools } from "@fumiao/web-compat/creative-tools.js";
import { canvasNodeLimit, canvasEdgeLimit, canvasShotLimit, canvasNodeTextLimit } from "@fumiao/plugin-sdk/canvas-limits.js";
import { maxCanvasGridAxis } from "@fumiao/plugin-sdk/canvas-grid.js";
import { validCanvasImageSize, type CanvasImageSize } from "@fumiao/plugin-sdk/canvas-image-size.js";
import { validWorkbench, type Workbench } from "@fumiao/web-compat/canvas-workbench.js";
import { mediaQuoteFields } from "./drafts.js";
import {
  canvasExtensionSchema,
  validCanvasResult,
  type CanvasExtension,
} from "@fumiao/plugin-sdk/canvas-nodes.js";
import { requireValue } from "@fumiao/platform/security.js";
import type { DirectorProduction } from "@fumiao/web-compat/director.js";
import { MAX_SCRIPT_BYTES } from "@fumiao/web-compat/script-documents.js";
import { validateScriptBody } from "./script-records.js";
import { parseBody, type Field, type Fields } from "./validation.js";
const integer = (defaultValue?: unknown): Field => ({
  kind: "integer",
  finite: true,
  allowLargeInteger: true,
  ...(defaultValue !== undefined ? { default: defaultValue } : {}),
});
const literal = (
  values: (string | number)[],
  defaultValue?: unknown,
): Field => ({
  kind: "literal",
  values,
  pythonLiteral: true,
  ...(defaultValue !== undefined ? { default: defaultValue } : {}),
});
const list = (item: Field, max: number): Field => ({
  kind: "list",
  item,
  max,
  default: [],
});
const object = (fields: Fields): Field => ({
  kind: "object",
  fields,
  extra: true,
});
const text = (max: number, defaultValue?: string): Field => ({
  kind: "string",
  max,
  ...(defaultValue !== undefined ? { default: defaultValue } : {}),
});
const media: Field = {
  kind: "string",
  pattern: "^[a-f0-9]{32}$",
  strictPattern: true,
};
const identifier: Field = {
  kind: "string",
  pattern: "^[a-zA-Z0-9_-]{1,80}$",
  strictPattern: true,
};
const directorDigest: Field = {
  kind: "string",
  pattern: "^[a-f0-9]{64}$",
  strictPattern: true,
  optional: true,
};
const positive: Field = { ...integer(null), nullable: true, gt: 0 };
const h3Fields: Fields = {
  mode: literal(["reference", "frames"]),
  first_frame: { ...media, nullable: true, default: null },
  last_frame: { ...media, nullable: true, default: null },
  video_audio: list(media, 3),
};
export const canvasParamsFields: Fields = {
  h3: { ...object(h3Fields), nullable: true, default: null },
  h3_refs: list(media, 12),
  model: text(180, ""),
  flow_source_job: positive,
  ratio: literal(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"], "16:9"),
  quality: literal([480, 768], 480),
  seconds: { ...integer(5), min: -1, max: 120 },
  seed: { ...integer(null), nullable: true, min: 0, max: 2 ** 53 - 1 },
  sampling_steps: literal([16, 20, 32, 50], 20),
  fast_mode: { kind: "boolean", strict: false, default: false },
  resolution: literal(["1K", "2K", "4K"], "1K"),
  image_quality: literal(["low", "medium", "high"], "medium"),
};
export const dialogueLineFields: Fields = {
  id: identifier,
  speaker: text(40, ""),
  text: text(300, ""),
  pack_id: { ...media, nullable: true, optional: true },
  voice_id: { ...text(120), optional: true },
  model: { ...text(180), optional: true },
  instruction: { ...text(300), optional: true },
  audio_job: { ...positive, optional: true },
  audio_pending: { ...positive, optional: true },
  audio_stale: { ...list({ ...integer(), min: 1 }, 2), optional: true },
};
export const canvasBgmFields: Fields = {
  asset_id: { ...media, nullable: true, default: null },
  volume: { kind: "float", min: 0.02, max: 1, default: 0.35 },
  ducking: { kind: "boolean", strict: false, default: true },
  loop: { kind: "boolean", strict: false, default: true },
};
export const cinematographyFields: Fields = {
  shot_size: { ...text(40), optional: true },
  camera_angle: { ...text(40), optional: true },
  camera_movement: { ...text(40), optional: true },
  lighting: { ...text(40), optional: true },
  lens: { ...text(40), optional: true },
  mood: { ...text(40), optional: true },
};
export const canvasNodeFields: Fields = {
  narration_text: text(300, ""),
  narration_instruction: text(300, ""),
  narration_model: { ...text(80), optional: true },
  narration_job: positive,
  narration_pending: positive,
  audio_strategy: {
    ...literal(["replace", "keep_original", "mix"]),
    optional: true,
  },
  original_audio_gain: { kind: "float", min: 0, max: 1, optional: true },
  tail_inherited: { kind: "boolean", strict: false, optional: true },
  dialogue_lines: { ...list(object(dialogueLineFields), 20), optional: true },
  parent_id: { ...identifier, nullable: true, optional: true },
  edit_template: { kind: "boolean", strict: true, optional: true },
  repaint_template: { ...object({ reference_id: media, full_size_id: media }), optional: true },
  panoramic: { kind: "boolean", strict: true, optional: true },
  animated_poster: { kind: "boolean", strict: true, optional: true },
  poster_ratio: { kind: "float", strict: true, min: Number.MIN_VALUE, optional: true },
  output_size: { kind: "dictionary", optional: true },
  stack_collapsed: { kind: "boolean", strict: true, optional: true },
  generation_mode: {
    ...literal(["first_frame", "first_last_frame", "omni_ref", "grid_preview"]),
    optional: true,
  },
  grid_layout: { ...literal(["2x2", "3x3"]), nullable: true, optional: true },
  cinematography: {
    ...object(cinematographyFields),
    nullable: true,
    optional: true,
  },
  workbench: { kind: "dictionary", optional: true },
  reference_order: { kind: "list", item: media, max: 12, optional: true },
  tags: { kind: "list", item: literal(["mint", "blue", "purple", "orange", "yellow"]), max: 5, optional: true },
  extra_params: { kind: "dictionary", nullable: true, optional: true },
  asset_packs: list(
    object({ id: media, revision: { ...integer(), min: 1 } }),
    9,
  ),
  id: identifier,
  type: literal(["text", "image", "video", "audio", "sticky", "plugin", "group"]),
  extension: { kind: "dictionary", optional: true },
  title: text(80, ""),
  x: { kind: "float", min: -100000, max: 100000 },
  y: { kind: "float", min: -100000, max: 100000 },
  width: { kind: "float", min: 160, max: 3200, default: 320 },
  height: { kind: "float", min: 100, max: 3200, default: 240 },
  text: text(canvasNodeTextLimit, ""),
  prompt: text(canvasNodeTextLimit, ""),
  color: literal(
    ["none", "mint", "blue", "purple", "orange", "yellow"],
    "none",
  ),
  media_id: { ...media, nullable: true, default: null },
  active_job: positive,
  use_media: { kind: "boolean", strict: false, default: false },
  params: {
    ...object(canvasParamsFields),
    default: parseBody({}, canvasParamsFields, true),
  },
};
export const canvasDocumentFields: Fields = {
  schemaVersion: literal([1], 1),
  nodes: list(object(canvasNodeFields), canvasNodeLimit),
  edges: list(
    object({
      id: identifier,
      source: text(80),
      target: text(80),
      sourcePort: { ...text(32), optional: true },
      targetPort: { ...text(32), optional: true },
    }),
    canvasEdgeLimit,
  ),
  shots: { ...list({ kind: "string" }, canvasShotLimit), nullable: true, default: null },
  director: {
    kind: "object",
    optional: true,
    extra: true,
    fields: {
      script_id: media,
      script_revision: { ...integer(), min: 1, max: 2 ** 31 - 1 },
      shot_ids: { kind: "list", item: identifier, max: canvasShotLimit },
      order_basis: directorDigest,
      shots: {
        kind: "list",
        max: canvasShotLimit,
        optional: true,
        item: {
          kind: "object",
          extra: true,
          fields: {
            node_id: identifier,
            source: { kind: "dictionary", item: directorDigest, optional: true },
            story_basis: directorDigest,
            material_basis: directorDigest,
            adoption_basis: directorDigest,
          },
        },
      },
    },
  },
  bgm: { ...object(canvasBgmFields), nullable: true, optional: true },
  bgm_applied_job: { ...integer(), nullable: true, gt: 0, optional: true },
  loudnorm: { kind: "boolean", strict: false, optional: true },
};
export const canvasNewFields: Fields = {
  title: { ...text(80, "未命名画布"), min: 1 },
  template: {
    ...literal(["event", "product", "portrait"], null),
    nullable: true,
  },
  ratio: literal(["16:9", "9:16"], "16:9"),
};
export const canvasSaveFields: Fields = {
  expected_revision: { ...integer(), min: 1 },
  expected_script_id: { ...media, optional: true },
  expected_script_revision: { ...integer(), min: 1, exactInteger: true, optional: true },
  script_body_md: { ...text(MAX_SCRIPT_BYTES), optional: true },
  title: { ...text(80), min: 1 },
  document: object(canvasDocumentFields),
};
export function isCreativeLaunch(value: unknown): boolean {
  return !!value && typeof value === "object" && Object.hasOwn(value, "tool");
}
export const creativeCanvasFields: Fields = {
      uid: { kind: "uuid" },
      tool: { kind: "literal", values: Object.keys(creativeTools) },
      document: canvasSaveFields.document,
      film: {
        kind: "object",
        optional: true,
        fields: {
          seconds: { kind: "float", min: 1, max: 60, finite: true },
          start: { kind: "float", min: 0, max: 600, finite: true },
          end: { kind: "float", min: 0, max: 600, finite: true },
          ratio: {
            kind: "literal",
            values: ["1:1", "16:9", "9:16", "4:3", "3:4"],
          },
          x: { kind: "float", min: 0, max: 1, finite: true },
          y: { kind: "float", min: 0, max: 1, finite: true },
        },
      },
    };
export const canvasRevisionFields: Fields = {
  expected_revision: { ...integer(), min: 1 },
};
export const canvasExactRevisionFields: Fields = {
  expected_revision: {
    ...canvasRevisionFields.expected_revision,
    exactInteger: true,
  },
};
export const canvasPluginRunFields: Fields = {
  ...canvasExactRevisionFields,
  uid: { kind: "uuid" },
};
export const storyboardExportFields: Fields = {
  exporter: text(120, "storyboard/mp4"),
  scope: literal(["canvas", "episode"], "canvas"),
  script_revision: { ...integer(), min: 1, exactInteger: true, optional: true },
  use_confirmed_script: { kind: "boolean", strict: true, optional: true },
  uid: { kind: "uuid" },
  bgm_asset: { ...media, nullable: true, optional: true },
  bgm_volume: { kind: "float", min: 0.02, max: 1, optional: true },
  bgm_ducking: { kind: "boolean", strict: false, optional: true },
  loudnorm: { kind: "boolean", strict: false, optional: true },
  ...canvasExactRevisionFields,
};
export const canvasDialogueRunFields: Fields = {
  ...canvasExactRevisionFields,
  price_revision: {
    ...integer(null),
    nullable: true,
    min: 1,
    exactInteger: true,
  },
  uid: { kind: "uuid" },
  line_id: { ...identifier, optional: true },
};
export const canvasBgmRunFields: Fields = {
  uid: { kind: "uuid" },
  model: { kind: "string", min: 1, max: 80 },
  prompt: { kind: "string", min: 1, max: 300 },
  instruction: { kind: "string", max: 300, default: "" },
  params: { kind: "dictionary", optional: true },
  price_revision: {
    ...integer(null),
    nullable: true,
    min: 1,
    exactInteger: true,
  },
};
export const canvasRunFields: Fields = {
  ...mediaQuoteFields,
  ...canvasExactRevisionFields,
  price_revision: {
    ...integer(null),
    nullable: true,
    min: 1,
    exactInteger: true,
  },
  uid: { kind: "uuid" },
};
export const canvasCandidatesFields: Fields = {
  ...canvasRunFields,
  count: literal([1, 2], 1),
  expected_refs: { kind: "list", item: media, max: 12, optional: true },
};
const batchStageField = literal(["image", "video", "narration", "dialogue"]);
const directorBatchFields: Fields = {
  director: {
    kind: "object",
    optional: true,
    extra: true,
    fields: {
      script_revision: { kind: "integer", min: 1, max: 2 ** 31 - 1 },
      use_confirmed_script: { kind: "boolean", strict: true, optional: true },
      targets: {
        kind: "list",
        item: object({
          node_id: identifier,
          stage: batchStageField,
          line_id: { ...identifier, optional: true },
        }),
        min: 1,
        max: 480,
      },
    },
  },
};
export const canvasBatchPrecheckFields: Fields = {
  expected_revision: { ...integer(null), nullable: true, min: 1 },
  node_ids: { ...list(identifier, 120), min: 1 },
  retry_of: { kind: "uuid", optional: true },
  stages: {
    ...list(batchStageField, 4),
    default: ["image", "video"],
  },
  ...directorBatchFields,
};
export const canvasBatchRunFields: Fields = {
  ...canvasBatchPrecheckFields,
  ...canvasRunFields,
  precheck_token: { kind: "string", max: 128, optional: true },
  expected_total_credits: { kind: "credits", min: 0, max: 100_000_000, optional: true },
  receipt_only: { kind: "boolean", optional: true },
  executable_keys: {
    kind: "list",
    item: { kind: "string", min: 1, max: 160 },
    max: 480,
    optional: true,
  },
};
export function canvasBatchFields(value: unknown, fields: Fields): Fields {
  if (value && typeof value === "object" && Object.hasOwn(value, "director")) {
    const { node_ids: _nodes, stages: _stages, retry_of: _retry, ...director } = fields;
    return director;
  }
  return fields;
}
export const canvasGridCropFields: Fields = {
  rows: literal([2, 3], 3),
  cols: literal([2, 3], 3),
  row: { ...integer(0), min: 0, max: 2 },
  col: { ...integer(0), min: 0, max: 2 },
};
export const canvasGridSplitFields: Fields = {
  media_id: media,
  rows: { ...integer(), min: 1, max: maxCanvasGridAxis },
  cols: { ...integer(), min: 1, max: maxCanvasGridAxis },
};
export const batchQuoteItemFields: Fields = {
  refs: { kind: "list", item: media, max: 12, optional: true },
  canvas_tail: { ...object({ project: media, parent: identifier }), optional: true },
  reference_count: { ...integer(), min: 0, max: 12, optional: true },
  params: { kind: "dictionary", optional: true },
  kind: literal(["image", "video", "audio"]),
  model: text(180, ""),
  seconds: { ...integer(5), min: -1, max: 120, optional: true },
  quality: { ...literal([480, 768]), optional: true },
  resolution: { ...literal(["1K", "2K", "4K"]), optional: true },
  image_quality: { ...literal(["low", "medium", "high"]), optional: true },
  ratio: {
    ...literal(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]),
    optional: true,
  },
  count: { ...integer(1), min: 1, max: 20, optional: true },
};
export const batchQuoteFields: Fields = {
  items: { ...list(object(batchQuoteItemFields), 120), min: 1 },
};
export type CanvasParams = {
  h3: {
    mode: "reference" | "frames";
    first_frame: string | null;
    last_frame: string | null;
    video_audio: string[];
  } | null;
  h3_refs: string[];
  model: string;
  flow_source_job: number | null;
  ratio: string;
  quality: number;
  seconds: number;
  seed: number | null;
  sampling_steps: number;
  fast_mode: boolean;
  resolution: string;
  image_quality: string;
};
export type DialogueLine = {
  id: string;
  speaker: string;
  text: string;
  pack_id?: string | null;
  voice_id?: string;
  model?: string;
  instruction?: string;
  audio_job?: number | null;
  audio_pending?: number | null;
  audio_stale?: number[];
};
export type CanvasBgm = {
  asset_id: string | null;
  volume: number;
  ducking: boolean;
  loop: boolean;
};
export type CinematographySpec = {
  shot_size?: string;
  camera_angle?: string;
  camera_movement?: string;
  lighting?: string;
  lens?: string;
  mood?: string;
};
export type CanvasGenerationMode =
  | "first_frame"
  | "first_last_frame"
  | "omni_ref"
  | "grid_preview";
export type CanvasNode = {
  narration_text: string;
  narration_instruction: string;
  narration_model?: string;
  narration_job: number | null;
  narration_pending: number | null;
  audio_strategy?: "replace" | "keep_original" | "mix";
  original_audio_gain?: number;
  tail_inherited?: boolean;
  dialogue_lines?: DialogueLine[];
  parent_id?: string | null;
  stack_collapsed?: boolean;
  edit_template?: boolean;
  repaint_template?: { reference_id: string; full_size_id: string };
  panoramic?: boolean;
  animated_poster?: boolean;
  poster_ratio?: number;
  output_size?: CanvasImageSize;
  generation_mode?: CanvasGenerationMode;
  grid_layout?: "2x2" | "3x3" | null;
  cinematography?: CinematographySpec | null;
  workbench?: Workbench;
  reference_order?: string[];
  tags?: string[];
  extra_params?: Record<string, unknown> | null;
  asset_packs: { id: string; revision: number }[];
  id: string;
  type: "text" | "image" | "video" | "audio" | "sticky" | "plugin" | "group";
  extension?: CanvasExtension;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  prompt: string;
  color: string;
  media_id: string | null;
  active_job: number | null;
  use_media: boolean;
  params: CanvasParams;
};
export type CanvasDocument = {
  schemaVersion: 1;
  nodes: CanvasNode[];
  edges: {
    id: string;
    source: string;
    target: string;
    sourcePort?: string;
    targetPort?: string;
  }[];
  shots?: string[];
  director?: DirectorProduction;
  bgm?: CanvasBgm | null;
  bgm_applied_job?: number | null;
  loudnorm?: boolean;
};
/** Pydantic excludes shots only when None; an explicit empty list stays visible. */
export function canvasDocumentValue(
  value: Record<string, any>,
): CanvasDocument {
  const result = { ...value };
  for (const node of result.nodes) {
    if (node.reference_order?.length === 0) delete node.reference_order;
    if (node.tags?.length === 0) delete node.tags;
    if (node.repaint_template &&
        (node.type !== "image" || !node.edit_template || node.repaint_template.reference_id !== node.media_id))
      delete node.repaint_template;
    requireValue(node.animated_poster === undefined || node.type === "video", 422, "动态海报须保存在视频节点上");
    requireValue(node.poster_ratio === undefined || node.animated_poster === true, 422, "原图比例须保存在动态海报上");
    if (node.output_size !== undefined) {
      requireValue(
        node.type === "image" && validCanvasImageSize(node.output_size),
        422,
        "图片输出尺寸无效",
      );
      node.output_size = {
        width: node.output_size.width,
        height: node.output_size.height,
      };
    }
    requireValue(
      (node.type === "plugin") === (node.extension !== undefined),
      422,
      "插件节点声明无效",
    );
    if (node.workbench) requireValue(validWorkbench(node.workbench, node.type), 422, "画布工具参数无效");
    if (node.extension) {
      const parsed = canvasExtensionSchema.safeParse(node.extension);
      requireValue(parsed.success, 422, "插件节点参数无效");
      const { definition, result: outputs } = parsed.data;
      requireValue(
        !outputs || validCanvasResult(definition.outputs, outputs),
        422,
        "插件节点输出无效",
      );
      node.extension = parsed.data;
    }
  }
  if (result.shots === null) delete result.shots;
  return result as CanvasDocument;
}
export function parseCanvasDocument(value: unknown): CanvasDocument {
  return canvasDocumentValue(
    parseBody({ document: value }, { document: object(canvasDocumentFields) })
      .document,
  );
}
export function parseCanvasSave(value: unknown) {
  const body = parseBody(value, canvasSaveFields, true);
  const id = body.expected_script_id as string | undefined;
  const revision = body.expected_script_revision as number | undefined;
  const markdown = body.script_body_md as string | undefined;
  requireValue(id === undefined || revision !== undefined, 400, "同步画布需要提供源剧本版本");
  let scriptUpdate;
  if (markdown !== undefined) {
    requireValue(id !== undefined && revision !== undefined, 400, "更新镜头标记需要提供源剧本及版本");
    validateScriptBody(markdown);
    scriptUpdate = { id, revision, markdown };
  }
  return {
    expected_revision: body.expected_revision as number,
    scriptGuard: revision === undefined ? undefined : { id, revision },
    scriptUpdate,
    title: body.title as string,
    document: canvasDocumentValue(body.document),
  };
}
