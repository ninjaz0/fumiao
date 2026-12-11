import {
  creativeTools,
  type CreativeToolId,
  type CreativeSession,
  type ToolDefinition,
  type ToolFilm,
  type ToolMedia,
} from "@fumiao/web-compat/creative-tools";
import { stageFrame } from "../../canvas-editor/workbench/stage-animation";
import { directorWorkbench, emptyStage, type Vec3 } from "@fumiao/web-compat/canvas-workbench";
import { newNode, type CanvasNode, type Doc } from "../../canvas-editor/types";
import { type StudioState } from "../state";

export type Source = {
  id: string;
  title: string;
  kind: ToolMedia;
  w: number;
  h: number;
  seconds?: number;
};
export function sourceLibrary(state: StudioState): Source[] {
  const sources = new Map<string, Source>();
  for (const a of state.assets)
    sources.set(a.id, {
      ...a,
      title: a.name || `参考图片 · ${a.w} × ${a.h} · ${a.id.slice(0, 6)}`,
      kind:
        a.kind === "ref_video" || a.mime?.startsWith("video/")
          ? "video"
          : a.kind === "ref_audio" || a.mime?.startsWith("audio/")
            ? "audio"
            : "image",
    });
  for (const j of state.jobs)
    if (j.status === "done") {
      for (const id of j.results?.length
        ? j.results
        : j.result
          ? [j.result]
          : []) {
        if (!sources.has(id))
          sources.set(id, {
            id,
            title: j.prompt?.slice(0, 60) || "生成结果 #" + j.id,
            kind: j.kind,
            w: j.width ?? 0,
            h: j.height ?? 0,
            seconds: j.actual?.duration ?? j.seconds,
          });
      }
    }
  return [...sources.values()];
}
export function toolUsesFilm(
  tool: ToolDefinition,
  primary: Source | undefined,
  output: string,
) {
  return Boolean(
    tool.motionOption
      ? output === "video"
      : tool.film && !(tool.imageAction && primary?.kind === "image"),
  );
}
export function closestRatio(w: number, h: number) {
  const ratios = ["1:1", "16:9", "9:16", "4:3", "3:4"];
  return ratios.reduce((best, next) => {
    const distance = (ratio: string) => {
      const [x, y] = ratio.split(":").map(Number);
      return Math.abs(Math.log(x / y / (w / h)));
    };
    return distance(next) < distance(best) ? next : best;
  });
}
function filmInstruction(id: CreativeToolId, film: ToolFilm) {
  if (id === "avatar")
    return [
      "制作四格口型素材表供配音动画合成，按两行两列等分画布，分格之间没有空隙、边框或文字。",
      "每格复制参考人像同一机位、完全相同的位置、头部比例与背景，仅改变嘴唇。依次呈现闭口、微张、圆唇、张口四种口型。",
    ].join("\n");
  return [
    "制作四个连续镜头的关键帧图集，最终成图严格为无间隔、无边框、无文字编号的 2×2 四格。左上、右上、左下、右下依次为时间顺序，各格比例 " +
      film.ratio +
      "。",
    (
      {
        "video-remake":
          "首张参考图是原片的四个时间采样。遵循其节奏与机位，将后续参考主体融入对应画面。",
        "video-edit":
          "按参考四格的时序编辑指定元素与场景，保留未指定区域和机位。",
        "smart-edit": "按参考四格的时序修改选定对象并保持场景一致。",
        reshoot:
          "重新导演选中片段，参考图按时间顺序展示原片采样，保持与片段之前和之后的镜头连续。",
        extend:
          "参考图呈现原片结尾。以最后一帧为起点，连贯展开后续动作和镜头。",
        reframe:
          "参考图是四个时间位置的原画面。为每格中心原画面向外续画背景，补全目标宽高比。保持原片内容居中、尺寸一致，不要裁剪。",
        "product-photo":
          "以商品为中心，分别拍摄全景、材质、使用场景与定格收尾，商品造型保持一致。",
        "product-ad":
          "围绕同一个真实商品编排开场、使用、卖点特写、品牌收尾四个广告镜头。",
      } as Partial<Record<CreativeToolId, string>>
    )[id] || "按描述安排四个连贯的分镜，主体外观、光线和运动方向应一致。",
    ...(["video-edit", "smart-edit", "reshoot"].includes(id)
      ? [
          `修改位置位于原画面从左到右 ${Math.round(film.x * 100)}%、从上到下 ${Math.round(film.y * 100)}%。`,
        ]
      : []),
  ].join("\n");
}
export function creativeDocument(
  id: CreativeToolId,
  inputs: Source[][],
  prompt: string,
  choice: string,
  ratio: string,
  film?: ToolFilm,
  samples?: Source,
  preset?: string,
  subjectSheet?: Source,
  speech?: { text: string; voice: string },
) {
  const tool: ToolDefinition = creativeTools[id];
  const nodes: CanvasNode[] = [],
    edges: Doc["edges"] = [];
  function source(a: Source, key: string, title: string) {
    const node = newNode(a.kind, 0, nodes.length * 302, 1);
    Object.assign(node, {
      id: key,
      title,
      media_id: a.id,
      use_media: true,
      height:
        a.w && a.h ? Math.max(125, Math.min(280, (320 * a.h) / a.w)) : 210,
    });
    nodes.push(node);
    return node;
  }
  const references: string[] = [];
  if (samples)
    references.push(
      source(
        samples,
        "tool-frames",
        id === "video-generate" ? "视觉参考拼图" : "原片关键帧",
      ).id,
    );
  inputs.forEach((slot, i) =>
    slot.forEach((a, j) => {
      const node = source(
        a,
        `source-${i + 1}-${j + 1}`,
        tool.slots[i].label + (slot.length > 1 ? " " + (j + 1) : ""),
      );
      if (
        a.kind === "image" &&
        !(subjectSheet && i === 1) &&
        !(samples && id === "video-generate")
      )
        references.push(node.id);
    }),
  );
  if (subjectSheet)
    references.push(source(subjectSheet, "tool-subjects", "主体参考拼图").id);
  if (id === "avatar" && speech?.text.trim()) {
    const speaker = newNode("video", 0, nodes.length * 302, 1);
    Object.assign(speaker, {
      id: "tool-speaker",
      title: "数字人台词",
      dialogue_lines: [
        {
          id: "speech",
          speaker: "数字人",
          text: speech.text.trim(),
          voice_id: speech.voice,
          model: "tts-1",
        },
      ],
    });
    nodes.push(speaker);
  }
  const primary = inputs[0]?.[0];
  const editor =
    primary?.kind === "video" ? tool.videoAction : tool.imageAction;
  if (id === "stage") {
    const scene = emptyStage();
    if (choice === "人物运镜示例") {
      scene.duration = 15;
      scene.objects = [
        {
          id: "actor",
          kind: "person",
          name: "演员",
          color: "#dfbca1",
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          pose: "standing",
        },
        {
          id: "mark",
          kind: "cube",
          name: "前景白模",
          color: "#ccd6dd",
          position: [-1.7, 0, -1],
          rotation: [0, Math.PI / 9, 0],
          scale: [0.8, 0.8, 0.8],
          pose: "standing",
        },
        {
          id: "pillar",
          kind: "cylinder",
          name: "后景立柱",
          color: "#b3b9c7",
          position: [1.6, 0, -2],
          rotation: [0, 0, 0],
          scale: [0.6, 2, 0.6],
          pose: "standing",
        },
      ];
      const eyes: Vec3[] = [
        [0, 1.1, 6],
        [2.5, 1.7, 3.5],
        [4, 3.5, 6.5],
      ];
      scene.eye = eyes[0];
      scene.target = [0, 0.95, 0];
      if (scene.cameras?.[0]) {
        scene.cameras[0].eye = scene.eye;
        scene.cameras[0].target = scene.target;
      }
      scene.frames = eyes.map((eye, i) =>
        stageFrame({ ...scene, eye }, i * 7.5),
      );
    }
    const n = newNode("image", 0, 0, 1);
    Object.assign(n, {
      id: "tool-output",
      title: tool.title,
      workbench: directorWorkbench(scene),
    });
    nodes.push(n);
  } else if (film || !editor) {
    const n = newNode("image", references.length || primary ? 560 : 0, 0, 1);
    Object.assign(n, {
      id: "tool-output",
      title: film ? "动画关键帧" : tool.title,
      prompt: [
        film ? filmInstruction(id, film) : preset || tool.instruction,
        samples &&
          id === "video-generate" &&
          "按参考拼图中的上传顺序组合素材。视频参考以其四张连续采样画面显示，不保留拼图边框。",
        subjectSheet &&
          "最后一张参考图包含按上传顺序排列的多个主体。请将这些主体应用于成品，移除参考拼图边界。",
        id === "translate" && primary?.w && primary.h
          ? `原图尺寸 ${primary.w} × ${primary.h}，保持原有画幅、文字区块和画面边界。`
          : "",
        choice && tool.choice && tool.choice.label + "：" + choice,
        prompt.trim(),
      ]
        .filter(Boolean)
        .join("\n"),
    });
    n.params.ratio = ratio;
    n.reference_order = references.map(
      (key) => nodes.find((node) => node.id === key)!.media_id!,
    );
    nodes.push(n);
    for (const key of references)
      edges.push({ id: key + "-output", source: key, target: n.id });
  }
  const session: CreativeSession = { id, ...(film && { film }) };
  return {
    tool: session.id,
    ...(film && { film }),
    document: { schemaVersion: 1 as const, nodes, edges },
  };
}
