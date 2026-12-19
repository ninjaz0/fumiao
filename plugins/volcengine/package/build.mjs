import { packageRequestPolicy } from "../../../scripts/package-request-policy.mjs";
import { sizes } from "./sizes.js";

const ratios = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"];
const select = (title, values, initial) => ({
  type: "string",
  title,
  enum: values,
  default: initial,
});
const seed = {
  type: "integer",
  title: "随机种子（-1 随机）",
  minimum: -1,
  maximum: 2147483647,
  default: -1,
};
const models = [
  {
    id: "jimeng-seedream",
    label: "即梦 Seedream 4.0",
    kind: "image",
    max: 14,
    fields: {
      ratio: select("画幅", Object.keys(sizes), "16:9"),
      resolution: select("分辨率", ["1K", "2K", "4K"], "2K"),
      n: {
        type: "integer",
        title: "组图上限",
        enum: Array.from({ length: 15 }, (_, i) => i + 1),
        minimum: 1,
        maximum: 15,
        default: 1,
      },
      seed: { ...seed, title: "随机种子（仅兼容端点，-1 随机）" },
    },
  },
  {
    id: "jimeng-seedance",
    label: "即梦 Seedance 2.0",
    kind: "video",
    max: 2,
    fields: {
      ratio: select("画幅", [...ratios, "adaptive"], "16:9"),
      resolution: select("分辨率", ["480p", "720p", "1080p"], "720p"),
      seconds: {
        type: "integer",
        title: "时长（秒）",
        enum: Array.from({ length: 12 }, (_, i) => i + 4),
        minimum: 4,
        maximum: 15,
        default: 5,
      },
      seed,
    },
  },
];
const configFields = Object.fromEntries(
  models.map((m) => [
    "modelId_" + m.id,
    {
      type: "string",
      title: m.label + " 接入点或模型 ID",
      writeOnly: true,
      pattern: "^[A-Za-z0-9._-]{1,180}$",
    },
  ]),
);
const bindings = models.map(({ id, kind }) => ({ model: id, kind }));
const manifest = {
  id: "volcengine",
  label: "即梦 · 火山方舟",
  contractVersion: 1,
  mode: "request",
  configSchema: {
    type: "object",
    additionalProperties: false,
    required: ["baseUrl", "apiKey", ...Object.keys(configFields)],
    properties: {
      baseUrl: { type: "string", title: "方舟 API 根地址（含 /api/v3）" },
      apiKey: {
        type: "string",
        title: "Ark API Key",
        minLength: 1,
        writeOnly: true,
      },
      ...configFields,
    },
  },
  models: models.map(({ id, label, kind, max, fields }, i) => ({
    id,
    label,
    kind,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: Object.keys(fields),
      properties: fields,
      "x-references": { min: 0, max, types: ["image"] },
    },
    studio: {
      order: 80 + i,
      priceOrder: 800 + i,
      descriptor: {
        kind,
        label,
        priceMultiplier: kind === "image" ? "n" : "seconds",
        ...(kind === "image"
          ? { maxImageReferences: max }
          : { orderedFrames: true }),
      },
      prices: fields.resolution.enum.map((resolution) => ({
        tier: resolution,
        label: resolution + (kind === "image" ? " · 每张" : " · 每秒"),
        amount: null,
        match: {
          type: "object",
          required: ["resolution"],
          properties: { resolution: { const: resolution } },
        },
      })),
    },
  })),
  canvas: { version: 1, models: bindings },
  canvasSubmission: { version: 1, models: bindings },
  artifactDownload: { version: 1 },
  requestLifecycle: {
    version: 3,
    honorImageEnabled: false,
    cancelDisabled: true,
    referenceKinds: ["ref", "image"],
    queueOrder: "fifo",
    progressUpdatesHealth: false,
    recordCancelledRun: false,
    preferFinalizing: false,
    requireConfigured: true,
    atomicReferences: false,
    resumeAccepted: true,
    holdUncertain: true,
    cancelOnlyWhenAvailable: false,
    executionDeadlineMs: 600000,
    notes: {
      submitting: "正在提交方舟任务",
      unavailable: "正在等待方舟服务",
      inputUnavailable: "参考图不可用",
      inputFailed: "参考图准备失败",
      saveFailed: "方舟成品未能保存",
      recoverySaveFailed: "方舟成品恢复失败",
      submitFailed: "方舟请求失败",
      unknownSubmission: "方舟受理结果未知，请核对原单",
      disabled: "账号已停用",
    },
  },
};
function modelForm(m) {
  const fields = m.inputSchema.properties;
  return {
    parameterObject: true,
    fields,
    required: Object.keys(fields),
    priceMultiplier: m.studio.descriptor.priceMultiplier,
    tiers: m.studio.prices.map(({ tier }) => ({
      tier,
      when: { resolution: [tier] },
    })),
    ...(m.kind === "video" ? { frameRoles: { first: true, last: true } } : {}),
    references: {
      min: 0,
      max: m.inputSchema["x-references"].max,
      ...(m.kind === "image"
        ? {
            conditionalLimits: fields.n.enum.slice(1).map((n) => ({
              when: { n: [n] },
              max: 15 - n,
              reason: "参考图和组图上限合计不能超过 15 张",
            })),
          }
        : {}),
    },
  };
}
await packageRequestPolicy(
  { manifest, modelForm },
  process.argv[2],
  {
    imageFormat: "方舟图片格式或尺寸无效",
    imageDecode: "方舟图片无法解码",
    video: "方舟视频无法完整解码",
    failed: "方舟成品验收失败",
  },
  { artifactOrigins: ["https://*.volces.com"] },
);
