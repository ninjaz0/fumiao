import type { EvaluatedReferences } from "@fumiao/plugin-sdk/model-form";
import type { Asset, CanvasNode, Doc, H3Options, Job } from "./types";

export function initialVideoReferenceMode(ids: string[], hasLegacyPacks = false): H3Options {
  return ids.length === 1 && !hasLegacyPacks
    ? { mode: "frames", first_frame: ids[0], last_frame: null, video_audio: [] }
    : { mode: "reference", video_audio: [] };
}

export function buildCanvasH3Assets(
  assets: readonly Asset[],
  nodes: readonly Pick<CanvasNode, "id" | "type" | "width" | "height" | "media_id">[],
  runs: readonly Job[],
  jobs: readonly Job[],
): Asset[] {
  const byId = new Map<string, Asset>();
  for (const a of assets) byId.set(a.id, a);
  const addJob = (job: Job) => {
    const id = job.result;
    if (!id || byId.has(id)) return;
    byId.set(id, {
      id,
      kind: job.kind === "image" ? "ref" : job.kind,
      mime: job.result_mime,
      w: job.actual?.width || job.width || 0,
      h: job.actual?.height || job.height || 0,
      seconds: job.actual?.duration ?? job.seconds,
      has_audio: job.kind === "video" || job.kind === "audio" ? true : undefined,
      owner: job.owner ?? 0,
    });
  };
  for (const run of runs) addJob(run);
  for (const job of jobs) addJob(job);
  for (const node of nodes) {
    if (
      node.media_id &&
      !byId.has(node.media_id) &&
      (node.type === "image" || node.type === "video" || node.type === "audio")
    ) {
      byId.set(node.media_id, {
        id: node.media_id,
        kind: node.type === "image" ? "ref" : node.type,
        w: node.width || 0,
        h: node.height || 0,
        owner: 0,
      });
    }
  }
  return [...byId.values()];
}

export function validateCanvasH3References(
  h3: H3Options,
  ids: readonly string[],
  assets: readonly Asset[],
  targetSeconds: number,
  limits?: Partial<EvaluatedReferences>,
): string {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const min = limits?.min ?? 0;
  const max = limits?.max ?? 12;
  const counts = limits?.counts ?? { image: 9, video: 3, audio: 3 };
  const minSeconds = limits?.minSeconds ?? 2;
  const maxSeconds = limits?.maxSeconds ?? 15;

  if (h3.mode === "frames") {
    const first = h3.first_frame ? byId.get(h3.first_frame) : undefined;
    const last = h3.last_frame ? byId.get(h3.last_frame) : undefined;
    if (
      (h3.first_frame && assetReferenceType(first) !== "Picture") ||
      (h3.last_frame && assetReferenceType(last) !== "Picture") ||
      h3.video_audio?.length
    ) {
      return "首尾帧模式只接收图片";
    }
    if (first && last && first.w && first.h && last.w && last.h && !frameAspectMatches(first, last)) {
      return "请使用比例相同的首尾帧图片";
    }
    const frameCount = Number(Boolean(h3.first_frame)) + Number(Boolean(h3.last_frame));
    if (frameCount < min) return `至少选择 ${min} 个参考素材`;
    return "";
  }

  if (ids.length < min) return `至少选择 ${min} 个参考素材`;
  if (ids.length > max) return `最多选择 ${max} 个参考素材`;

  for (const [type, limit, label] of [
    ["Picture", counts.image, "图片"],
    ["Video", counts.video, "视频"],
    ["Audio", counts.audio, "音频"],
  ] as const) {
    const selected = ids
      .filter((id) => assetReferenceType(byId.get(id)) === type)
      .map((id) => byId.get(id));
    if (selected.length > limit) return `最多选择 ${limit} 个${label}参考`;
    if (type === "Picture") continue;
    const withSeconds = selected.filter(
      (a): a is Asset & { seconds: number } =>
        a !== undefined && typeof a.seconds === "number" && a.seconds > 0,
    );
    if (
      withSeconds.some(
        (a) => a.seconds < minSeconds - 0.01 || a.seconds > maxSeconds + 0.05,
      )
    ) {
      return `参考${label}单段时长需为 ${minSeconds}–${maxSeconds} 秒`;
    }
    const total = withSeconds.reduce((sum, a) => sum + a.seconds, 0);
    if (total > maxSeconds + 0.05) {
      return `参考${label}总时长不能超过 ${maxSeconds} 秒`;
    }
    if (
      type === "Video" &&
      withSeconds.some((a) => a.seconds > targetSeconds + 0.05)
    ) {
      return "生成时长不能短于参考视频，请调整时长";
    }
  }

  for (const id of h3.video_audio ?? []) {
    const target = byId.get(id);
    if (!target || assetReferenceType(target) !== "Video" || target.has_audio === false) {
      return "所选视频没有可引用的声音";
    }
  }
  return "";
}

export function portableReferences(
  document: Doc,
  targetId: string,
  assets: Asset[],
  resolveMedia: (node: CanvasNode) => string | null,
): Doc {
  const target = document.nodes.find((node) => node.id === targetId);
  if (!target?.params.model || target.params.model === "MiniMax H3")
    return document;

  const params = target.params;
  const frames = params.h3;
  const ids = new Set([
    ...(params.h3_refs || []),
    ...(frames?.mode === "frames"
      ? [frames.first_frame, frames.last_frame]
      : []),
  ]);
  const images = [...ids].filter(
    (id): id is string =>
      !!id && assets.some((asset) => asset.id === id && asset.kind === "ref"),
  );
  if (!images.length) return document;

  const nodes = [...document.nodes];
  const edges = [...document.edges];
  for (const [index, id] of images.entries()) {
    let source = nodes.find(
      (node) =>
        node.id !== targetId && node.type === "image" && resolveMedia(node) === id,
    );
    if (!source) {
      source = {
        ...target,
        id: crypto.randomUUID(),
        type: "image",
        title: "参考图片",
        prompt: "",
        media_id: id,
        active_job: null,
        asset_packs: [],
        params: { ...params, model: "muse-image", h3: null, h3_refs: [] },
        x: target.x - 300,
        y: target.y + index * 80,
      };
      nodes.push(source);
    }
    const sourceId = source.id;
    if (!edges.some((edge) => edge.target === targetId && edge.source === sourceId)) {
      edges.push({ id: crypto.randomUUID(), source: sourceId, target: targetId });
    }
  }
  const updatedParams: CanvasNode["params"] = {
    ...params,
    h3_refs: (params.h3_refs || []).filter((id) => !images.includes(id)),
    h3: frames
      ? {
          ...frames,
          first_frame:
            frames.first_frame && images.includes(frames.first_frame)
              ? null
              : frames.first_frame,
          last_frame:
            frames.last_frame && images.includes(frames.last_frame)
              ? null
              : frames.last_frame,
        }
      : null,
  };
  return {
    ...document,
    edges,
    nodes: nodes.map((node) =>
      node.id === targetId ? { ...node, params: updatedParams } : node,
    ),
  };
}

export const assetReferenceType=(a?:Asset)=>
 a?.kind==='ref_video'||a?.kind==='video'||a?.mime?.startsWith('video/')?'Video':
 a?.kind==='ref_audio'||a?.kind==='audio'||a?.mime?.startsWith('audio/')?'Audio':'Picture';
export const h3MediaType=(id:string,assets:Asset[])=>assetReferenceType(assets.find(a=>a.id===id));
export function h3TokenKey(type:string,index:number,ids:string[],assets:Asset[]) {return ids.filter(k=>h3MediaType(k,assets)===type)[index-1];}
export function remapH3Prompt(prompt:string,before:string[],after:string[],assets:Asset[],frames?:H3Options) {
 return prompt.replace(/<(Picture|Video|Audio) (\d+)>/g,(_,type,n)=>{
  const key=h3TokenKey(type,Number(n),before,assets);if(!key)return '';
  if(frames?.mode==='frames')return key===frames.first_frame&&key===frames.last_frame?'首尾帧':key===frames.first_frame?'首帧':key===frames.last_frame?'尾帧':'';
  const index=after.filter(k=>h3MediaType(k,assets)===type).indexOf(key);return index<0?'':`<${type} ${index+1}>`;
 });
}
export function frameAspectMatches(a?:{w:number;h:number},b?:{w:number;h:number}) {return !a||!b||Math.abs(Math.log((a.w/a.h)/(b.w/b.h)))<=.035;}
