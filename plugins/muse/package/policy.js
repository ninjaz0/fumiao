import { requestWorkbench } from "@fumiao/plugin-sdk/request-workbench.js";
import { pythonStrip } from "@fumiao/plugin-sdk/python-text.js";
import { pythonJsonText } from "@fumiao/plugin-sdk/json.js";
import { splitArtifactUrl } from "@fumiao/plugin-sdk/artifact-url.js";
import { healthInteger, healthTruthy } from "@fumiao/plugin-sdk/health.js";
import {
  submissionPolicy,
  estimatePolicy,
  statePolicy,
  timingFeatures,
} from "../src/studio-policies.ts";
import { museCapacity } from "../src/queue-policy.ts";
import { museClockReport } from "../src/clock-report.ts";

const IMAGE_QUEUE_LIMIT = 8;
const isKnownNonImageKind = (kind) =>
  typeof kind === "string" && kind !== "image";
const compareQueueJobs = (a, b) =>
  typeof a.id === "number" && typeof b.id === "number"
    ? a.id - b.id
    : String(a.id) < String(b.id)
      ? -1
      : String(a.id) > String(b.id)
        ? 1
        : 0;
const laneRank = (lane) => lane.median ?? Infinity;
function validRemaining(eta) {
  return (
    eta &&
    eta.low != null &&
    eta.median != null &&
    eta.high != null &&
    !eta.overdue
  );
}
function buildPoolLanes(limit, busyEtas) {
  const k = Math.max(1, limit);
  const b = busyEtas.length;
  if (b === 0) {
    return Array.from({ length: k }, () => ({ low: 0, median: 0, high: 0 }));
  }
  const known = busyEtas
    .filter(validRemaining)
    .map((eta) => ({ low: eta.low, median: eta.median, high: eta.high }));
  const sortNums = (key) => known.map((x) => x[key]).sort((x, y) => x - y);
  const lows = sortNums("low");
  const medians = sortNums("median");
  const highs = sortNums("high");
  // Treat unknown/overdue remaining times conservatively as +Infinity (sorted last):
  // when B > K, Kth-from-end order statistics reflect that B - K + 1 jobs must finish before active < K.
  const orderedBusy = Array.from({ length: b }, (_, idx) =>
    idx < known.length
      ? { low: lows[idx], median: medians[idx], high: highs[idx] }
      : { low: null, median: null, high: null },
  );
  if (b >= k) {
    return orderedBusy.slice(b - k);
  }
  return [
    ...Array.from({ length: k - b }, () => ({ low: 0, median: 0, high: 0 })),
    ...orderedBusy,
  ];
}
function externalImageCount(context) {
  const ownIds = new Set(
    context.jobs
      .filter((j) => j.status === "running" && j.remoteId)
      .map((j) => j.remoteId),
  );
  // Deduct known external image tasks and conservatively treat untyped external tasks as potential images.
  return (context.health.tasks || []).filter(
    (t) => !ownIds.has(t.id) && !isKnownNonImageKind(t.kind),
  ).length;
}
function localImageLimit(context, shared) {
  return Math.min(
    shared,
    Math.max(0, IMAGE_QUEUE_LIMIT - externalImageCount(context)),
  );
}
function normalizeQueueTaskKind(task) {
  if (["image", "video", "audio", "chat"].includes(task.kind)) return task.kind;
  if (typeof task.object === "string") {
    if (task.object.startsWith("image")) return "image";
    if (task.object.startsWith("video")) return "video";
  }
  return undefined;
}
function earliestLane(lanes) {
  return lanes.reduce((a, b) => (laneRank(b) < laneRank(a) ? b : a));
}
function pickLaneForStart(lanes, reqRank) {
  const ready = lanes.filter((l) => laneRank(l) <= reqRank);
  return ready.length
    ? ready.reduce((a, b) => (laneRank(b) > laneRank(a) ? b : a))
    : earliestLane(lanes);
}
const muse21QueuePolicy = {
  requestCapacity(context) {
    if (
      !context.health.ready ||
      context.stamp - (context.health.checked ?? 0) >= 90
    )
      return 0;
    const shared = museCapacity(context);
    if (isKnownNonImageKind(context.job?.kind)) return shared;
    const activeNonImage = context.jobs.filter(
      (j) => j.status === "running" && isKnownNonImageKind(j.kind),
    ).length;
    return Math.min(shared, activeNonImage + localImageLimit(context, shared));
  },
  queuePlan(context, tools) {
    const { health, jobs, runs, stamp, connectionLimits } = context,
      available = health.ready && stamp - (health.checked ?? 0) < 90,
      capacity = museCapacity(context),
      imageCap = localImageLimit(context, capacity);
    const busy = jobs.filter(
      (j) => j.status === "running" && runs[j.id]?.phase !== "queued",
    );
    const sharedBusyEtas = [];
    const imageBusyEtas = [];
    const connBusyEtas = new Map();
    for (const job of busy) {
      const eta = tools.remaining(job);
      sharedBusyEtas.push(eta);
      if (!isKnownNonImageKind(job.kind)) imageBusyEtas.push(eta);
      if (job.connection) {
        if (!connBusyEtas.has(job.connection))
          connBusyEtas.set(job.connection, []);
        connBusyEtas.get(job.connection).push(eta);
      }
    }
    const sharedLanes = buildPoolLanes(capacity, sharedBusyEtas);
    const imageLanes = buildPoolLanes(imageCap, imageBusyEtas);
    const connLanes = new Map();
    if (connectionLimits && typeof connectionLimits === "object") {
      for (const [cid, limit] of Object.entries(connectionLimits)) {
        if (typeof limit === "number" && Number.isFinite(limit)) {
          connLanes.set(cid, buildPoolLanes(limit, connBusyEtas.get(cid) || []));
        }
      }
    }
    const plans = {};
    let ahead = 0;
    for (const job of jobs
      .filter(
        (j) =>
          j.status === "queued" ||
          (j.status === "running" && runs[j.id]?.phase === "queued"),
      )
      .sort(compareQueueJobs)) {
      const isImageJob = !isKnownNonImageKind(job.kind);
      if (job.kind === "image" && !context.imageEnabled) {
        plans[job.id] = { source: "none", reason: "service_paused", ahead };
        continue;
      }
      const prediction = tools.predict(job);
      const cLimit =
        job.connection &&
        connectionLimits &&
        typeof connectionLimits === "object" &&
        Object.hasOwn(connectionLimits, job.connection) &&
        typeof connectionLimits[job.connection] === "number"
          ? connectionLimits[job.connection]
          : Infinity;
      const effectiveCapacity = Math.min(
        isImageJob ? imageCap : capacity,
        cLimit,
      );
      const cPool = job.connection ? connLanes.get(job.connection) : undefined;
      const reqRank = Math.max(
        laneRank(earliestLane(sharedLanes)),
        isImageJob ? laneRank(earliestLane(imageLanes)) : 0,
        cPool ? laneRank(earliestLane(cPool)) : 0,
      );
      const chosen = [
        pickLaneForStart(sharedLanes, reqRank),
        ...(isImageJob ? [pickLaneForStart(imageLanes, reqRank)] : []),
        ...(cPool ? [pickLaneForStart(cPool, reqRank)] : []),
      ];
      const start = { low: 0, median: 0, high: 0 };
      for (const key of ["low", "median", "high"]) {
        start[key] = chosen.every((l) => l[key] !== null)
          ? Math.max(...chosen.map((l) => l[key]))
          : null;
      }
      if (effectiveCapacity > 0) {
        for (const key of ["low", "median", "high"]) {
          const end =
            start[key] !== null && prediction[key] != null
              ? start[key] + prediction[key]
              : null;
          for (const l of chosen) l[key] = end;
        }
      }
      const plan =
        !available || !effectiveCapacity
          ? {
              source: "none",
              reason: !available ? "waiting_muse" : "muse_busy",
              ahead,
              duration: prediction,
            }
          : {
              ...start,
              source: start.high !== null ? "queue" : "none",
              reason: start.high !== null ? null : "observing",
              ahead,
              duration: prediction,
            };
      plans[job.id] =
        job.status === "running" ? { ...plan, phase: "queued" } : plan;
      ahead++;
    }
    return plans;
  },
};

const pending = (remoteId) => ({ state: "pending", remoteId });
const fail = (note, observations = {}) => ({
  ...observations,
  disposition: { action: "fail", note },
});
function json(reply) {
  if (reply.status < 200 || reply.status >= 300 || reply.text === null)
    return null;
  try {
    return pythonJsonText(reply.text);
  } catch {
    return null;
  }
}
function submitted(value, status) {
  if ([401, 403, 429].includes(status))
    return {
      disposition: {
        action: "retry",
        note: "等待 Muse 就绪",
        delaySeconds: 60,
      },
    };
  if ([400, 413, 422].includes(status))
    return fail("Muse 拒绝了生成参数或参考图");
  const id = healthTruthy(value?.task_id) ? value.task_id : value?.id;
  if (typeof id !== "string" || /^task_[a-f0-9]{20,64}$/.exec(id)?.[0] !== id)
    return {
      disposition: {
        action: "fail",
        note: "Muse 提交结果待确认，请联系管理员核对后再重试",
        interrupted: true,
        uncertain: true,
      },
    };
  return {
    receipt: pending(id),
    clock: museClockReport(value),
    note: "等待 Muse 空闲账号",
  };
}
function polled(value, status, id) {
  if (status === 404)
    return fail("Muse 中的任务记录已不存在，结果未确认；请检查后再重新生成");
  if (!value || typeof value !== "object" || Array.isArray(value))
    return { disposition: { action: "poll" } };
  const obs = { clock: museClockReport(value) };
  if (["completed", "done", "succeeded", "success"].includes(value.status)) {
    obs.note = "正在保存 Muse 成品";
    const result = healthTruthy(value.result) ? value.result : {};
    if (
      !healthTruthy(value.url) &&
      (typeof result !== "object" || Array.isArray(result))
    )
      return fail("Muse 成品保存失败，请检查后重新生成", obs);
    let url = healthTruthy(value.url) ? value.url : result.url;
    if (!healthTruthy(url) && healthTruthy(value.data)) {
      const first = Array.isArray(value.data) ? value.data[0] : null;
      if (!first || typeof first !== "object" || Array.isArray(first))
        return fail("Muse 成品保存失败，请检查后重新生成", obs);
      url = first.url;
    }
    return typeof url === "string"
      ? { ...obs, receipt: { state: "completed", artifacts: [{ url }] } }
      : fail("Muse 未返回可下载的成品", obs);
  }
  if (value.status === "failed") {
    // Older Muse2API releases report session rejection only in the task error.
    if (
      value.error_code === "account_auth_failed" ||
      (value.error_code == null &&
        typeof value.error === "string" &&
        value.error.startsWith("会话认证失败 (/api/session HTTP 401)"))
    )
      return fail("Muse 生成账号认证失败，请联系管理员在 Muse2API 重新登录后再试", obs);
    if (value.error_code === "media_generation_failed")
      return fail("Muse 报告生成失败，没有返回成品", obs);
    if (value.error_code === "media_delivery_failed")
      return fail("未能从 Muse 取回有效成品，请先核对上游任务记录", obs);
    if (
      value.error_code === "media_result_timeout" ||
      (value.error_code == null &&
        value.error === "等待生成超时，未出现新的生成结果")
    )
      return fail("等待 Muse 成品超时，请先核对上游任务记录，避免重复生成", obs);
    return fail("Muse 生成未成功，请检查服务端任务记录后重新生成", obs);
  }
  if (value.status === "processing") {
    if (!Object.hasOwn(value, "phase"))
      obs.timing = { job_phase: "generating" };
    obs.note = value.phase === "preparing" ? "正在准备 Muse" : "Muse 生成中";
  } else if (value.status === "queued") obs.note = "等待 Muse 空闲账号";
  return { ...obs, receipt: pending(id) };
}

function hasAccounts(ready) {
  return (
    ready?.status === "ready" &&
    healthTruthy(ready.accounts) &&
    (typeof ready.accounts !== "number" || ready.accounts > 0)
  );
}
function accountCapacity(accounts) {
  if (Array.isArray(accounts))
    return accounts.length > 0 ? Math.min(16, accounts.length) : 1;
  if (typeof accounts === "number")
    return Number.isInteger(accounts) && accounts > 0
      ? Math.min(16, accounts)
      : 1;
  return 1;
}
function queueInteger(value) {
  if (typeof value === "number" && !Number.isInteger(value))
    throw Error("Invalid queue integer");
  return healthInteger(value);
}

export default {
  ...requestWorkbench(
    submissionPolicy(pythonStrip),
    estimatePolicy,
    statePolicy,
    muse21QueuePolicy,
    timingFeatures,
    MODEL_FORMS,
  ),
  request({ kind, model, remoteId, prompt, params, references }) {
    const path = kind === "video" ? "/v1/videos" : "/v1/images/tasks";
    if (remoteId) return { path: path + "/" + remoteId, timeoutMs: 5000 };
    return {
      path,
      timeoutMs: 120000,
      idempotency: "compact",
      body: {
        model,
        prompt: prompt.replace(/<Picture (\p{Nd}+)>/gu, "[图$1]"),
        aspect_ratio: params.ratio,
        images: references.map((r) => r.value),
        timeout: 600,
        ...(kind === "video"
          ? { duration: params.seconds }
          : { response_format: "url" }),
      },
    };
  },
  result(reply, id) {
    return id
      ? polled(json(reply), reply.status, id)
      : submitted(json(reply), reply.status);
  },
  async serviceProbe(host) {
    if (!hasAccounts(json(await host.service.read("/readyz"))))
      return { ready: false };
    const reply = await host.service.read("/v1/models");
    if (reply.status < 200 || reply.status >= 300) return { ready: false };
    try {
      const data = JSON.parse(reply.text).data;
      if (Array.isArray(data) && data.every((m) => typeof m?.id === "string"))
        return { ready: true, models: data.map((m) => m.id) };
    } catch {}
    return { ready: true };
  },
  async queueHealth(host) {
    async function read(path) {
      const reply = await host.service.read(path);
      if (reply.status < 200 || reply.status >= 300 || reply.text === null)
        throw Error();
      return JSON.parse(reply.text);
    }
    try {
      const ready = await read("/readyz");
      if (!hasAccounts(ready)) return { ready: false };
      const fallbackCapacity = accountCapacity(ready.accounts);
      const models = await read("/v1/models");
      if (!Array.isArray(models.data) || !models.data.length)
        return { ready: false };
      const queueReply = await host.service.read("/v1/queue");
      if (queueReply.status === 404)
        return {
          ready: true,
          capacity: fallbackCapacity,
          maintenance: 0,
          tasks: [],
        };
      try {
        if (
          queueReply.status < 200 ||
          queueReply.status >= 300 ||
          queueReply.text === null
        )
          throw Error();
        const q = JSON.parse(queueReply.text);
        if (!q || typeof q !== "object" || Array.isArray(q)) throw Error();
        const tasks = (q.tasks === undefined ? [] : q.tasks)
          .slice(0, 10000)
          .map((t) => {
            const kind = normalizeQueueTaskKind(t);
            return {
              ...(typeof t.id === "string" ? { id: t.id } : {}),
              ...(kind ? { kind } : {}),
            };
          });
        if (tasks.some((t) => t.id?.length > 500)) throw Error();
        return {
          ready: true,
          capacity: Math.max(
            0,
            Math.min(
              16,
              q.capacity === undefined
                ? fallbackCapacity
                : queueInteger(q.capacity),
            ),
          ),
          maintenance: Math.max(
            0,
            Math.min(
              1000,
              queueInteger(q.maintenance === undefined ? 0 : q.maintenance),
            ),
          ),
          tasks,
        };
      } catch {
        return { ready: true, capacity: 1, maintenance: 0, tasks: [] };
      }
    } catch {
      return { ready: false };
    }
  },
  artifact(url, base, alias) {
    const parsed = splitArtifactUrl(url);
    if (!parsed.query && !parsed.fragment)
      for (const origin of [
        base,
        alias ?? { netloc: "backend.nvmes.com", path: "/muse" },
        { netloc: "muse.nvmes.com", path: "" },
      ]) {
        const prefix = origin.path + "/v1/media/";
        if (
          (parsed.netloc && parsed.netloc !== origin.netloc) ||
          !parsed.path.startsWith(prefix)
        )
          continue;
        const name = parsed.path.slice(prefix.length);
        if (/^[A-Za-z0-9_.-]{1,200}$/.test(name) && !name.includes(".."))
          return {
            path: "/v1/media/" + name,
            releasePath: "/v1/media/" + name,
          };
      }
    return { error: "Muse 返回了无效的成品地址" };
  },
  downloadError(reason) {
    return reason === "oversized"
      ? { note: "Muse 成品超过 64 MB，未保存", disposition: "failed" }
      : { note: "", disposition: "retry" };
  },
};
