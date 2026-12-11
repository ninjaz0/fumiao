import {
  joints, stageDuration, stageItems, stageLimits, validWorkbench,
  type Stage, type StageFrame, type StageObject, type Vec3,
} from "@fumiao/web-compat/canvas-workbench";
import { replaceStageTracks, sampleStage, stageFrame } from "./stage-animation";

type ObjectSetup = {
  position?: Vec3;
  yaw?: number;
  scale?: Vec3;
  color?: string;
  pose?: StageObject["pose"];
  joints?: StageObject["joints"];
};
type ObjectRoute = ObjectSetup & {
  id?: string;
  name?: string;
  kind?: Exclude<StageObject["kind"], "model">;
  route?: (ObjectSetup & { time: number; position: Vec3 })[];
};
type CameraKey = { time: number; eye: Vec3; target?: Vec3; lens?: number };
export type DirectorPlan = {
  duration?: number;
  background?: string;
  objects?: ObjectRoute[];
  camera?: CameraKey[];
};
export type ApplyDirectorPlan = (plan: DirectorPlan, basis: string) => Promise<void>;

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
const number = (value: unknown, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
const vector = (value: unknown, min = -1000, max = 1000) =>
  Array.isArray(value) && value.length === 3 && value.every((entry) => number(entry, min, max));
const color = (value: unknown) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

function validSetup(value: Record<string, unknown>): boolean {
  return (value.position === undefined || vector(value.position)) &&
    (value.yaw === undefined || number(value.yaw, -360, 360)) &&
    (value.scale === undefined || vector(value.scale, 0.01, 100)) &&
    (value.color === undefined || color(value.color)) &&
    (value.pose === undefined || ["standing", "walking", "seated"].some((pose) => pose === value.pose)) &&
    (value.joints === undefined || record(value.joints) && Object.entries(value.joints)
      .every(([name, angle]) => Object.hasOwn(joints, name) && number(angle, -170, 170)));
}

function validKeys(value: unknown, validKey: (key: Record<string, unknown>) => boolean) {
  return Array.isArray(value) && value.length > 0 && value.length <= stageLimits.frames &&
    value.every((key, i) => record(key) && number(key.time, 0, stageLimits.duration) &&
      (i === 0 || Number(key.time) > value[i - 1].time) && validKey(key));
}

function validObject(value: unknown): value is ObjectRoute {
  if (!record(value) || !validSetup(value)) return false;
  const { id, name, kind, route } = value;
  return (id === undefined
    ? typeof name === "string" && Boolean(name.trim()) && vector(value.position) &&
      typeof kind === "string" && kind !== "model" && Object.hasOwn(stageItems, kind)
    : typeof id === "string" && /^[\w-]{1,80}$/.test(id) && kind === undefined) &&
    (name === undefined || typeof name === "string" && name.length <= 80) &&
    (route === undefined || validKeys(route, (key) => validSetup(key) && vector(key.position)));
}

function validPlan(value: unknown): value is DirectorPlan {
  if (!record(value)) return false;
  const { duration, background, objects, camera } = value;
  return (duration !== undefined || background !== undefined || objects !== undefined || camera !== undefined) &&
    (duration === undefined || number(duration, 1, stageLimits.duration)) &&
    (background === undefined || color(background)) &&
    (objects === undefined || Array.isArray(objects) && objects.length > 0 &&
      objects.length <= stageLimits.objects && objects.every(validObject)) &&
    (camera === undefined || validKeys(camera, (key) => vector(key.eye) &&
      (key.target === undefined || vector(key.target)) &&
      (key.lens === undefined || number(key.lens, 12, 150))));
}

export function readDirectorPlan(reply: string) {
  const blocks = [...reply.matchAll(/^```director-plan[^\S\r\n]*\r?\n([\s\S]*?)^```[^\S\r\n]*$/gim)];
  if (!/^\s*```director-plan\b/im.test(reply)) return null;
  if (blocks.length !== 1 || blocks[0][1].length > 32_000) return { plan: null, summary: reply };
  const [block, json] = blocks[0];
  try {
    const plan: unknown = JSON.parse(json);
    if (validPlan(plan)) return { plan, summary: reply.replace(block, "").trim() };
  } catch {
    // A partial or unparseable reply stays in the conversation for the user to inspect.
  }
  return { plan: null, summary: reply };
}

function setupObject(object: StageObject, setup: ObjectSetup): StageObject {
  return {
    ...object,
    position: setup.position ?? object.position,
    rotation: setup.yaw === undefined ? object.rotation : [
      object.rotation[0], setup.yaw * Math.PI / 180, object.rotation[2],
    ],
    scale: setup.scale ?? object.scale,
    color: setup.color ?? object.color,
    pose: setup.pose ?? object.pose,
    joints: setup.joints ? { ...object.joints, ...setup.joints } : object.joints,
  };
}

export function applyDirectorPlan(stage: Stage, plan: DirectorPlan): Stage {
  const objects = new Map(stage.objects.map((object) => [object.id, object]));
  const affected = new Set<string>();
  const routes: { id: string; setup: ObjectSetup; keys: NonNullable<ObjectRoute["route"]> }[] = [];
  for (const setup of plan.objects ?? []) {
    const existing = setup.id ? objects.get(setup.id) : undefined;
    if (setup.id && !existing) throw new Error("方案引用的场景对象已移除");
    if (existing?.locked) throw new Error(`请先解锁「${existing.name}」或让 Agent 调整方案`);
    const object = existing ?? {
      id: crypto.randomUUID(), kind: setup.kind!, name: setup.name!, color: "#b5aaa0",
      position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], pose: "standing",
    } satisfies StageObject;
    if (affected.has(object.id)) throw new Error("一个对象只能设置一条路线");
    affected.add(object.id);
    objects.set(object.id, { ...setupObject(object, setup), name: setup.name ?? object.name });
    if (setup.route) routes.push({ id: object.id, setup, keys: setup.route });
  }
  if (objects.size > stageLimits.objects) throw new Error("最多放置 64 个对象");

  const base = { ...stage, objects: [...objects.values()] };
  const tracks: { id: string | null; keys: StageFrame[] }[] = [];
  for (const { id, setup, keys } of routes) {
    tracks.push({ id, keys: keys.map((key) => {
      const sampled = sampleStage(base, key.time);
      const actor = sampled.objects.find((item) => item.id === id)!;
      const object = setupObject(setupObject(actor, setup), key);
      const frame = stageFrame({ ...sampled, objects: [object] }, key.time);
      return { ...frame, camera: false };
    }) });
  }
  if (plan.camera) {
    tracks.push({ id: null, keys: plan.camera.map((key) => {
      const { target, lens } = sampleStage(base, key.time);
      const aim = key.target ?? target;
      if (Math.hypot(...key.eye.map((value, axis) => value - aim[axis])) < 0.05) {
        throw new Error("机位需要与对焦点分开，请让 Agent 调整方案");
      }
      return { time: key.time, eye: key.eye, target: aim, lens: key.lens ?? lens, actors: [] };
    }) });
  }
  const frames = tracks.length ? replaceStageTracks(base, tracks) : base.frames;
  const last = frames?.at(-1)?.time ?? 0;
  if (plan.duration !== undefined && plan.duration < last)
    throw new Error("方案时长短于保留的关键帧，请让 Agent 调整时长");
  const result = {
    ...base,
    background: plan.background ?? base.background,
    duration: plan.duration ?? Math.max(stageDuration(base), last),
    frames,
  };
  if (!validWorkbench({ kind: "director", scene: result }, "image"))
    throw new Error("方案超出场景限制，请让 Agent 调整方案");
  return result;
}
