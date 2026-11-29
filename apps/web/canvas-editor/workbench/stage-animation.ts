import type {
  Stage,
  StageFrame,
  StageObject,
  Vec3,
} from "@fumiao/web-compat/canvas-workbench";
export function stageFrame(stage: Stage, time: number): StageFrame {
  return {
    time,
    eye: stage.eye,
    target: stage.target,
    lens: stage.lens,
    actors: stage.objects.map(
      ({ id, position, rotation, scale, pose, joints }) => ({
        id,
        position,
        rotation,
        scale,
        pose,
        ...(joints && { joints }),
      }),
    ),
  };
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const vector = (a: Vec3, b: Vec3, t: number) =>
  a.map((v, i) => mix(v, b[i], t)) as Vec3;
function interpolateJoints(
  start: StageObject["joints"],
  end: StageObject["joints"],
  time: number,
) {
  if (!start && !end) return undefined;
  const keys = new Set([
    ...Object.keys(start ?? {}),
    ...Object.keys(end ?? {}),
  ] as (keyof NonNullable<StageObject["joints"]>)[]);
  return Object.fromEntries(
    [...keys].map((key) => [
      key,
      mix(start?.[key] ?? 0, end?.[key] ?? 0, time),
    ]),
  );
}
function interval<T extends { time: number }>(keys: T[], time: number) {
  if (!keys.length) return;
  const index = keys.findIndex((k) => k.time >= time);
  const end = index === -1 ? keys.at(-1)! : keys[index];
  const start = index > 0 ? keys[index - 1] : end;
  return {
    start,
    end,
    t:
      end.time === start.time
        ? 0
        : Math.max(
            0,
            Math.min(1, (time - start.time) / (end.time - start.time)),
          ),
  };
}
export function sampleStage(stage: Stage, time: number): Stage {
  const keys = stage.frames;
  if (!keys?.length) return stage;
  const camera = interval(
    keys.filter((f) => f.camera !== false),
    time,
  );
  return {
    ...stage,
    ...(camera && {
      eye: vector(camera.start.eye, camera.end.eye, camera.t),
      target: vector(camera.start.target, camera.end.target, camera.t),
      lens: mix(camera.start.lens, camera.end.lens, camera.t),
    }),
    objects: stage.objects.map((obj) => {
      const at = interval(
        keys.flatMap((f) => {
          const actor = f.actors.find((a) => a.id === obj.id);
          return actor ? [{ ...actor, time: f.time }] : [];
        }),
        time,
      );
      if (!at) return obj;
      const { start, end, t } = at;
      return {
        ...obj,
        position: vector(start.position, end.position, t),
        rotation: vector(start.rotation, end.rotation, t),
        scale: vector(start.scale, end.scale, t),
        pose: t < 0.5 ? start.pose : end.pose,
        joints: interpolateJoints(start.joints, end.joints, t),
      };
    }),
  };
}
export function setTrackKey(
  stage: Stage,
  track: string | null,
  time: number,
  from?: number,
) {
  const frames = stage.frames ?? [],
    source =
      from === undefined
        ? stageFrame(stage, time)
        : frames.find((f) => f.time === from);
  if (!source || time < 0 || time > (stage.duration ?? 20) || from === time)
    return frames;
  const actor =
    track === null ? undefined : source.actors.find((a) => a.id === track);
  if ((track !== null && !actor) || (track === null && source.camera === false))
    return frames;
  let rest = frames
    .map((f) => {
      if (f.time !== from) return f;
      return track === null
        ? { ...f, camera: false }
        : { ...f, actors: f.actors.filter((a) => a.id !== track) };
    })
    .filter((f) => f.camera !== false || f.actors.length);
  const dest = rest.find((f) => f.time === time) ?? {
    ...stageFrame(sampleStage(stage, time), time),
    camera: false,
    actors: [],
  };
  const key =
    track === null
      ? {
          ...dest,
          eye: source.eye,
          target: source.target,
          lens: source.lens,
          camera: true,
        }
      : {
          ...dest,
          actors: [...dest.actors.filter((a) => a.id !== track), actor!],
        };
  rest = [...rest.filter((f) => f.time !== time), key].sort(
    (a, b) => a.time - b.time,
  );
  if (rest.length > 40) throw new Error("最多设置 40 个关键帧");
  return rest;
}
/** Insert keys for one channel without resetting the camera or another actor's animation. */
function addMotion(
  stage: Stage,
  start: number,
  end: number,
  steps: number,
  change: (frame: StageFrame, t: number) => StageFrame,
) {
  const timestamps = new Set((stage.frames ?? []).map((f) => f.time));
  for (let i = 0; i <= steps; i++)
    timestamps.add(
      Math.round((start + ((end - start) * i) / steps) * 100) / 100,
    );
  if (timestamps.size > 40)
    throw new Error("此段动作会超过 40 个关键帧，请缩短轨迹或移除部分关键帧");
  return [...timestamps]
    .sort((a, b) => a - b)
    .map((time) => {
      const frame =
        stage.frames?.find((f) => f.time === time) ??
        stageFrame(sampleStage(stage, time), time);
      return time < start || time > end
        ? frame
        : change(frame, (time - start) / (end - start));
    });
}
export function motionKeys(
  stage: Stage,
  id: string | null,
  points: Vec3[],
  start: number,
  end: number,
) {
  if (points.length < 2 || start >= end)
    throw new Error("至少需要两个轨迹点，且开始时间须早于结束时间");
  return addMotion(stage, start, end, points.length - 1, (frame, t) => {
    const at = t * (points.length - 1),
      left = Math.floor(at),
      right = Math.min(points.length - 1, left + 1);
    const position = vector(points[left], points[right], at - left);
    return id
      ? {
          ...frame,
          actors: frame.actors.map((a) =>
            a.id === id ? { ...a, position } : a,
          ),
        }
      : { ...frame, eye: position };
  });
}
export const stageActions = {
  walk: "行走",
  run: "奔跑",
  wave: "挥手",
  turn: "转身",
} as const;
export function actorAction(
  stage: Stage,
  object: StageObject,
  action: keyof typeof stageActions,
  start: number,
  end: number,
) {
  return addMotion(stage, start, end, 8, (frame, t) => {
    const swing = Math.sin(t * Math.PI * (action === "run" ? 4 : 2)),
      power = action === "run" ? 42 : 26;
    const arms =
      action === "wave"
        ? { rightArm: -115, rightElbow: -55 + swing * 36 }
        : action === "turn"
          ? {}
          : {
              leftLeg: power * swing,
              rightLeg: -power * swing,
              leftArm: -power * swing,
              rightArm: power * swing,
              leftKnee: Math.max(0, -swing) * 30,
              rightKnee: Math.max(0, swing) * 30,
            };
    return {
      ...frame,
      actors: frame.actors.map((a) =>
        a.id !== object.id
          ? a
          : {
              ...a,
              rotation:
                action === "turn"
                  ? [
                      a.rotation[0],
                      object.rotation[1] + Math.PI * 2 * t,
                      a.rotation[2],
                    ]
                  : a.rotation,
              joints: { ...a.joints, ...arms },
            },
      ),
    };
  });
}
