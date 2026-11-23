import type {
  HostFunction,
  ResolvedContributions,
} from "@fumiao/plugin-sdk/contributions.js";
import {
  assetSaveInput,
  assetPublicId,
  assetLinkOptions,
  type AssetMetadata,
} from "@fumiao/plugin-sdk/asset-capability.js";
import {
  jobPublicId,
  jobSubmissionInput,
  type PluginJobStatus,
} from "@fumiao/plugin-sdk/job-capability.js";
import { canonicalJson } from "@fumiao/plugin-sdk/package-signing.js";
import { notificationInput } from "@fumiao/plugin-sdk/notifications.js";
import { randomUUID } from "node:crypto";
import { dataLimits, hostFunctions, scheduleKey, scheduleInterval, scheduleLimit } from "@fumiao/plugin-sdk/contributions.js";
import type { HostCall } from "@fumiao/platform/plugin-program.js";

export const mediaAsset = {
  id: "11111111111111111111111111111111",
  mime: "image/png",
  size: 256,
  width: 96,
  height: 54,
  seconds: 1,
};
export const job = {
  id: 1,
  kind: "image",
  state: "completed",
  requestId: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",
};
export const sampleOrder = { id: "order-1", amount: 100, money: "1.00" };
export const sampleMerchant = { pid: "demo" };
export const sampleTrade = "trade-1";
const paymentDocument = {
  values: {
    pid: "demo",
    out_trade_no: "order-1",
    order_id: "order-1",
    trade_no: sampleTrade,
    trade_id: sampleTrade,
    type: "alipay",
    trade_status: "TRADE_SUCCESS",
    status: "2",
    token: "usdt",
  },
  status: { pid: true, status: true },
  fen: { money: 100, amount: 100 },
  numeric: {},
};
export const paymentInput = {
  order: sampleOrder,
  merchant: sampleMerchant,
  expected: sampleTrade,
  document: paymentDocument,
  urls: {
    name: "测试订单",
    notify: "https://studio.example/notify",
    return: "https://studio.example/return",
    studio: true,
  },
};

export function fixtureHost(
  grants: ResolvedContributions,
  responses: Record<string, unknown> = {},
) {
  let data = new Map<string, { value: unknown; bytes: number }>();
  let schedules = new Map<string,number>();
  let dataBytes = 0;
  let assets = new Map<string, AssetMetadata>([
    [
      mediaAsset.id,
      { ...mediaAsset, kind: "image", name: "参考图", seconds: null },
    ],
  ]);
  let jobs = new Map<
    string,
    { fingerprint: string; status: PluginJobStatus }
  >();
  const calls: string[] = [];
  let notices = new Map<
    string,
    {
      id: number;
      recipient: number;
      title: string;
      message: string;
      sent: number;
    }
  >();
  const scopedCall =
    (allowGlobal: boolean): HostCall =>
    async (name, args) => {
      calls.push(name);
      const [first, second, third] = args as any[];
      if (name === "jobs.submit") {
        if (args.length !== 1) throw Error("生成任务参数无效");
        const { key, kind, draft } = jobSubmissionInput.parse(first);
        const fingerprint = canonicalJson([kind, draft]);
        const prior = jobs.get(key);
        if (prior && fingerprint !== prior.fingerprint)
          throw Error("任务请求编号已用于其他内容");
        if (prior) return { id: prior.status.id };
        const status = {
          id: jobs.size + 1,
          model: draft.model,
          kind,
          state: "queued",
        };
        jobs.set(key, { fingerprint, status });
        return { id: status.id };
      }
      if (name === "jobs.get") {
        if (args.length !== 1) throw Error("任务编号无效");
        const id = jobPublicId.parse(first);
        const row = [...jobs.values()].find(
          (record) => record.status.id === id,
        );
        if (!row) throw Error("无法访问这个任务");
        return row.status;
      }
      if (name === "schedule.cancel" || name === "schedule.register") {
        const key = scheduleKey.parse(first);
        if (name === "schedule.cancel") return schedules.delete(key);
        const interval = scheduleInterval.parse(second);
        if (!schedules.has(key) && schedules.size >= scheduleLimit)
          throw Error("插件定时任务数量超过上限");
        schedules.set(key, interval);
        return true;
      }
      if (name === "notify.send") {
        if (args.length !== 1) throw Error("通知参数无效");
        const {
          recipient = 1,
          key,
          title,
          message,
        } = notificationInput.parse(first);
        const delivery = JSON.stringify([recipient, key]);
        const old = notices.get(delivery);
        if (old && (old.title !== title || old.message !== message))
          throw Error("通知编号已用于其他内容");
        if (old) return { id: old.id };
        const sent = Date.now();
        const recent = [...notices.values()].filter(
          (n) => n.sent > sent - 60_000,
        );
        if (
          recent.length >= 60 ||
          recent.filter((n) => n.recipient === recipient).length >= 5
        )
          throw Error("插件通知发送过于频繁，请稍后重试");
        const id = notices.size + 1;
        notices.set(delivery, { id, recipient, title, message, sent });
        return { id };
      }
      if (name.startsWith("data.")) {
        const scope =
          (name === "data.put" ? third : second)?.scope ?? "workspace";
        if (
          !["workspace", "global"].includes(scope) ||
          (scope === "global" && !allowGlobal)
        )
          throw Error("此入口不能访问请求的数据范围");
        if (
          name !== "data.list" &&
          (typeof first !== "string" ||
            !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(first))
        )
          throw Error("存储键无效");
        const key = scope + "/" + String(first ?? "");
        const previous = data.get(key);
        if (name === "data.get") return previous?.value ?? null;
        if (name === "data.put") {
          if (second === undefined) throw Error("缺少要保存的值");
          const bytes = Buffer.byteLength(JSON.stringify(second));
          if (bytes > dataLimits.dataValueBytes)
            throw Error("保存的值超过 256 KB");
          const total = dataBytes - (previous?.bytes ?? 0) + bytes;
          if (
            total > dataLimits.dataPluginBytes ||
            (!previous && data.size >= dataLimits.dataPluginKeys)
          )
            throw Error("插件数据超过容量上限");
          data.set(key, { value: structuredClone(second), bytes });
          dataBytes = total;
          return true;
        }
        if (name === "data.delete") {
          dataBytes -= previous?.bytes ?? 0;
          return data.delete(key);
        }
        const matches = [...data.keys()]
          .filter((k) => k.startsWith(key))
          .sort();
        return {
          keys: matches
            .slice(0, dataLimits.dataListKeys)
            .map((k) => k.slice(scope.length + 1)),
          more: matches.length > dataLimits.dataListKeys,
        };
      }
      if (name.startsWith("assets.")) {
        if (
          args.length !== 1 &&
          !(name === "assets.signedUrl" && args.length === 2)
        )
          throw Error("素材调用参数无效");
        if (name === "assets.save") {
          const source = assetSaveInput.parse(first);
          if ("url" in source) {
            const url = new URL(source.url);
            if (
              !grants.hostCapabilities.includes("http") ||
              url.protocol !== "https:" ||
              url.username ||
              url.password ||
              !grants.http?.origins.includes(url.origin)
            )
              throw Error("素材地址不在插件声明的范围内");
          }
          const asset = {
            ...mediaAsset,
            id: randomUUID().replaceAll("-", ""),
            kind: source.kind,
            width: source.kind === "audio" ? null : mediaAsset.width,
            height: source.kind === "audio" ? null : mediaAsset.height,
            seconds: source.kind === "image" ? null : 2,
            mime: {
              image: "image/png",
              video: "video/mp4",
              audio: "audio/wav",
            }[source.kind],
            name: source.name ?? "",
          };
          const result = Object.hasOwn(responses, name)
            ? (structuredClone(responses[name]) as AssetMetadata)
            : asset;
          assets.set(result.id, result);
          return result;
        }
        const id = assetPublicId.parse(first),
          asset = assets.get(id);
        if (!asset) throw Error("无法访问这个素材");
        if (name === "assets.signedUrl") {
          const { ttlSeconds } = assetLinkOptions.parse(
            args.length === 1 ? {} : second,
          );
          return Object.hasOwn(responses, name)
            ? structuredClone(responses[name])
            : {
                url:
                  "https://studio.example/api/plugin-assets/" +
                  id +
                  "/download?ticket=fixture",
                expiresAt: Math.floor(Date.now() / 1000) + ttlSeconds,
              };
        }
        return Object.hasOwn(responses, name)
          ? structuredClone(responses[name])
          : asset;
      }
      if (name.startsWith("http.")) {
        if (
          name !== "http.readStream" &&
          !grants.http?.origins.includes(new URL(first).origin)
        )
          throw Error("工作区未授权此服务源");
        if (!Object.hasOwn(responses, name))
          throw Error(
            "请在 fixtures.json 的 host 中提供 " + name + " 模拟响应",
          );
      }
      if (Object.hasOwn(responses, name))
        return structuredClone(responses[name]);
      if (name === "media.probe") return mediaAsset;
      if (name.startsWith("media."))
        return { ...mediaAsset, id: "22222222222222222222222222222222" };
      if (name === "payment.checkout") return "https://checkout.example/pay";
      if (name === "payment.post")
        return {
          values: {
            status_code: "200",
            data: {
              order_id: "order-1",
              trade_id: sampleTrade,
              currency: "cny",
              payment_url: "https://checkout.example/pay",
            },
          },
          status: { status_code: true },
          fen: { data: { amount: 100 } },
          numeric: {},
          expiry: { data: { expiration_time: 2000000000 } },
        };
      if (name === "payment.query")
        return {
          values: {
            code: "1",
            status: "1",
            pid: "demo",
            out_trade_no: "order-1",
            type: "alipay",
            trade_no: sampleTrade,
            status_code: "200",
            data: { trade_id: sampleTrade },
          },
          status: { code: true, status: true, status_code: true, pid: true },
          numeric: { data: { status: "2" } },
          fen: { money: 100 },
        };
      throw Error("没有此宿主函数的测试数据：" + name);
    };
  const allowed = (mode: "read" | "write" | "background") =>
    (Object.keys(hostFunctions) as HostFunction[]).filter(
      (n) =>
        grants.hostCapabilities.includes(hostFunctions[n].capability) &&
        (mode !== "read" || hostFunctions[n].access === "read") &&
        (mode !== "background" || n !== "jobs.submit"),
    );
  // Interactive requests share the fixture workspace. Publish successful writes
  // in call order and discard a failed hook's staged data and diagnostics.
  let pending: Promise<unknown> = Promise.resolve();
  function transaction(run: () => Promise<unknown>) {
    const work = pending.then(async () => {
      const previous = data,
        previousBytes = dataBytes,
        previousAssets = assets,
        previousNotices = notices,
        previousJobs = jobs, previousSchedules=schedules;
      schedules=new Map(previousSchedules);
      jobs = new Map(previousJobs);
      notices = new Map(previousNotices);
      data = new Map(previous);
      assets = new Map(previousAssets);
      calls.length = 0;
      try {
        return { result: await run(), calls: [...calls] };
      } catch (error) {
        data = previous;
        dataBytes = previousBytes;
        assets = previousAssets;
        notices = previousNotices;
        jobs = previousJobs;
        schedules=previousSchedules;
        throw error;
      }
    });
    pending = work.catch(() => {});
    return work;
  }
  return {
    call: scopedCall(false),
    adminCall: scopedCall(true),
    allowed,
    transaction,
  };
}
