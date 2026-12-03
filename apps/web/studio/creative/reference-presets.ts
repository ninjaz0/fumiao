import type { CreativeToolId } from "@fumiao/web-compat/creative-tools";
import { loadRaster } from "../../canvas-editor/workbench/raster-edit";
import type { Source } from "./tool-draft";

type Preset = { name: string; instruction: string };
export const toolPresets: Partial<Record<CreativeToolId, Preset[]>> = {
  "image-remake": [
    {
      name: "自然光静物",
      instruction:
        "将参考主体置于浅色石材台面，以侧窗自然光、舒展的留白和细腻的投影完成静物摄影。保留主体的轮廓、材质和细节。",
    },
    {
      name: "电影夜景",
      instruction:
        "为参考主体创作低照度电影剧照，冷色环境光与暖色轮廓光相交，浅景深、水平构图，保持主体清晰可信。",
    },
    {
      name: "纸艺拼贴",
      instruction:
        "将参考主体重新表现为手工剪纸拼贴，分层纸面、克制配色、轻微投影；保持主体可辨识的外形。",
    },
  ],
  styling: [
    {
      name: "柔光日常",
      instruction:
        "为所有参考人物设计自然日常妆造，柔和底妆、暖粉唇色、自然发丝与简洁的浅色服饰。保留身份、五官、表情与姿态。",
    },
    {
      name: "复古胶片",
      instruction:
        "为参考人物搭配复古波浪发型、暖调唇妆和剪裁利落的复古服饰，配柔和胶片光泽，保持人物原貌与神态。",
    },
    {
      name: "先锋银色",
      instruction:
        "为参考人物设计银灰眼妆、利落发型与带金属质感的时装，保留人物身份、肤色和姿态。",
    },
  ],
  "poster-remake": [
    {
      name: "新品发布",
      instruction:
        "以参考商品为唯一主角，制作新品发布海报。主体居中偏下，上方放置用户给出的标题，再用小字号放置副标题，使用简洁纯色背景。",
    },
    {
      name: "杂志封面",
      instruction:
        "围绕参考商品设计杂志感海报，主视觉跨越画面中轴，标题与留白形成层次，仅使用用户给出的品牌和文案。",
    },
    {
      name: "细节特写",
      instruction:
        "以参考商品的材质特写为主画面，在一侧保留商品整体视图，清晰排列用户提供的卖点与文案。",
    },
  ],
};

export async function makeSubjectSheet(
  subjects: Source[],
  signal: AbortSignal,
) {
  const columns = Math.ceil(Math.sqrt(subjects.length)),
    cell = 480;
  const canvas = document.createElement("canvas");
  canvas.width = columns * cell;
  canvas.height = Math.ceil(subjects.length / columns) * cell;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#f4f3ef";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const [i, s] of subjects.entries()) {
    signal.throwIfAborted();
    let image: HTMLImageElement | ImageBitmap;
    if (s.kind === "video") {
      const { sampleFilm } = await import("./film-frames");
      const file = await sampleFilm(
        s.id,
        { start: 0, end: 0, seconds: 1, ratio: "16:9", x: 0.5, y: 0.5 },
        false,
        signal,
      );
      image = await createImageBitmap(file);
    } else image = await loadRaster(s.id);
    const w0 =
      image instanceof HTMLImageElement ? image.naturalWidth : image.width;
    const h0 =
      image instanceof HTMLImageElement ? image.naturalHeight : image.height;
    const scale = Math.min((cell - 8) / w0, (cell - 8) / h0);
    const w = w0 * scale,
      h = h0 * scale;
    ctx.drawImage(
      image,
      (i % columns) * cell + (cell - w) / 2,
      Math.floor(i / columns) * cell + (cell - h) / 2,
      w,
      h,
    );
    if (!(image instanceof HTMLImageElement)) image.close();
  }
  const blob = await new Promise<Blob | null>((done) =>
    canvas.toBlob(done, "image/jpeg", 0.92),
  );
  if (!blob) throw new Error("无法生成主体参考拼图");
  return new File([blob], "主体参考拼图.jpg", { type: blob.type });
}
