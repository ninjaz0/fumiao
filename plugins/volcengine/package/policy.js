import {
  originalParent,
  OriginalSubmissionError,
} from "@fumiao/plugin-sdk/submission-errors.js";
import { validValue } from "@fumiao/plugin-sdk/model-form.js";
import { sizes } from "./sizes.js";

const namespace = (d) => "-volcengine-" + d.kind;
function parameters(d) {
  const fields = MODEL_FORMS[d.model].fields;
  const params = { ...d.params };
  for (const key of Object.keys(params)) {
    if (key.startsWith("script_")) {
      delete params[key];
      continue;
    }
    if (!Object.hasOwn(fields, key))
      throw new OriginalSubmissionError("未知即梦参数");
  }
  for (const [key, field] of Object.entries(fields)) {
    if (!Object.hasOwn(params, key)) {
      params[key] =
        d.provided?.includes(key) && d[key] != null ? d[key] : field.default;
    }
    if (!validValue(field, params[key]))
      throw new OriginalSubmissionError(field.title + "不在支持范围内");
  }
  return params;
}
const failure = (error) => ({ receipt: { state: "failed", error } });
const unknown = (note) => ({
  disposition: { action: "fail", uncertain: true, interrupted: true, note },
});
const task = "/contents/generations/tasks";
const safeId = (id) =>
  typeof id === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(id);
const artifact = (url) =>
  typeof url === "string" && url.startsWith("https://") && url.length <= 65536;
export default {
  modelForm: (m) => MODEL_FORMS[m.id],
  namespace,
  validate(d, phase) {
    if (!d.prompt.trim()) throw new OriginalSubmissionError("请输入提示词");
    if (d.h3 || d.flow_source_job)
      throw new OriginalSubmissionError("即梦请按顺序提供首帧和尾帧");
    if (phase !== "prepare") return;
    const params = parameters(d);
    if (
      d.kind === "image" &&
      (d.refs.length + params.n > 15 || new Set(d.refs).size !== d.refs.length)
    )
      throw new OriginalSubmissionError(
        "请使用不同的参考图，参考图和组图上限合计不能超过 15 张",
      );
    if (d.kind === "video" && d.refs.length > 2)
      throw new OriginalSubmissionError("视频仅支持一张首帧，或一对首尾帧");
  },
  plan(d) {
    return {
      namespace: namespace(d),
      refs: d.refs,
      roles: ["ref", "image"],
      parentKind: d.kind,
      missing: { status: 404, message: "参考图不存在或无权访问" },
      requireConfigured: "请先配置方舟服务",
      referenceBytes: {
        max: 46 * 1024 * 1024,
        message: "参考图总大小超过 46 MiB，请压缩后提交",
      },
    };
  },
  async prepare(d, r, host) {
    originalParent(d, r.parent, d.kind);
    for (const ref of r.references) {
      if (
        !["image/png", "image/jpeg", "image/webp"].includes(ref.mime) ||
        ref.size >= 30000000
      )
        throw new OriginalSubmissionError(
          "请使用小于 30 MB 的 PNG、JPEG 或 WebP 图片",
        );
      const { width: w, height: h } = ref;
      if (
        d.kind === "video" &&
        (Math.min(w, h) < 300 ||
          Math.max(w, h) > 6000 ||
          w / h < 0.4 ||
          w / h > 2.5)
      )
        throw new OriginalSubmissionError(
          "首尾帧边长应为 300–6000 像素，宽高比应在 0.4–2.5 之间",
        );
      if (
        d.kind === "image" &&
        (w * h < 512 * 512 ||
          w * h > 6000 * 6000 ||
          w / h < 1 / 16 ||
          w / h > 16)
      )
        throw new OriginalSubmissionError("请检查参考图像素总数与宽高比");
    }
    await host.task.capacity();
    const params = parameters(d);
    return {
      params,
      references: r.references.map((ref) => ref.id),
      view: {
        params,
        ratio: params.ratio,
        quality:
          d.kind === "video"
            ? parseInt(params.resolution)
            : parseInt(params.resolution) * 1024,
        seconds: params.seconds ?? 0,
        sampling_steps: 0,
        seed: params.seed,
        width: 0,
        height: 0,
        image_quality: "standard",
        audio_settings: {},
        h3_inputs: {},
      },
    };
  },
  estimate(d) {
    return {
      model: d.model,
      kind: d.kind,
      params: parameters(d),
      references: [],
    };
  },
  configuration() {
    return {};
  },
  project() {
    return {};
  },
  timingFeatures() {
    return {};
  },
  requestCapacity() {
    return null;
  },
  queuePlan() {
    return {};
  },
  async serviceProbe(host) {
    const reply = await host.service.read("/models");
    return { ready: reply.status === 200 };
  },
  queueHealth() {
    return { ready: true };
  },
  request({ kind, prompt, params, references, remoteId }) {
    if (remoteId) {
      if (kind !== "video" || !safeId(remoteId))
        throw new Error("无效方舟任务编号");
      return { path: task + "/" + remoteId, timeoutMs: 15000 };
    }
    const common = {
      model: "$configuredModel",
      ...(params.seed === -1 ? {} : { seed: params.seed }),
    };
    if (kind === "image") {
      const group = params.n > 1;
      return {
        path: "/images/generations",
        timeoutMs: 540000,
        body: {
          ...common,
          prompt,
          size: sizes[params.ratio][
            ["1K", "2K", "4K"].indexOf(params.resolution)
          ],
          response_format: "url",
          stream: false,
          ...(references.length
            ? { image: references.map((ref) => ref.value) }
            : {}),
          sequential_image_generation: group ? "auto" : "disabled",
          ...(group
            ? { sequential_image_generation_options: { max_images: params.n } }
            : {}),
        },
      };
    }
    return {
      path: task,
      timeoutMs: 60000,
      body: {
        ...common,
        duration: params.seconds,
        resolution: params.resolution,
        ratio: params.ratio,
        content: [
          { type: "text", text: prompt },
          ...references.map((ref, i) => ({
            type: "image_url",
            image_url: { url: ref.value },
            role: i === 0 ? "first_frame" : "last_frame",
          })),
        ],
      },
    };
  },
  result(reply, remoteId, { kind, params }) {
    let data;
    try {
      data = JSON.parse(reply.text);
    } catch {}
    if (remoteId) {
      if ([400, 401, 403, 404, 410].includes(reply.status))
        return unknown("方舟原任务无法查询，请核对原单");
      if (!data || reply.status !== 200)
        return { disposition: { action: "poll" } };
      if (data.id !== remoteId) return unknown("方舟回执与原任务编号不符");
      if (["failed", "expired", "cancelled"].includes(data.status))
        return failure("方舟视频生成失败、已过期或已取消");
      if (["running", "queued"].includes(data.status))
        return { disposition: { action: "poll" } };
      if (data.status === "succeeded" && artifact(data.content?.video_url))
        return {
          receipt: {
            state: "completed",
            artifacts: [{ url: data.content.video_url }],
          },
        };
      return unknown("方舟视频回执缺少可用成品，请核对原单");
    }
    if (reply.status >= 400 && reply.status < 500 && reply.status !== 408)
      return failure("方舟拒绝了请求，请检查接入点、权限、限流和生成参数");
    if (reply.status >= 200 && reply.status < 300 && data) {
      if (kind === "video" && safeId(data.id))
        return {
          receipt: { state: "pending", remoteId: data.id },
          note: "方舟视频生成中",
        };
      if (kind === "image" && Array.isArray(data.data)) {
        const urls = [
          ...new Set(data.data.map((item) => item?.url).filter(artifact)),
        ];
        if (urls.length && urls.length <= params.n)
          return {
            receipt: {
              state: "completed",
              artifacts: urls.map((url) => ({ url })),
            },
          };
        if (!urls.length && data.data.every((item) => item?.error))
          return failure("方舟没有生成图片");
      }
    }
    return unknown("方舟受理结果未知，请核对原单后再操作");
  },
  artifact(url) {
    return { external: url, timeoutMs: 90000 };
  },
  downloadError(reason, recovering) {
    return {
      note: "方舟成品下载失败",
      disposition: reason === "oversized" || recovering ? "failed" : "retry",
    };
  },
};
