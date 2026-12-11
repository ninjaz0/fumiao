export const workbenchNames = {
  director: "导演台",
  layers: "图层编辑",
  timeline: "时间线",
  subject: "主体",
  camera: "相机",
  palette: "配色",
  style: "风格",
  motion: "运镜",
} as const;
export type WorkbenchKind = keyof typeof workbenchNames;
export const outputKinds = {
  director: "image",
  layers: "image",
  timeline: "video",
  subject: "image",
  camera: "text",
  palette: "text",
  style: "text",
  motion: "text",
} as const;
export const stageItems = {
  person: "人物",
  cube: "立方体",
  sphere: "球体",
  cylinder: "圆柱体",
  wall: "墙面",
  chair: "椅子",
  table: "桌子",
  tree: "树",
  model: "导入模型",
} as const;
export const stageRatios = [
  "16:9",
  "9:16",
  "1:1",
  "4:3",
  "3:4",
  "21:9",
] as const;
export type Vec3 = [number, number, number];
export const joints = {
  head: "头部",
  leftArm: "左臂",
  rightArm: "右臂",
  leftElbow: "左肘",
  rightElbow: "右肘",
  leftLeg: "左腿",
  rightLeg: "右腿",
  leftKnee: "左膝",
  rightKnee: "右膝",
} as const;
export const jointNames = Object.keys(joints) as (keyof typeof joints)[];
export type StageRig = {
  pivots: Partial<Record<keyof typeof joints, Vec3>>;
  weights: string;
};
export type StageCamera = {
  id: string;
  name: string;
  eye: Vec3;
  target: Vec3;
  lens: number;
};
export type Figure = {frame:"male"|"female"; age:"adult"|"youth"|"child"};
export type StageObject = {
  figure?: Figure;
  id: string;
  kind: keyof typeof stageItems;
  name: string;
  color: string;
  hidden?: boolean;
  locked?: boolean;
  mesh?: string;
  rig?: StageRig;
  joints?: Partial<Record<keyof typeof joints, number>>;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  pose: "standing" | "walking" | "seated";
};
export const stageMeshBudget = 960000;
export function meshSize(objects: { mesh?: string; rig?: StageRig }[]) {
  return objects.reduce(
    (size, item) =>
      size + (item.mesh?.length ?? 0) + (item.rig?.weights.length ?? 0),
    0,
  );
}
export type StageFrame = {
  camera?: boolean;
  time: number;
  eye: Vec3;
  target: Vec3;
  lens: number;
  actors: {
    id: string;
    position: Vec3;
    rotation: Vec3;
    scale: Vec3;
    pose: StageObject["pose"];
    joints?: StageObject["joints"];
  }[];
};
export type Stage = {
  objects: StageObject[];
  eye: Vec3;
  target: Vec3;
  lens: number;
  background: string;
  floor?: string;
  showFloor?: boolean;
  floorOpacity?: number;
  exposure?: number;
  keyColor?: string;
  keyAngle?: number;
  keyHeight?: number;
  shadows?: boolean;
  fillColor?: string;
  fillPower?: number;
  rimColor?: string;
  rimPower?: number;
  ratio: (typeof stageRatios)[number];
  grid: boolean;
  light: number;
  frames?: StageFrame[];
  duration?: number;
  fps?: 24 | 25 | 30 | 60;
  cameras?: StageCamera[];
  panorama?: string;
};
export type TrackItem = {
  id: string;
  media: string;
  name: string;
  kind: "image" | "video" | "audio";
  start: number;
  at?: number;
  track?: number;
  duration: number;
  volume: number;
  speed?: number;
  rotation?: number;
  flipX?: boolean;
  flipY?: boolean;
  crop?: number;
  caption?: string;
  x: number;
  y: number;
  scale: number;
  opacity: number;
  hidden: boolean;
};
export type StageTake = {
  media: string;
  kind: "image" | "video";
  name: string;
};
export type SubtitleCue = {id:string;start:number;end:number;text:string};
export type FusionMark = {
  id: string;
  kind: "pen" | "arrow" | "text";
  points: [number, number][];
  color: string;
  width: number;
  text?: string;
};
export type FusionBoard = {
  width: number;
  height: number;
  prompt?: string;
  marks?: FusionMark[];
};
export const fusionLimits = {
  minSize: 16,
  maxSize: 8192,
  pixels: 16_777_216,
  marks: 128,
  pointsPerMark: 512,
  points: 8192,
  text: 200,
  prompt: 12_000,
} as const;
export type Workbench = {
  fusion?: FusionBoard;
  layerSize?: { width: number; height: number; useOriginal: boolean };
  subtitles?: SubtitleCue[];
  takes?: StageTake[];
  kind: WorkbenchKind;
  scene?: Stage;
  rehearsal?: Stage;
  mode?: "static" | "dynamic";
  items?: TrackItem[];
  ratio?: (typeof stageRatios)[number];
};
export const stageLimits = { objects: 64, frames: 40, duration: 120 } as const;
export function stageDuration(stage: Stage) {
  return stage.duration ?? Math.max(20, stage.frames?.at(-1)?.time ?? 0);
}
export function directorRehearsal(workbench: Pick<Workbench, "scene" | "rehearsal">) {
  return workbench.rehearsal ?? workbench.scene;
}
export function directorWorkbench(stage: Stage): Workbench {
  const { frames, ...layout } = stage;
  return {
    kind: "director",
    scene: layout,
    ...(frames?.length && { mode: "dynamic", rehearsal: stage }),
  };
}
export function emptyStage(): Stage {
  return {
    objects: [],
    eye: [4, 2.25, 7.5],
    target: [0, 0.9, 0],
    lens: 35,
    background: "#171717",
    floor: "#242424",
    floorOpacity: 0.5,
    keyAngle: -34,
    keyHeight: 51,
    fillPower: 2.1,
    rimPower: 1.1,
    exposure: 1.05,
    duration: 20,
    fps: 30,
    cameras: [
      {
        id: "camera_1",
        name: "机位",
        eye: [0, 2.1, 16],
        target: [0, 0.9, 0],
        lens: 35,
      },
    ],
    ratio: "16:9",
    grid: true,
    light: 3.4,
  };
}
const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const bounded = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const vector = (v: unknown, min = -1000, max = 1000) =>
  Array.isArray(v) && v.length === 3 && v.every((n) => bounded(n, min, max));
const name = (v: unknown) => typeof v === "string" && v.length <= 80;
export function truncateCanvasLabel(label: string, limit = 80) {
  return label
    .slice(0, limit)
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
}
const color = (v: unknown) =>
  typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
const id = (v: unknown) => typeof v === "string" && /^[\w-]{1,80}$/.test(v);
function validFusionMark(mark: unknown): mark is FusionMark {
  if (
    !isRecord(mark) ||
    !id(mark.id) ||
    !color(mark.color) ||
    !bounded(mark.width, 0.001, 0.2) ||
    !Array.isArray(mark.points) ||
    !mark.points.length ||
    mark.points.length > fusionLimits.pointsPerMark ||
    !mark.points.every(
      (p) =>
        Array.isArray(p) && p.length === 2 && p.every((v) => bounded(v, 0, 1)),
    )
  )
    return false;
  if (mark.kind === "text") {
    return (
      typeof mark.text === "string" && mark.text.length <= fusionLimits.text
    );
  }
  return mark.kind === "arrow" || mark.kind === "pen";
}
function validFusionBoard(value: unknown) {
  if (
    !isRecord(value) ||
    !Number.isInteger(value.width) ||
    !Number.isInteger(value.height) ||
    !bounded(value.width, fusionLimits.minSize, fusionLimits.maxSize) ||
    !bounded(value.height, fusionLimits.minSize, fusionLimits.maxSize) ||
    Number(value.width) * Number(value.height) > fusionLimits.pixels ||
    (value.prompt !== undefined &&
      (typeof value.prompt !== "string" ||
        value.prompt.length > fusionLimits.prompt))
  )
    return false;
  const marks = value.marks;
  return (
    marks === undefined ||
    (Array.isArray(marks) &&
      marks.length <= fusionLimits.marks &&
      marks.every(validFusionMark) &&
      new Set(marks.map((m) => m.id)).size === marks.length &&
      marks.reduce((points, m) => points + m.points.length, 0) <=
        fusionLimits.points)
  );
}
const validJoints = (v: unknown) =>
  v === undefined ||
  (isRecord(v) &&
    Object.entries(v).every(
      ([key, angle]) => Object.hasOwn(joints, key) && bounded(angle, -170, 170),
    ));
const ratio = (v: unknown) => stageRatios.some((r) => r === v);
function validList(
  value: unknown,
  accepts: (v: Record<string, unknown>) => boolean,
) {
  return (
    Array.isArray(value) &&
    value.length <= 64 &&
    value.every((v) => isRecord(v) && id(v.id) && name(v.name) && accepts(v)) &&
    new Set(value.map((v) => v.id)).size === value.length
  );
}
export function validWorkbench(
  value: unknown,
  nodeType: string,
): value is Workbench {
  if (
    !isRecord(value) ||
    typeof value.kind !== "string" ||
    !Object.hasOwn(outputKinds, value.kind) ||
    outputKinds[value.kind as WorkbenchKind] !== nodeType
  )
    return false;
  if (value.fusion !== undefined && (value.kind !== "layers" || !validFusionBoard(value.fusion))) return false;
  if (value.layerSize !== undefined) {
    const size = value.layerSize;
    if (value.kind !== "layers" || value.fusion !== undefined || !isRecord(size) ||
        !Number.isSafeInteger(size.width) || Number(size.width) < 1 || Number(size.width) > 16384 ||
        !Number.isSafeInteger(size.height) || Number(size.height) < 1 || Number(size.height) > 16384 ||
        Number(size.width) * Number(size.height) > 32_000_000 ||
        typeof size.useOriginal !== "boolean") return false;
  }
  if (value.subtitles !== undefined) {
    const cues = value.subtitles;
    if (value.kind!=="timeline" || !Array.isArray(cues) || cues.length>256 ||
      !cues.every(c=>isRecord(c) && id(c.id) && bounded(c.start,0,7200) && bounded(c.end,0,7200) &&
        Number(c.end)>Number(c.start) && typeof c.text==="string" && c.text.length<=500) ||
      new Set(cues.map(c=>c.id)).size!==cues.length) return false;
  }
  if (value.kind === "director") {
    const s = value.scene;
    return (
      (value.takes === undefined ||
        (Array.isArray(value.takes) &&
          value.takes.length <= 40 &&
          value.takes.every(
            (t) =>
              isRecord(t) &&
              typeof t.media === "string" &&
              /^[0-9a-f]{32}$/.test(t.media) &&
              ["image", "video"].includes(String(t.kind)) &&
              name(t.name),
          ))) &&
      (value.mode === undefined ||
        value.mode === "static" ||
        value.mode === "dynamic") &&
      (value.rehearsal === undefined ||
        validWorkbench(
          { kind: "director", scene: value.rehearsal },
          "image",
        )) &&
      value.items === undefined &&
      isRecord(s) &&
      (s.panorama === undefined ||
        (typeof s.panorama === "string" &&
          /^[0-9a-f]{32}$/.test(s.panorama))) &&
      (s.cameras === undefined ||
        validList(
          s.cameras,
          (c) => vector(c.eye) && vector(c.target) && bounded(c.lens, 12, 150),
        )) &&
      vector(s.eye) &&
      vector(s.target) &&
      bounded(s.lens, 12, 150) &&
      color(s.background) &&
      [s.floor, s.keyColor, s.fillColor, s.rimColor].every(
        (c) => c === undefined || color(c),
      ) &&
      [s.showFloor, s.shadows].every(
        (v) => v === undefined || typeof v === "boolean",
      ) &&
      (s.floorOpacity === undefined || bounded(s.floorOpacity, 0, 1)) &&
      (s.duration === undefined || bounded(s.duration, 1, stageLimits.duration)) &&
      (s.fps === undefined ||
        ([24, 25, 30, 60].includes(Number(s.fps)) &&
          typeof s.fps === "number")) &&
      (s.exposure === undefined || bounded(s.exposure, 0.1, 3)) &&
      (s.keyAngle === undefined || bounded(s.keyAngle, -180, 180)) &&
      (s.keyHeight === undefined || bounded(s.keyHeight, 0, 90)) &&
      [s.fillPower, s.rimPower].every(
        (v) => v === undefined || bounded(v, 0, 5),
      ) &&
      (s.frames === undefined ||
        (Array.isArray(s.frames) &&
          s.frames.length <= stageLimits.frames &&
          s.frames.every(
            (f, index, frames) =>
              isRecord(f) &&
              bounded(f.time, 0, (s.duration as number | undefined) ?? stageLimits.duration) &&
              (f.camera === undefined || typeof f.camera === "boolean") &&
              (index === 0 || (f.time as number) > frames[index - 1].time) &&
              vector(f.eye) &&
              vector(f.target) &&
              bounded(f.lens, 12, 150) &&
              Array.isArray(f.actors) &&
              f.actors.length <= stageLimits.objects &&
              new Set(f.actors.map((a) => (isRecord(a) ? a.id : null))).size ===
                f.actors.length &&
              f.actors.every(
                (a) =>
                  isRecord(a) &&
                  id(a.id) &&
                  validJoints(a.joints) &&
                  vector(a.position) &&
                  vector(a.rotation) &&
                  vector(a.scale, 0.01, 100) &&
                  ["standing", "walking", "seated"].some((p) => p === a.pose),
              ),
          ))) &&
      ratio(s.ratio) &&
      typeof s.grid === "boolean" &&
      bounded(s.light, 0, 5) &&
      validList(
        s.objects,
        (o) =>
          typeof o.kind === "string" &&
          Object.hasOwn(stageItems, o.kind) &&
          (o.kind === "model"
            ? typeof o.mesh === "string" &&
              o.mesh.length >= 24 &&
              o.mesh.length <= 240000 &&
              o.mesh.length % 24 === 0 &&
              /^[a-zA-Z0-9+/]+$/.test(o.mesh)
            : o.mesh === undefined) &&
          (o.rig === undefined ||
            (typeof o.mesh === "string" &&
              isRecord(o.rig) &&
              isRecord(o.rig.pivots) &&
              Object.entries(o.rig.pivots).every(
                ([k, v]) => Object.hasOwn(joints, k) && vector(v, -20, 20),
              ) &&
              typeof o.rig.weights === "string" &&
              o.rig.weights.length === (o.mesh.length * 2) / 3 &&
              /^[a-zA-Z0-9+/]+$/.test(o.rig.weights))) &&
          color(o.color) &&
          vector(o.position) &&
          (o.hidden === undefined || typeof o.hidden === "boolean") &&
          (o.locked === undefined || typeof o.locked === "boolean") &&
          (o.figure === undefined || o.kind==="person" && isRecord(o.figure) &&
            (o.figure.frame==="male" || o.figure.frame==="female") &&
            (o.figure.age==="adult" || o.figure.age==="youth" || o.figure.age==="child")) &&
          validJoints(o.joints) &&
          vector(o.rotation) &&
          vector(o.scale, 0.01, 100) &&
          ["standing", "walking", "seated"].some((p) => p === o.pose),
      ) &&
      meshSize(s.objects as StageObject[]) <= stageMeshBudget
    );
  }
  if (
    value.takes !== undefined ||
    value.mode !== undefined ||
    value.rehearsal !== undefined
  )
    return false;
  if (value.kind === "timeline" || value.kind === "layers") {
    return (
      value.scene === undefined &&
      ratio(value.ratio) &&
      validList(
        value.items,
        (i) =>
          typeof i.media === "string" &&
          /^[0-9a-f]{32}$/.test(i.media) &&
          (value.kind === "layers"
            ? i.kind === "image"
            : ["image", "video", "audio"].some((k) => k === i.kind)) &&
          bounded(i.start, 0, 3600) &&
          (i.at === undefined || bounded(i.at, 0, 3600)) &&
          (i.track === undefined || (bounded(i.track, 0, 7) && Number.isInteger(i.track))) &&
          bounded(i.duration, 0.1, 3600) &&
          bounded(i.volume, 0, 1) &&
          (i.speed === undefined || bounded(i.speed, 0.25, 4)) &&
          (i.rotation === undefined || bounded(i.rotation, -180, 180)) &&
          (i.flipX === undefined || typeof i.flipX === "boolean") &&
          (i.flipY === undefined || typeof i.flipY === "boolean") &&
          (i.crop === undefined || bounded(i.crop, 0, 0.44)) &&
          (i.caption === undefined ||
            (typeof i.caption === "string" && i.caption.length <= 200)) &&
          bounded(i.x, -2, 2) &&
          bounded(i.y, -2, 2) &&
          bounded(i.scale, 0.05, 10) &&
          bounded(i.opacity, 0, 1) &&
          typeof i.hidden === "boolean",
      )
    );
  }
  return value.scene === undefined && value.items === undefined;
}
