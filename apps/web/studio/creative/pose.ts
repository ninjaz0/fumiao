import {
  emptyStage,
  type StageObject,
} from "@fumiao/web-compat/canvas-workbench";
import { stageFrame } from "../../canvas-editor/workbench/stage-animation";

const jointOrder = [
  "leftArm",
  "rightArm",
  "leftElbow",
  "rightElbow",
  "leftLeg",
  "rightLeg",
  "leftKnee",
  "rightKnee",
] as const;
export const posePrompt = [
  "观察附图中的 3×3 视频采样，从左到右、从上到下按时间排列。追踪同一位主要人物，把动作估计为可编辑的 3D 导演台关键帧。",
  '仅输出 JSON，格式为 {"frames":[{"index":0,"x":0,"z":0,"yaw":0,"joints":[0,0,0,0,0,0,0,0]}]}。每个可辨认的采样返回一帧，index 是 0–8；看不到人物的帧请省略。全片无人则返回空数组。',
  "x 和 z 是相对第一帧的水平和前后位移（米），yaw 是绕竖直轴转身的角度。关节按左臂、右臂、左肘、右肘、左腿、右腿、左膝、右膝排序。站直时均为零度，肘部屈曲为负、膝部屈曲为正，角度范围为 -160 到 160。",
].join("\n");

export function readPose(reply: string, duration: number) {
  const json = reply
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  let frames: unknown;
  try {
    frames = JSON.parse(json).frames;
  } catch {
    throw new Error("无法读取动作数据，请让模型按提示返回 JSON");
  }
  if (!Array.isArray(frames) || !frames.length)
    throw new Error("画面中没有可用的人物动作");
  if (
    frames.length > 9 ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > 120.05
  )
    throw new Error("动作帧或视频时长超出导演台范围");
  const result = emptyStage();
  result.eye = [0, 1.2, 5];
  result.target = [0, 0.92, 0];
  result.duration = Math.max(1, Math.min(120, duration));
  const actor: StageObject = {
    id: crypto.randomUUID(),
    kind: "person",
    name: "动捕角色",
    color: "#d7b399",
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    pose: "standing",
  };
  result.objects = [actor];
  result.frames = [];
  const finite = (v: unknown, min: number, max: number) =>
    typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
  let last = -1;
  for (const frame of frames) {
    if (
      !frame ||
      !Number.isInteger(frame.index) ||
      frame.index <= last ||
      frame.index > 8 ||
      !finite(frame.x, -12, 12) ||
      !finite(frame.z, -12, 12) ||
      !finite(frame.yaw, -360, 360) ||
      !Array.isArray(frame.joints) ||
      frame.joints.length !== 8 ||
      !frame.joints.every((v: unknown) => finite(v, -160, 160))
    )
      throw new Error("动作数据无效，请重新分析采样画面");
    last = frame.index;
    actor.position = [frame.x, 0, frame.z];
    actor.rotation = [0, frame.yaw, 0];
    actor.joints = Object.fromEntries(
      jointOrder.map((key, i) => [key, frame.joints[i]]),
    );
    result.frames.push({
      ...stageFrame(result, (frame.index / 8) * result.duration),
      camera: false,
    });
  }
  Object.assign(actor, result.frames[0].actors[0]);
  return result;
}
