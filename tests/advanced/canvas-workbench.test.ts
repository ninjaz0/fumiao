import assert from "node:assert/strict";
import test from "node:test";
import {
  emptyStage,
  validWorkbench,
  type StageObject,
} from "@fumiao/web-compat/canvas-workbench.js";
import {
  sampleStage,
  stageFrame,
} from "../../apps/web/canvas-editor/workbench/stage-animation.js";
import { importStageModel } from "../../apps/web/canvas-editor/workbench/import-model.js";
import { applyDirectorPlan, readDirectorPlan } from "../../apps/web/canvas-editor/workbench/director-plan.js";
import {
  activeClips,
  assetClip,
  sequenceLayout,
  splitClip,
} from "../../apps/web/canvas-editor/workbench/sequence.js";
import { quoteLegacyModel } from "../../apps/web/studio/state.js";

test("audio tiers resolve the current plugin price and exact workspace balance", () => {
  const studio = {
    model_forms: {
      voice: {
        fields: {},
        references: { min: 0, max: 0 },
        tiers: [
          { tier: "free", when: { mode: ["preview"] } },
          { tier: "paid", when: { mode: ["narration"] } },
          { tier: "unpriced", when: { mode: ["other"] } },
        ],
      },
    },
    pricing: { items: [
      { key: "voice|free", amount: 0 },
      { key: "voice|paid", amount: 2 },
      { key: "voice|unpriced", amount: null },
    ] },
    credits: {
      available: 2, reserved: 0,
      exact: { available: "1.95", balance: "2", reserved: "0.05" },
    },
  };
  assert.deepEqual(quoteLegacyModel(studio, "voice", { mode: "preview" }),
    { amount: 0, available: 2, allowed: true, label: "0 积分" });
  assert.deepEqual(quoteLegacyModel(studio, "voice", { mode: "narration" }),
    { amount: 2, available: 2, allowed: false, label: "2 积分 · 余额不足" });
  assert.equal(quoteLegacyModel(studio, "voice", { mode: "other" }).label, "未定价");
  assert.equal(quoteLegacyModel(studio, "voice", {}).allowed, false);
});

test("3D model import keeps the stage object name well-formed at the canvas limit", async () => {
  const name = "model".padEnd(79, "x");
  const triangle = "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n";
  const model = await importStageModel(new File([triangle], name + "🎬.obj"));
  assert.equal(model.name, name);
  assert.ok(validWorkbench({ kind: "director", scene: { ...emptyStage(), objects: [model] } }, "image"));
});

test("imported rigs retain skin weights by vertex and validate against the rehearsal length", () => {
  const scene = emptyStage();
  const actor: StageObject = {
    id: "imported",
    name: "角色",
    kind: "model",
    mesh: "A".repeat(24),
    rig: {
      pivots: { leftArm: [0, 1, 0], leftElbow: [0, 0.5, 0] },
      weights: "A".repeat(16),
    },
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    color: "#ffffff",
    pose: "standing",
  };
  scene.objects = [actor];
  scene.fps = 24;
  scene.duration = 20;
  scene.frames = [stageFrame(scene, 19.5)];
  assert.ok(validWorkbench({ kind: "director", scene }, "image"));
  assert.equal(
    validWorkbench(
      { kind: "director", scene: { ...scene, duration: 18 } },
      "image",
    ),
    false,
  );
  actor.rig!.weights = "A".repeat(12);
  assert.equal(validWorkbench({ kind: "director", scene }, "image"), false);
});
test("director frames interpolate camera and object transforms across a saved scene", () => {
  const actor: StageObject = {
    id: "a",
    kind: "person",
    name: "人物",
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    color: "#dddddd",
    pose: "standing",
    joints: { leftElbow: 20 },
  };
  const start = { ...emptyStage(), objects: [actor] };
  const end = {
    ...start,
    lens: 85,
    objects: [
      {
        ...actor,
        position: [4, 0, -2] as [number, number, number],
        pose: "walking" as const,
        joints: { leftElbow: 80, rightArm: -30 },
      },
    ],
  };
  const shot = { ...end, frames: [stageFrame(start, 0), stageFrame(end, 4)] };
  const middle = sampleStage(shot, 2);
  assert.equal(middle.lens, 60);
  assert.deepEqual(middle.objects[0].joints, { leftElbow: 50, rightArm: -15 });
  assert.deepEqual(middle.objects[0].position, [2, 0, -1]);
  assert.deepEqual(sampleStage(shot, 20).objects[0].position, [4, 0, -2]);
  assert.deepEqual(start.objects[0].position, [0, 0, 0]);
});

test("director plans merge object and camera tracks with the saved scene", () => {
  const lead: StageObject = {
    id: "lead", name: "主角", kind: "person", color: "#dfac90",
    position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], pose: "standing",
  };
  const prop: StageObject = { ...lead, id: "prop", name: "门", kind: "wall", locked: true };
  const scene = { ...emptyStage(), objects: [lead, prop], duration: 12 };
  const frames = [0, 2, 4, 12].map(time => stageFrame(scene, time));
  const base = { ...scene, frames };
  const raw = {
    objects: [
      { id: lead.id, yaw: 90, pose: "walking", route: [
        { time: 0, position: [0, 0, 0] },
        { time: 3, position: [3, 0, 0], pose: "standing" },
      ] },
      { name: "桌子", kind: "table", position: [2, 0, -1], scale: [1, 1.1, 1] },
    ],
    camera: [
      { time: 0, eye: [-1, 1.8, 5], target: [0, 1, 0], lens: 30 },
      { time: 3, eye: [2, 1.8, 5], target: [3, 1, 0], lens: 60 },
    ],
  };
  const plan = readDirectorPlan("主角向右走，镜头跟拍。\n\n```director-plan\n" + JSON.stringify(raw) + "\n```");
  assert.equal(plan?.summary, "主角向右走，镜头跟拍。");
  assert.ok(plan?.plan);
  const next = applyDirectorPlan(base, plan.plan);
  assert.deepEqual(next.objects.find((object) => object.id === prop.id), prop);
  assert.equal(next.objects.at(-1)?.kind, "table");
  const mid = sampleStage(next, 1.5);
  assert.deepEqual(mid.objects[0].position, [1.5, 0, 0]);
  assert.equal(mid.objects[0].rotation[1], Math.PI / 2);
  assert.equal(sampleStage(next, 0).objects[0].pose, "walking");
  assert.equal(sampleStage(next, 3).objects[0].pose, "standing");
  assert.equal(mid.lens, 45);
  assert.deepEqual(next.frames?.find(({ time }) => time === 2)?.actors.map(({ id }) => id), ["prop"]);
  assert.equal(next.frames?.find(({ time }) => time === 2)?.camera, false);
  assert.deepEqual(next.frames?.slice(-2), frames.slice(-2));
  assert.deepEqual(base.frames, frames);
  assert.ok(validWorkbench({ kind: "director", scene, rehearsal: next, mode: "dynamic" }, "image"));

  assert.throws(() => applyDirectorPlan(base, { objects: [{ id: prop.id, yaw: 90 }] }), /解锁/);
  assert.throws(() => applyDirectorPlan(base, { duration: 1 }), /时长/);
  assert.throws(() => applyDirectorPlan(base, { camera: [{ time: 0, eye: [0, 0, 0], target: [0, 0, 0] }] }), /对焦点/);
  assert.equal(readDirectorPlan('```director-plan\n{"camera":[{"time":2,"eye":[0,0,5]},{"time":1,"eye":[0,0,2]}]}\n```')?.plan, null);
});
test("timeline sound and picture play together and hidden clips do not consume time", () => {
  const a = assetClip({ id: "a", kind: "image", title: "开场", seconds: 2 }),
    b = assetClip({ id: "b", kind: "video", title: "场景", seconds: 3 });
  const sound = assetClip({
    id: "c",
    kind: "audio",
    title: "音乐",
    seconds: 4,
  });
  const clips = [a, { ...b, id: "hidden", hidden: true }, b, sound];
  assert.equal(sequenceLayout(clips).duration, 5);
  assert.deepEqual(
    activeClips(clips, 2.5).map((c) => [c.item.media, c.at]),
    [
      ["b", 2],
      ["c", 0],
    ],
  );
  assert.deepEqual(activeClips(clips, 5), []);
});

test("actor paths and actions work on existing camera keys without adding keys to other tracks", async () => {
  const { motionKeys, actorAction, setTrackKey } =
    await import("../../apps/web/canvas-editor/workbench/stage-animation.js");
  const { validWorkbench } =
    await import("@fumiao/web-compat/canvas-workbench.js");
  const person: StageObject = {
    id: "p",
    kind: "person",
    name: "演员",
    color: "#889099",
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    pose: "standing",
  };
  const stage = {
    ...emptyStage(),
    objects: [person, { ...person, id: "other" }],
  };
  const start = { ...stage, frames: setTrackKey(stage, null, 0) };
  const scene = { ...start, frames: setTrackKey({ ...start, lens: 85 }, null, 4) };
  const animated = {
    ...scene,
    frames: actorAction(scene, person, "wave", 0, 4),
  };
  assert.equal(animated.frames.find((f) => f.time === 0)?.actors[0]?.joints?.rightArm, -115);
  const paths = {
    ...animated,
    frames: motionKeys(
      animated,
      person.id,
      [
        [1, 0, 1],
        [5, 0, 3],
      ],
      0,
      4,
    ),
  };
  const mid = sampleStage(paths, 2);
  assert.deepEqual(sampleStage(paths, 0).objects[0].position, [1, 0, 1]);
  assert.deepEqual(sampleStage(paths, 4).objects[0].position, [5, 0, 3]);
  assert.deepEqual(mid.eye, stage.eye);
  assert.equal(mid.lens, 60);
  assert.deepEqual(mid.objects[0].position, [3, 0, 2]);
  assert.equal(mid.objects[0].joints?.rightArm, -115);
  assert.deepEqual(mid.objects[1].position, [0, 0, 0]);
  assert.deepEqual(paths.frames.filter((f) => f.camera !== false).map((f) => f.time), [0, 4]);
  assert.ok(paths.frames.every((f) => f.actors.every((a) => a.id === person.id)));
  assert.equal(
    validWorkbench({ kind: "director", scene: paths }, "image"),
    true,
  );
  assert.equal(
    validWorkbench(
      {
        kind: "director",
        scene: { ...paths, frames: [...paths.frames].reverse() },
      },
      "image",
    ),
    false,
  );
});

test("camera paths add camera keys at actor-only frames and preserve fractional in- and out-points", async () => {
  const { motionKeys, setTrackKey } =
    await import("../../apps/web/canvas-editor/workbench/stage-animation.js");
  const person: StageObject = {
    id: "p", kind: "person", name: "演员", color: "#889099",
    position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], pose: "standing",
  };
  const start = 0.004;
  const end = 3.004;
  const stage = { ...emptyStage(), objects: [person] };
  const first = { ...stage, frames: setTrackKey(stage, person.id, start) };
  const last: StageObject = { ...person, position: [6, 0, 0] };
  const scene = { ...first, frames: setTrackKey({ ...first, objects: [last] }, person.id, end) };
  const frames = motionKeys(scene, null, [[1, 2, 3], [2, 3, 4], [5, 6, 7]], start, end);
  const result = { ...scene, frames };
  assert.deepEqual(sampleStage(result, start).eye, [1, 2, 3]);
  assert.deepEqual(sampleStage(result, end).eye, [5, 6, 7]);
  assert.deepEqual(sampleStage(result, end).target, stage.target);
  assert.deepEqual(sampleStage(result, end).objects[0].position, last.position);
  assert.deepEqual(frames.flatMap((f) => f.actors.length ? [f.time] : []), [start, end]);
  assert.ok(frames.every((f) => f.camera === true && f.time >= start && f.time <= end));
  assert.ok(validWorkbench({ kind: "director", scene: result }, "image"));
});

test("native reference order keeps linked and uploaded items together through deletion and refresh", async () => {
  const { orderedCanvasRefs } =
    await import("@fumiao/web-compat/canvas-references.js");
  assert.deepEqual(
    orderedCanvasRefs(
      ["upstream", null, "attached", "fresh", "attached"],
      ["missing", "attached", "upstream", "attached"],
    ),
    ["attached", "upstream", "fresh"],
  );
});

test("timeline splits preserve source and playback across clip positions, trims and speeds", () => {
  const picture = assetClip({ id: "f", kind: "video", title: "片段", seconds: 4 });
  const leadIn = assetClip({ id: "lead", kind: "image", title: "片头", seconds: 2 });
  const audio = assetClip({
    id: "a",
    kind: "audio",
    title: "配音",
    seconds: 5,
  });

  for (const at of [undefined, 4]) {
    const begins = at ?? 2;
    for (const start of [0, 1.25, 11]) {
      for (const speed of [0.5, 1, 2]) {
        for (const cut of [0.125, 1.5, 3.875]) {
          const label = JSON.stringify({ at, start, speed, cut });
          const original = { ...picture, at, start, speed };
          const items = [leadIn, original, audio];
          const playhead = begins + cut;
          const clips = splitClip(items, original.id, playhead);
          assert.deepEqual(
            clips.map((clip) => [clip.media, clip.start, clip.duration]),
            [
              ["lead", 0, 2],
              ["f", start, cut],
              ["f", start + cut * speed, 4 - cut],
              ["a", 0, 5],
            ],
            label,
          );
          assert.deepEqual(clips.at(-1), audio, label);
          assert.equal(new Set(clips.map(({ id }) => id)).size, 4, label);
          assert.deepEqual(items[1], { ...picture, at, start, speed }, label);
          assert.equal(sequenceLayout(clips).duration, begins + 4, label);
          for (const when of [playhead - 0.0625, playhead, playhead + 0.0625, begins + 4]) {
            const playing = (sequence: typeof items | typeof clips) => activeClips(sequence, when)
              .map(({ item, at: clipAt }) => [item.media, item.start + (when - clipAt) * (item.speed ?? 1)]);
            assert.deepEqual(playing(clips), playing(items), `${label} at ${when}s`);
          }
        }
      }
    }
  }

  for (const cut of [-0.125, 0, 0.099, 3.901, 4, 4.125]) {
    assert.deepEqual(splitClip([picture], picture.id, cut), [picture], `cut at ${cut}s`);
  }
  const hidden = { ...picture, hidden: true };
  const lateSource = { ...picture, start: 3599, speed: 2 };
  assert.deepEqual(splitClip([hidden], hidden.id, 1.5), [hidden]);
  assert.deepEqual(splitClip([picture], "missing", 1.5), [picture]);
  assert.deepEqual(splitClip([lateSource], lateSource.id, 1.5), [lateSource]);
  const full = Array.from({ length: 64 }, (_, index) =>
    index ? { ...audio, id: `audio-${index}` } : picture,
  );
  assert.deepEqual(splitClip(full, picture.id, 1.5), full);
});

test("retiming an actor key leaves the camera and other tracks at their authored times", async () => {
  const { setTrackKey } =
    await import("../../apps/web/canvas-editor/workbench/stage-animation.js");
  const obj: StageObject = {
    id: "actor",
    kind: "cube",
    name: "箱子",
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    pose: "standing",
    color: "#bbbbbb",
  };
  const start = { ...emptyStage(), objects: [obj] },
    end = {
      ...start,
      lens: 85,
      objects: [{ ...obj, position: [6, 0, 0] as [number, number, number] }],
    };
  const scene = {
    ...start,
    frames: [stageFrame(start, 0), stageFrame(end, 6)],
  };
  const edited = { ...scene, frames: setTrackKey(scene, obj.id, 3, 6) };
  assert.equal(edited.frames.find((f) => f.time === 3)?.camera, false);
  assert.deepEqual(sampleStage(edited, 3).objects[0].position, [6, 0, 0]);
  assert.equal(sampleStage(edited, 3).lens, 60);
  assert.equal(sampleStage(edited, 6).lens, 85);
});

test("融合画板保存精确像素与批注，为旧图层和时间线保留原有格式", () => {
  const layers = { kind: "layers", ratio: "16:9", items: [] };
  const mark = {
    id: "mark",
    kind: "pen",
    color: "#00aaff",
    width: 0.01,
    points: [
      [0, 0],
      [1, 1],
    ],
  };
  const fusion = {
    width: 420,
    height: 320,
    prompt: "匹配两种光源",
    marks: [mark],
  };
  assert.ok(validWorkbench(layers, "image"));
  assert.ok(validWorkbench({ ...layers, fusion }, "image"));
  for (const invalid of [
    { ...fusion, width: 2 },
    { ...fusion, height: 18.1 },
    { ...fusion, width: 8192, height: 8192 },
    { ...fusion, marks: [mark, mark] },
    { ...fusion, marks: [{ ...mark, points: [[0, -1]] }] },
    {
      ...fusion,
      marks: [
        { ...mark, kind: "text", points: [[0, 0]], text: "字".repeat(201) },
      ],
    },
  ])
    assert.equal(
      validWorkbench({ ...layers, fusion: invalid }, "image"),
      false,
    );
  assert.equal(
    validWorkbench({ ...layers, kind: "timeline", fusion }, "video"),
    false,
  );
});
