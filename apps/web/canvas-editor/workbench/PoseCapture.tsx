import { useEffect, useRef, useState } from "react";
import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import {
  emptyStage,
  type Stage,
  type StageObject,
} from "@fumiao/web-compat/canvas-workbench";
import { waitMedia } from "./FrameStudy";
import { stageFrame } from "./stage-animation";

type Point = { x: number; y: number; z: number; visibility?: number };
const radiansToDegrees = 180 / Math.PI;
function bend(a: Point, b: Point, c: Point) {
  const u = [a.x - b.x, a.y - b.y, a.z - b.z],
    v = [c.x - b.x, c.y - b.y, c.z - b.z];
  const dot =
    u.reduce((sum, n, i) => sum + n * v[i], 0) /
    Math.max(0.000001, Math.hypot(...u) * Math.hypot(...v));
  return Math.min(
    160,
    180 - Math.acos(Math.max(-1, Math.min(1, dot))) * radiansToDegrees,
  );
}
function poseAngles(p: Point[]): StageObject["joints"] {
  const tilt = (a: number, b: number) =>
    Math.max(
      -160,
      Math.min(
        160,
        Math.atan2(p[a].z - p[b].z, p[b].y - p[a].y) * radiansToDegrees,
      ),
    );
  return {
    leftArm: tilt(11, 13),
    rightArm: tilt(12, 14),
    leftElbow: -bend(p[11], p[13], p[15]),
    rightElbow: -bend(p[12], p[14], p[16]),
    leftLeg: tilt(23, 25),
    rightLeg: tilt(24, 26),
    leftKnee: bend(p[23], p[25], p[27]),
    rightKnee: bend(p[24], p[26], p[28]),
  };
}
export function PoseCapture({
  media,
  apply,
}: {
  media: string;
  apply: (scene: Stage) => void;
}) {
  const player = useRef<HTMLVideoElement>(null),
    active = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [scene, setScene] = useState<Stage | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function detect() {
    const video = player.current;
    if (!video || active.current) return;
    const ctl = new AbortController();
    active.current = ctl;
    setBusy(true);
    setError("");
    setScene(null);
    setProgress(0);
    let detector: PoseLandmarker | undefined;
    try {
      if (video.readyState < 2 || !video.videoWidth)
        throw new Error("请等待视频加载完毕");
      if (!Number.isFinite(video.duration) || video.duration > 120)
        throw new Error("请先将素材修剪到两分钟以内");
      video.pause();
      const files = await FilesetResolver.forVisionTasks(
        "/canvas-vision/wasm-0.10.32",
      );
      ctl.signal.throwIfAborted();
      detector = await PoseLandmarker.createFromOptions(files, {
        baseOptions: {
          modelAssetPath: "/canvas-vision/pose-landmarker-lite-v1.task",
          delegate: "CPU",
        },
        runningMode: "VIDEO",
        numPoses: 1,
      });
      ctl.signal.throwIfAborted();
      const result = emptyStage();
      result.duration = Math.max(1, video.duration);
      result.eye = [0, 1.2, 5];
      result.target = [0, 0.92, 0];
      result.frames = [];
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
      let base: Point | undefined;
      const count = Math.min(40, Math.max(2, Math.ceil(video.duration * 6)));
      for (let i = 0; i < count; i++) {
        const time = ((video.duration - 0.015) * i) / (count - 1);
        if (Math.abs(video.currentTime - time) > 0.001) {
          const seek = waitMedia(video, "seeked", ctl.signal);
          video.currentTime = time;
          await seek;
        }
        ctl.signal.throwIfAborted();
        const sample = detector.detectForVideo(
            video,
            1 + Math.round(time * 1000),
          ),
          p = sample.worldLandmarks[0],
          image = sample.landmarks[0];
        try {
          if (p?.length === 33 && image?.length === 33) {
            const hip = {
              x: (image[23].x + image[24].x) / 2,
              y: (image[23].y + image[24].y) / 2,
              z: (image[23].z + image[24].z) / 2,
            };
            base ??= hip;
            actor.position = [(hip.x - base.x) * 3, 0, (hip.z - base.z) * 2];
            actor.joints = poseAngles(p);
            result.frames.push({ ...stageFrame(result, time), camera: false });
          }
        } finally {
          sample.close();
        }
        setProgress(Math.round((100 * (i + 1)) / count));
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve()),
        );
      }
      if (!result.frames.length)
        throw new Error("未检测到人物。请选择能看清人物身体和动作的视频。");
      Object.assign(actor, result.frames[0].actors[0]);
      setScene(result);
    } catch (e) {
      if (!ctl.signal.aborted) setError((e as Error).message);
    } finally {
      detector?.close();
      if (!ctl.signal.aborted) setBusy(false);
      active.current = null;
    }
  }
  return (
    <div className="wb-guided-edit">
      <video
        ref={player}
        src={"/media/" + media}
        controls={!busy}
        playsInline
        preload="auto"
        style={{ maxHeight: "48dvh", width: "100%" }}
      />
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <span role="status">
          {busy
            ? "正在识别人物动作 " + progress + "%"
            : scene
              ? scene.frames!.length + " 个动作关键帧"
              : ""}
        </span>
        <button disabled={busy} onClick={() => void detect()}>
          {scene ? "重新识别" : "捕捉人物动作"}
        </button>
        {scene && (
          <button className="primary" onClick={() => apply(scene)}>
            在 3D 导演台打开
          </button>
        )}
      </div>
    </div>
  );
}
