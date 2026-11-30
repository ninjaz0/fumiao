import { FilesetResolver, ObjectDetector } from "@mediapipe/tasks-vision";
import {
  stageItems,
  stageRatios,
  type Stage,
  type StageObject,
  type Vec3,
} from "@fumiao/web-compat/canvas-workbench";

const props: Record<string, [StageObject["kind"], string, number]> = {
  person: ["person", "人物", 1.8],
  chair: ["chair", "椅子", 0.95],
  couch: ["cube", "沙发", 0.9],
  bed: ["cube", "床", 0.65],
  "dining table": ["table", "桌子", 0.85],
  "potted plant": ["tree", "盆栽", 1.2],
  "sports ball": ["sphere", "球", 0.26],
  bottle: ["cylinder", "瓶子", 0.26],
  cup: ["cylinder", "杯子", 0.15],
  car: ["cube", "汽车", 1.5],
  bench: ["cube", "长椅", 0.8],
  tv: ["wall", "电视", 0.8],
  bus: ["cube", "巴士", 3],
  dog: ["cube", "狗", 0.6],
  cat: ["cube", "猫", 0.4],
};
export async function openSceneDetector() {
  const files = await FilesetResolver.forVisionTasks("/canvas-vision/wasm-0.10.32");
  return ObjectDetector.createFromOptions(files, {
    baseOptions: {
      modelAssetPath: "/canvas-vision/efficientdet-lite0-v1.tflite",
      delegate: "CPU",
    },
    runningMode: "IMAGE", scoreThreshold: 0.42, maxResults: 24,
  });
}
export async function detectStage(
  source: File | string,
): Promise<Pick<Stage, "objects" | "eye" | "target" | "lens" | "ratio">> {
  const image = new Image();
  const url =
    typeof source === "string"
      ? "/media/" + source
      : URL.createObjectURL(source);
  let detector: ObjectDetector | undefined;
  try {
    image.src = url;
    await image.decode();
    const factor = Math.min(
      1,
      1024 / Math.max(image.naturalWidth, image.naturalHeight),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * factor));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * factor));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器无法读取参考图");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    detector = await openSceneDetector();
    const aspect = canvas.width / canvas.height;
    const ratio = stageRatios.reduce((best, r) => {
      const distance = (s: string) => {
        const [w, h] = s.split(":").map(Number);
        return Math.abs(Math.log(w / h / aspect));
      };
      return distance(r) < distance(best) ? r : best;
    });
    const lens = 28,
      spread = 35 / Math.max(1, aspect) / lens;
    const eye: Vec3 = [0, 1.4, 7],
      target: Vec3 = [0, 1.4, 0];
    const objects: StageObject[] = [];
    for (const { boundingBox: b, categories } of detector.detect(canvas)
      .detections) {
      if (!b || !b.height || !b.width || !categories[0]) continue;
      const category = categories[0].categoryName;
      const [kind, name, height] = props[category] ?? [
        "cube",
        category || stageItems.cube,
        0.8,
      ];
      const depth = Math.max(
        0.5,
        Math.min(50, height / ((b.height / canvas.height) * spread)),
      );
      const x =
        ((b.originX + b.width / 2) / canvas.width - 0.5) *
        depth *
        spread *
        aspect;
      const y = Math.max(
        0,
        eye[1] +
          (0.5 - (b.originY + b.height) / canvas.height) * depth * spread,
      );
      const width = (depth * spread * aspect * b.width) / canvas.width;
      objects.push({
        id: crypto.randomUUID(),
        kind,
        name: (
          name +
          " " +
          (objects.filter((o) => o.kind === kind).length + 1)
        ).slice(0, 80),
        color: "#cdcdcf",
        position: [x, y, eye[2] - depth],
        rotation: [0, 0, 0],
        scale:
          kind === "cube" || kind === "wall"
            ? [Math.max(0.05, width), height, Math.min(height, width)]
            : [1, 1, 1],
        pose: "standing",
      });
    }
    if (!objects.length)
      throw new Error("没有识别出人物或道具，请选择主体更清晰的参考图");
    return { objects, eye, target, lens, ratio };
  } finally {
    detector?.close();
    if (typeof source !== "string") URL.revokeObjectURL(url);
  }
}
