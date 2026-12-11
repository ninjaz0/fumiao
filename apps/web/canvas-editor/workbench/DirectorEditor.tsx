import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { useDialogExit } from "../../app/dialog-motion";
import { DirectVideo } from "../../app/media-playback";
import {
  Box,
  Camera,
  Copy,
  Move,
  Pause,
  PersonStanding,
  Image as ImageIcon,
  MessageSquare,
  MousePointer2,
  CircleHelp,
  Boxes,
  PanelLeft,
  PanelRight,
  ListTree,
  SlidersHorizontal,
  Film,
  Repeat2,
  Save,
  History,
  ChevronDown,
  CameraIcon,
  Play,
  Plus,
  RotateCw,
  Scaling,
  Undo2,
  Redo2,
  Eye,
  EyeOff,
  Lock,
  Unlock,
  Trash2,
  Video,
  Route,
  X,
} from "lucide-react";
import {
  emptyStage,
  directorRehearsal,
  joints,
  meshSize,
  stageMeshBudget,
  stageItems,
  stageDuration,
  stageLimits,
  stageRatios,
  type Workbench,
  type Stage,
  type StageObject,
  type StageTake,
  type Vec3,
} from "@fumiao/web-compat/canvas-workbench";
import { directorBasis } from "@fumiao/web-compat/director";
import { createStageView, type TransformMode } from "./stage-renderer";
import {
  sampleStage,
  setTrackKey,
  motionKeys,
  actorAction,
  stageActions,
} from "./stage-animation";
import { applyDirectorPlan, type ApplyDirectorPlan } from "./director-plan";
import { PanelWidthHandle } from "./PanelWidthHandle";
import { StageCompass } from "./StageCompass";
import { StageTimeline } from "./StageTimeline";
import { StageThumb, actorPresets } from "./StageThumb";
import { recordCanvas } from "./record-canvas";

import { StageEnvironment } from "./StageEnvironment";
import type { WorkAsset } from "./CompositionEditor";
type Shared = {
  takes: StageTake[];
  recall(take: StageTake): Promise<void>;
  assets: WorkAsset[];
  upload(file: File): Promise<WorkAsset>;
  assistant(opener?: HTMLButtonElement): void;
  assistantOpen: boolean;
  agentHost(element: HTMLDivElement | null): void;
  /** Both stop before writing once `signal` aborts, and call `commit` right
      before the write that can no longer be taken back. */
  onOutput(file: File, signal: AbortSignal, commit: () => void): Promise<void>;
  archive(file: File, signal: AbortSignal, commit: () => void): Promise<void>;
  onClose(): void;
  flush(): Promise<unknown>;
  saved: string;
};
type Props = Shared & { workbench: Workbench; save(value: Workbench): void; planRef: Ref<ApplyDirectorPlan> };
type Mode = "static" | "dynamic";
type SceneControls = {
  busy(): boolean;
  applyPlan(stage: Stage): void;
};

export default function DirectorEditor({ workbench, save, planRef, ...shared }: Props) {
  const mode = workbench.mode ?? (workbench.scene?.frames?.length ? "dynamic" : "static");
  const [switching, setSwitching] = useState(false);
  const [planSaveError, setPlanSaveError] = useState("");
  const currentWorkbench = useRef(workbench);
  const sceneControls = useRef<SceneControls>(null);
  const planUndo = useRef<Stage | null>(null);
  currentWorkbench.current = workbench;
  const scene =
    mode === "static"
      ? workbench.scene!
      : directorRehearsal(workbench)!;
  useLayoutEffect(() => {
    if (mode === "dynamic") planUndo.current = null;
  }, [mode]);
  useImperativeHandle(planRef, () => async (plan, basis) => {
    const controls = sceneControls.current;
    if (!controls || controls.busy()) throw new Error("请在当前操作完成后应用方案");
    setPlanSaveError("");
    await shared.flush();
    const current = currentWorkbench.current;
    const base = directorRehearsal(current)!;
    const matches = await directorBasis(base) === basis;
    if (!sceneControls.current || controls !== sceneControls.current || controls.busy())
      throw new Error("导演台已切换或正在拍摄，请返回后重试");
    if (!matches || base !== directorRehearsal(currentWorkbench.current))
      throw new Error("预演场景已修改，请让 Agent 根据当前场景重新编排");
    const next = applyDirectorPlan(base, plan);
    if (mode === "dynamic") controls.applyPlan(next);
    else {
      planUndo.current = base;
      save({ ...currentWorkbench.current, mode: "dynamic", rehearsal: next });
    }
    try {
      await shared.flush();
    } catch (error) {
      setPlanSaveError((error as Error).message);
      throw error;
    }
  });
  function switchMode(sync: boolean) {
    const source = workbench.scene!;
    const ids = new Set(source.objects.map((o) => o.id));
    const previous = workbench.rehearsal;
    planUndo.current = null;
    const dynamic: Stage = sync
      ? {
          ...source,
          duration: stageDuration(previous ?? source),
          fps: (previous ?? source).fps,
          objects: source.objects.map((o) => {
            const earlier = previous?.objects.find((p) => p.id === o.id);
            return {
              ...o,
              pose: earlier?.pose ?? o.pose,
              joints: earlier?.joints ?? o.joints,
            };
          }),
          frames: (previous ?? source).frames?.map((f) => ({
            ...f,
            actors: f.actors.filter((a) => ids.has(a.id)),
          })).filter((f) => f.camera !== false || f.actors.length),
        }
      : (previous ?? emptyStage());
    setSwitching(false);
    save({ ...workbench, mode: "dynamic", rehearsal: dynamic });
  }
  return (
    <DirectorScene
      key={mode}
      {...shared}
      initial={scene}
      initialUndo={mode === "dynamic" ? planUndo.current : null}
      controlsRef={sceneControls}
      planSaveError={shared.saved === "保存失败" ? planSaveError : ""}
      modeTab={mode}
      onChange={(next) =>
        save({
          ...workbench,
          mode,
          [mode === "dynamic" ? "rehearsal" : "scene"]: next,
        })
      }
      onTab={(next) => {
        if (next === mode) return;
        if (next === "static") {
          planUndo.current = null;
          save({ ...workbench, mode: next });
        }
        // Nothing to overwrite yet: bring the static layout along without asking.
        else if (!workbench.rehearsal) switchMode(true);
        else setSwitching(true);
      }}
      cancelSwitch={() => setSwitching(false)}
      switching={
        switching && (
          <div className="wb-veil">
            <section role="alertdialog" aria-label="同步预演场景">
              <h2>把静态预演的布置带到动态预演？</h2>
              <p>同步角色、道具和机位的位置。已有角色的动态姿势和时间轴会保留。</p>
              <div className="wb-actions">
                <button onClick={() => setSwitching(false)}>取消</button>
                <button onClick={() => switchMode(false)}>
                  保留动态场景
                </button>
                <button onClick={() => switchMode(true)}>同步并切换</button>
              </div>
            </section>
          </div>
        )
      }
    />
  );
}
type SceneProps = Shared & {
  initial: Stage;
  initialUndo: Stage | null;
  controlsRef: Ref<SceneControls>;
  planSaveError: string;
  modeTab: Mode;
  onChange(scene: Stage): void;
  onTab(m: Mode): void;
  cancelSwitch(): void;
  switching: React.ReactNode;
};
const views = {
  透视: [4, 3, 6],
  正面: [0, 1.6, 6],
  侧面: [6, 1.6, 0],
  俯视: [0, 7, 0.01],
} satisfies Record<string, Vec3>;
function stageSnapshot(scene: Stage) {
  return JSON.stringify(scene, (_key, value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record).sort().map((key) => [key, record[key]]),
    );
  });
}
function StageNumber({
  label, value, min, max, step, disabled, change,
}: {
  label: string; value: number; min: number; max: number;
  step: number | "any"; disabled?: boolean; change(value: number): void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return <input
    type="number" aria-label={label} value={draft ?? value}
    min={min} max={max} step={step} disabled={disabled}
    onChange={(event) => setDraft(event.currentTarget.value)}
    onBlur={(event) => {
      const next = event.currentTarget.valueAsNumber;
      if (draft !== null && next !== value && next >= min && next <= max) change(next);
      setDraft(null);
    }}
    onKeyDown={(event) => {
      if (event.key === "Enter") event.currentTarget.blur();
      if (event.key === "Escape" && draft !== null) {
        event.preventDefault();
        setDraft(null);
      }
    }} />;
}
function DirectorScene({
  initial,
  initialUndo,
  controlsRef,
  planSaveError,
  modeTab,
  onTab,
  cancelSwitch,
  switching,
  assistant,
  assistantOpen,
  agentHost,
  takes,
  recall,
  archive,
  assets,
  upload,
  onChange,
  onOutput,
  onClose,
  flush,
  saved,
}: SceneProps) {
  type CameraPose = Pick<Stage, "eye" | "target" | "lens">;
  const dialog = useRef<HTMLDialogElement>(null),
    host = useRef<HTMLDivElement>(null),
    view = useRef<ReturnType<typeof createStageView> | null>(null);
  const [stage, setStage] = useState(initial),
    latest = useRef(initial),
    onChangeRef = useRef(onChange);
  const [selected, select] = useState<string | null>(null),
    [mode, setMode] = useState<TransformMode>("translate");
  const [time, setTime] = useState(0),
    [playing, setPlaying] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const { dismiss } = useDialogExit(dialog, onClose, {
    locked: busy,
    onDismiss: () => setPlaying(false),
  });
  const [recordingTime, setRecordingTime] = useState(0);
  const [cameraDraft, setCameraDraft] = useState<Partial<CameraPose> | null>(null);
  // Recording and uploading can still be stopped without touching the canvas;
  // saving starts the write and only reports progress.
  const [output_, setOutput] = useState<{
    target: "canvas" | "takes";
    phase: "recording" | "uploading" | "saving";
  } | null>(null);
  const abort = useRef<AbortController | null>(null),
    operation = useRef(false),
    clipboard = useRef<StageObject | null>(null);
  const preview = useRef<HTMLCanvasElement>(null),
    skyFile = useRef<HTMLInputElement>(null);
  const [captureMode, setCaptureMode] = useState<"image" | "video" | null>(
      null,
    ),
    [shootCamera, setShootCamera] = useState("");
  const [help, setHelp] = useState(() => {
      try {
        return localStorage.getItem("fumiao-stage-controls-seen") !== "yes";
      } catch {
        return false;
      }
    }),
    [showTakes, setShowTakes] = useState(false);
  const [category, setCategory] = useState("角色"),
    [filter, setFilter] = useState(""),
    [objectFilter, setObjectFilter] = useState("");
  const [previewOpen, setPreviewOpen] = useState(true),
    [previewWidth, setPreviewWidth] = useState(320);
  const [leftWidth, setLeftWidth] = useState(() =>
    Math.round(Math.max(155, Math.min(320, window.innerWidth * 0.15))),
  );
  const [rightWidth, setRightWidth] = useState(() =>
    Math.round(Math.max(185, Math.min(390, window.innerWidth * 0.177))),
  );
  const [narrow, setNarrow] = useState(() => matchMedia("(max-width: 680px)").matches);
  const [deskAssets, setDeskAssets] = useState(true), [deskProps, setDeskProps] = useState(true);
  const [phonePanel, setPhonePanel] = useState<"assets" | "properties" | null>(null);
  const assetsOpen = narrow ? phonePanel === "assets" : deskAssets;
  const propsOpen = narrow ? phonePanel === "properties" : deskProps;
  const setAssetsOpen = (open: boolean) => narrow ? setPhonePanel(open ? "assets" : null) : setDeskAssets(open);
  const setPropsOpen = (open: boolean) => narrow ? setPhonePanel(open ? "properties" : null) : setDeskProps(open);
  const dynamic = modeTab === "dynamic";
  useEffect(() => {
    const media = matchMedia("(max-width: 680px)");
    const change = () => { setNarrow(media.matches); setPhonePanel(null); };
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  const [myAssets, setMyAssets] = useState(false),
    [timelineOpen, setTimelineOpen] = useState(() => dynamic && Boolean(initial.frames?.length)),
    [loop, setLoop] = useState(true),
    [versions, setVersions] = useState(false);
  const [cameraId, setCameraId] = useState(""),
    [walkMode, setWalkMode] = useState(true);
  const [tracing, setTracing] = useState(false);
  const [path, setPath] = useState<{ x: number; y: number; at: Vec3 }[]>([]);
  const [motionDuration, setMotionDuration] = useState(3);
  useEffect(() => {
    setTracing(false);
    setPath([]);
  }, [selected]);
  function dismissHelp() {
    setHelp(false);
    try {
      localStorage.setItem("fumiao-stage-controls-seen", "yes");
    } catch {}
  }
  function tracePoint(e: React.PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect(),
      x = (e.clientX - r.left) / r.width,
      y = (e.clientY - r.top) / r.height;
    const at = view.current?.groundPoint(x, y, object?.position[1] ?? 0);
    if (!at) return;
    setPath((prev) => {
      const last = prev.at(-1);
      if (last && Math.hypot(x - last.x, y - last.y) < 0.035)
        return prev;
      const points = prev.length < 128 ? prev : prev.filter((_, index) => index % 2 === 0);
      return [...points, { x, y, at }];
    });
  }
  function applyMotion(
    make: (start: number, end: number) => NonNullable<Stage["frames"]>,
  ) {
    const end = Math.min(duration, time + motionDuration);
    if (end <= time) {
      setError("请将播放头移到时间轴结束前");
      return false;
    }
    try {
      setPlaying(false);
      patch({ frames: make(time, end) });
      setTimelineOpen(true);
      setError("");
      setTracing(false);
      setPath([]);
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  }
  const modelFile = useRef<HTMLInputElement>(null);
  const skySeq = useRef(0),
    modelSeq = useRef(0),
    activeModeRef = useRef(modeTab);
  activeModeRef.current = modeTab;
  const detectionFile = useRef<HTMLInputElement>(null);
  const [detecting, setDetecting] = useState(false);
  const detectingRef = useRef(false);
  async function buildFromImage(source: File | string) {
    if (detectingRef.current) return;
    detectingRef.current = true;
    setDetecting(true);
    setError("");
    try {
      const result = await (await import("./detect-stage")).detectStage(source);
      if (!dialog.current?.open) return;
      const available = 64 - latest.current.objects.length;
      if (available < 1) throw new Error("场景已满，请先移除对象");
      const objects = result.objects.slice(0, available);
      const c = {
        id: crypto.randomUUID(),
        name: "参考图机位",
        eye: result.eye,
        target: result.target,
        lens: result.lens,
      };
      const cameras = latest.current.cameras ?? [];
      patch({
        ...result,
        objects: [...latest.current.objects, ...objects],
        cameras: cameras.length < 64 ? [...cameras, c] : cameras,
      });
      if (cameras.length < 64) setCameraId(c.id);
      select(objects[0].id);
    } catch (err) {
      setError((err as Error).message || "识别失败，请重试");
    } finally {
      detectingRef.current = false;
      setDetecting(false);
    }
  }
  const history = useRef<{ past: Stage[]; future: Stage[] }>({
    past: initialUndo ? [initialUndo] : [],
    future: [],
  });
  const duration = stageDuration(stage);
  const timeRef = useRef(time);
  timeRef.current = Math.min(time, duration);
  const hasCameraTrack = dynamic && stage.frames?.some((frame) => frame.camera !== false);
  const displayed = useMemo(() => {
    const sampled = dynamic ? sampleStage(stage, Math.min(time, duration)) : stage;
    return cameraDraft && !playing ? { ...sampled, ...cameraDraft } : sampled;
  }, [stage, time, dynamic, duration, cameraDraft, playing]);
  const chosenCamera = stage.cameras?.find((c) => c.id === cameraId);
  const object = displayed.objects.find((o) => o.id === selected);
  const fps = stage.fps ?? 30;
  onChangeRef.current = onChange;
  useLayoutEffect(() => {
    if (
      initial === latest.current ||
      stageSnapshot(initial) === stageSnapshot(latest.current)
    ) return;
    // Older snapshots can otherwise overwrite a collaborator's changes.
    history.current = { past: [], future: [] };
    latest.current = initial;
    setStage(initial);
    setPlaying(false);
    setCameraDraft(null);
    setTime((current) => Math.min(current, stageDuration(initial)));
  }, [initial]);
  function update(next: Stage, record = true) {
    if (JSON.stringify(latest.current) === JSON.stringify(next)) return;
    if (record) {
      history.current.past.push(latest.current);
      if (history.current.past.length > 60) history.current.past.shift();
      history.current.future = [];
    }
    latest.current = next;
    setStage(next);
    onChangeRef.current(next);
  }
  function travel(redo = false) {
    const h = history.current,
      from = redo ? h.future : h.past,
      dest = redo ? h.past : h.future;
    const next = from.pop();
    if (next) {
      dest.push(latest.current);
      update(next, false);
      setPlaying(false);
      setCameraDraft(null);
      setTime((current) => Math.min(current, stageDuration(next)));
    }
  }
  function storeCamera() {
    if ((stage.cameras?.length ?? 0) >= 64) return;
    const c = {
      id: crypto.randomUUID(),
      name: "机位 " + ((stage.cameras?.length ?? 0) + 1),
      eye: displayed.eye,
      target: displayed.target,
      lens: displayed.lens,
    };
    patch({ cameras: [...(stage.cameras ?? []), c] });
    setCameraId(c.id);
  }
  function patch(part: Partial<Stage>) {
    update({ ...latest.current, ...part });
  }
  function editCamera(part: Partial<CameraPose>) {
    if (hasCameraTrack) {
      setCameraDraft((draft) => ({ ...draft, ...part }));
    } else patch(part);
  }
  function edit(id: string, change: Partial<StageObject>) {
    const model = latest.current;
    const { position, rotation, scale, pose, joints, ...properties } = change;
    const transform = { position, rotation, scale, pose, joints };
    const values = Object.fromEntries(Object.entries(transform).filter(([, value]) => value !== undefined));
    const keyed = dynamic && model.frames?.some((frame) => frame.actors.some((a) => a.id === id));
    const objects = model.objects.map((o) => o.id === id
      ? { ...o, ...properties, ...(!keyed && !o.locked && values) }
      : o);
    try {
      if (keyed && Object.keys(values).length && !model.objects.find((o) => o.id === id)?.locked) {
        const at = timeRef.current;
        const sampled = sampleStage({ ...model, objects }, at);
        const positioned = sampled.objects.map((o) => o.id === id ? { ...o, ...values } : o);
        const frames = setTrackKey({ ...sampled, objects: positioned }, id, at);
        patch({ objects, frames });
      } else patch({ objects });
    } catch (error) {
      setError((error as Error).message);
    }
  }
  function add(
    kind: StageObject["kind"],
    base?: StageObject,
    preset?: { name: string; scale: Vec3; figure?: StageObject["figure"] },
  ) {
    if (stage.objects.length >= 64) {
      setError("最多放置 64 个对象");
      return;
    }
    if (base?.mesh && meshSize([...stage.objects, base]) > stageMeshBudget) {
      setError("场景的模型面数已满，请移除模型或使用低面数模型");
      return;
    }
    const n = stage.objects.length;
    const o: StageObject = base
      ? {
          ...base,
          id: crypto.randomUUID(),
          position: [
            base.position[0] + 0.5,
            base.position[1],
            base.position[2],
          ],
        }
      : {
          id: crypto.randomUUID(),
          kind,
          name:
            stageItems[kind] +
            " " +
            (stage.objects.filter((v) => v.kind === kind).length + 1),
          color:
            kind === "person"
              ? "#d0b5a3"
              : kind === "tree"
                ? "#80987f"
                : "#b5aaa0",
          position: [(n % 5) * 0.9, 0, Math.floor(n / 5) * 0.9],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          pose: "standing",
        };
    if (preset) {
      o.name = preset.name;
      o.scale = preset.scale;
      if(preset.figure) o.figure=preset.figure;
    }
    patch({ objects: [...stage.objects, o] });
    select(o.id);
  }
  function remove() {
    if (object?.locked) return;
    patch({
      objects: stage.objects.filter((o) => o.id !== selected),
      frames: stage.frames?.map((frame) => ({
        ...frame, actors: frame.actors.filter((actor) => actor.id !== selected),
      })).filter((frame) => frame.camera !== false || frame.actors.length),
    });
    setTracing(false);
    setPath([]);
    select(null);
  }
  const viewEvents = useRef({ edit, editCamera });
  viewEvents.current = { edit, editCamera };
  const [backgroundRevision, redrawPreview] = useState(0);
  const [gpu, setGpu] = useState(true);
  useLayoutEffect(() => {
    dialog.current?.showModal();
    if (!host.current) return;
    const v = createStageView(host.current, {
      select,
      move: (id, coords) => viewEvents.current.edit(id, coords),
      camera: (eye, target) => {
        if (!operation.current) viewEvents.current.editCamera({ eye, target });
      },
      textureLoaded: () => redrawPreview((n) => n + 1),
    });
    view.current = v;
    setGpu(v.webgl);
    return () => {
      abort.current?.abort();
      view.current = null;
      v.dispose();
    };
  }, []);
  useLayoutEffect(() => {
    if (!operation.current) view.current?.update(displayed, playing ? null : selected, mode);
  }, [displayed, selected, mode, playing]);
  useLayoutEffect(() => {
    view.current?.trace(tracing || playing || busy);
  }, [tracing, playing, busy]);
  useLayoutEffect(() => {
    if (preview.current && !busy)
      view.current?.preview(preview.current, chosenCamera ?? displayed, stage.ratio);
  }, [displayed, chosenCamera, busy, previewOpen, backgroundRevision]);
  useEffect(() => {
    if (!playing) return;
    const at = timeRef.current;
    const start = performance.now() - (at >= duration ? 0 : at * 1000);
    let raf = 0;
    const tick = () => {
      if (operation.current) return;
      const elapsed = (performance.now() - start) / 1000;
      const t = loop ? elapsed % duration : Math.min(duration, elapsed);
      setTime(t);
      if (t < duration) raf = requestAnimationFrame(tick);
      else setPlaying(false);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [playing, loop, duration]);
  function seek(t: number) {
    setTime(t);
    setPlaying(false);
    setCameraDraft(null);
    setPath([]);
    setTracing(false);
  }
  useImperativeHandle(controlsRef, () => ({
    busy: () => operation.current,
    applyPlan: (next) => {
      update(next);
      seek(0);
      setCameraId("");
      setPreviewOpen(true);
      setTimelineOpen(true);
      setError("");
    },
  }), []);
  function addKey() {
    try {
      patch({ frames: setTrackKey(displayed, null, timeRef.current) });
      setCameraDraft(null);
    } catch (error) {
      setError((error as Error).message);
    }
  }
  async function output(video: boolean, archiveOnly = false) {
    const renderer = view.current;
    if (!renderer || operation.current) return;
    operation.current = true;
    setBusy(true);
    setPlaying(false);
    setError("");
    setRecordingTime(0);
    const controller = new AbortController();
    abort.current = controller;
    const target = archiveOnly ? "takes" : "canvas";
    setOutput({ target, phase: video ? "recording" : "uploading" });
    try {
      const shot = stage.cameras?.find((c) => c.id === shootCamera);
      let blob: Blob;
      if (video) {
        if (!renderer.webgl) throw new Error("视频录制需要启用浏览器图形加速");
        const [w, h] = stage.ratio.split(":").map(Number);
        const frame = document.createElement("canvas");
        frame.width = w >= h ? 1280 : Math.round((1280 * w) / h);
        frame.height = Math.round((frame.width * h) / w);
        const draw = (seconds: number) => {
          const frameStage = sampleStage(stage, seconds);
          renderer.update(frameStage, null, mode, false);
          renderer.recordFrame(frame, shot ?? frameStage);
          setRecordingTime(seconds);
        };
        draw(0);
        blob = await recordCanvas(
          frame,
          duration,
          draw,
          controller.signal,
          undefined,
          fps,
        );
      } else {
        renderer.update(displayed, null, mode);
        blob = await renderer.capture(stage.ratio, shot ?? displayed);
      }
      controller.signal.throwIfAborted();
      setOutput({ target, phase: "uploading" });
      const ext = video ? (blob.type === "video/mp4" ? "mp4" : "webm") : "png";
      await (archiveOnly ? archive : onOutput)(
        new File([blob], (video ? "导演台运镜" : "导演台取景") + "." + ext, {
          type: blob.type,
        }),
        controller.signal,
        () => setOutput({ target, phase: "saving" }),
      );
      if (archiveOnly) {
        setCaptureMode(null);
        setShowTakes(true);
      }
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
      else if (view.current) setError("已停止录制，画布没有变化");
    } finally {
      operation.current = false;
      setBusy(false);
      setOutput(null);
      if (view.current) {
        const current = latest.current;
        const sampled = dynamic ? sampleStage(current, timeRef.current) : current;
        view.current.update({ ...sampled, ...cameraDraft }, selected, mode);
      }
    }
  }
  const outputLabel = (target: "canvas" | "takes") =>
    output_?.target !== target
      ? null
      : output_.phase === "recording"
        ? `正在录制 ${Math.min(100, Math.round((recordingTime / duration) * 100))}%`
        : output_.phase === "uploading"
          ? "正在上传…"
          : "正在保存…";
  return (
    <dialog
      ref={dialog}
      className="wb-dialog wb-director"
      data-motion-exit=""
      aria-label="3D 导演台"
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (busy) return;
        if (help) dismissHelp();
        else if (switching) cancelSwitch();
        else if (assistantOpen) assistant();
        else if (versions) setVersions(false);
        else if (showTakes) setShowTakes(false);
        else if (captureMode) setCaptureMode(null);
        else if (tracing) { setTracing(false); setPath([]); }
        else dismiss();
      }}
      onKeyDown={(e) => {
        if (
          switching ||
          help ||
          captureMode ||
          showTakes ||
          (e.target as HTMLElement).closest(".fm-floating-agent")
        )
          return;
        if ((e.target as HTMLElement).closest("input,select,textarea") || busy || playing)
          return;
        const k = e.key.toLowerCase(),
          mod = e.metaKey || e.ctrlKey;
        if (mod && k === "z") travel(e.shiftKey);
        else if (dynamic && !mod && k === "i" && (e.shiftKey || !walkMode)) addKey();
        else if (
          walkMode &&
          !mod &&
          k.length === 1 &&
          "wasdeqijkl".includes(k)
        ) {
          const factor = e.shiftKey ? 3 : 1,
            origin = displayed.eye,
            aim = displayed.target;
          const dx = aim[0] - origin[0],
            dy = aim[1] - origin[1],
            dz = aim[2] - origin[2];
          const yaw = Math.atan2(dx, dz);
          if ("ijkl".includes(k)) {
            const size = Math.max(0.1, Math.hypot(dx, dy, dz));
            const pitch = Math.max(
              -1.49,
              Math.min(
                1.49,
                Math.asin(Math.max(-1, Math.min(1, dy / size))) +
                  (k === "i" ? 1 : k === "k" ? -1 : 0) * 0.035 * factor,
              ),
            );
            const angle =
              yaw + (k === "j" ? 1 : k === "l" ? -1 : 0) * 0.035 * factor;
            editCamera({
              target: [
                origin[0] + Math.sin(angle) * Math.cos(pitch) * size,
                origin[1] + Math.sin(pitch) * size,
                origin[2] + Math.cos(angle) * Math.cos(pitch) * size,
              ],
            });
          } else {
            const forward = k === "w" ? 1 : k === "s" ? -1 : 0,
              side = k === "a" ? 1 : k === "d" ? -1 : 0;
            const shift = (v: Vec3): Vec3 => [
              v[0] +
                (Math.sin(yaw) * forward + Math.cos(yaw) * side) *
                  0.15 *
                  factor,
              v[1] + (k === "e" ? 1 : k === "q" ? -1 : 0) * 0.15 * factor,
              v[2] +
                (Math.cos(yaw) * forward - Math.sin(yaw) * side) *
                  0.15 *
                  factor,
            ];
            if (object && !object.locked)
              edit(object.id, { position: shift(object.position) });
            else if (!object) editCamera({ eye: shift(origin), target: shift(aim) });
          }
        } else if (k === "l" && object)
          edit(object.id, { locked: !object.locked });
        else if (k === "h" && object)
          edit(object.id, { hidden: !object.hidden });
        else if (mod && k === "d" && object) add(object.kind, object);
        else if (mod && k === "c" && object)
          clipboard.current = structuredClone(object);
        else if (mod && k === "v" && clipboard.current)
          add(clipboard.current.kind, clipboard.current);
        else if (k === "0") setMode("select");
        else if (k === "w" || k === "1") setMode("translate");
        else if (k === "e" || k === "2") setMode("rotate");
        else if (k === "r" || k === "3") setMode("scale");
        else if (k === "q")
          editCamera({ eye: emptyStage().eye, target: emptyStage().target });
        else if (k === "f" && object)
          editCamera({
            target: [
              object.position[0],
              object.position[1] + 0.8,
              object.position[2],
            ],
            eye: [
              object.position[0] + 2,
              object.position[1] + 2,
              object.position[2] + 3,
            ],
          });
        else if ((k === "x" || k === "g") && object && !object.locked)
          edit(object.id, {
            position: [object.position[0], 0, object.position[2]],
          });
        else if ((k === "delete" || k === "backspace") && object) remove();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <header inert={Boolean(help || switching)}>
        <strong className="wb-director-title">
          3D导演台{" "}
          <button aria-label="导演视角操作" onClick={() => setHelp(true)}>
            <CircleHelp />
          </button>
          <button
            aria-label="修订记录"
            aria-expanded={versions}
            onClick={() => setVersions(!versions)}
          >
            <History />
          </button>
          <button
            aria-label="保存场景"
            disabled={busy}
            onClick={() => void flush().catch((e) => setError(e.message))}
          >
            <Save />
            <span>{saved}</span>
          </button>
        </strong>
        <div role="tablist" aria-label="3D导演台" className="wb-mode-tabs">
          {(["static", "dynamic"] as const).map((m) => (
            <button
              role="tab"
              key={m}
              aria-selected={modeTab === m}
              disabled={busy}
              onClick={() => onTab(m)}
            >
              {m === "static" ? "静态预演" : "动态预演"}
            </button>
          ))}
        </div>
        <div className="wb-actions">
          {modeTab === "dynamic" && (
            <button
              className="wb-movie-export"
              aria-label="导出视频"
              disabled={busy || !gpu}
              title={gpu ? undefined : "视频录制需要启用浏览器图形加速"}
              onClick={() => {
                setShootCamera(chosenCamera?.id ?? "");
                setCaptureMode("video");
                setShowTakes(false);
              }}
            >
              <Video />
              <span>导出视频</span>
            </button>
          )}
          <button
            title="拍摄"
            aria-label="拍摄"
            disabled={busy}
            onClick={() => {
              setShootCamera(chosenCamera?.id ?? "");
              setCaptureMode("image");
              setShowTakes(false);
            }}
          >
            <Camera />
          </button>
          <button
            title="镜头素材"
            aria-label="镜头素材"
            aria-pressed={showTakes}
            disabled={busy}
            onClick={() => setShowTakes(!showTakes)}
          >
            <ImageIcon />
          </button>
          <button aria-label="返回画布" disabled={busy} onClick={dismiss}>
            <X />
          </button>
        </div>
      </header>
      {versions && (
        <div className="wb-revisions" aria-label="修订记录">
          <strong>本次编辑记录</strong>
          {!history.current.past.length && <p>本次打开后还没有修改</p>}
          {history.current.past
            .map((s, i) => (
              <button
                key={i}
                onClick={() => {
                  update(s);
                  setVersions(false);
                }}
              >
                修订 {i + 1} · {s.objects.length} 个对象 ·{" "}
                {s.cameras?.length ?? 0} 个机位
              </button>
            ))
            .reverse()}
        </div>
      )}
      <div
        className="wb-stage-layout"
        style={
          {
            "--wb-left": leftWidth + "px",
            "--wb-right": rightWidth + "px",
          } as React.CSSProperties
        }
        data-assets={assetsOpen}
        data-properties={propsOpen}
        inert={Boolean(busy || help || switching)}
      >
        <aside hidden={!assetsOpen}>
          <h3>
            <Boxes />
            资产
            <button
              aria-label="收起资产面板"
              onClick={() => setAssetsOpen(false)}
            >
              <PanelLeft />
            </button>
          </h3>
          <div role="tablist" className="wb-asset-tabs" aria-label="资产分类">
            {(
              [
                [PersonStanding, "角色"],
                [Box, "物体"],
                [ImageIcon, "背景"],
                [CameraIcon, "机位"],
              ] as const
            ).map(([Icon, label]) => (
              <button
                key={label}
                role="tab"
                aria-label={label}
                title={label}
                aria-selected={category === label}
                onClick={() => {
                  setCategory(label);
                  setFilter("");
                }}
              >
                <Icon />
              </button>
            ))}
          </div>
          <input
            aria-label="搜索素材"
            placeholder="搜索素材"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {(category === "角色" || category === "物体") && (
            <>
              <div
                className="wb-source-tabs"
                role="tablist"
                aria-label="资产来源"
              >
                {["全部", "我的"].map((name, i) => (
                  <button
                    key={name}
                    role="tab"
                    aria-selected={myAssets === Boolean(i)}
                    onClick={() => setMyAssets(Boolean(i))}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <small className="wb-catalog-label">我的</small>
              {stage.objects
                .filter((o) => o.kind === "model" && o.name.includes(filter))
                .map((o) => (
                  <button
                    key={o.id}
                    className="wb-list-row"
                    aria-label={"添加 " + o.name}
                    onClick={() => add(o.kind, o)}
                  >
                    <Box />
                    {o.name}
                  </button>
                ))}
            </>
          )}
          {(category === "角色" || category === "物体") && (
            <button
              className="wb-add-model"
              onClick={() => modelFile.current?.click()}
            >
              <Plus />
              {category === "角色" ? "添加角色" : "导入模型"}
            </button>
          )}
          {!myAssets && (category === "角色" || category === "物体") && (
            <small className="wb-catalog-label">预设</small>
          )}
          {!myAssets && category === "角色" && (
            <div className="wb-object-library">
              {actorPresets
                .filter((p) => p.name.includes(filter))
                .map((p) => (
                  <button
                    key={p.name}
                    aria-label={p.name}
                    title={p.name}
                    onClick={() => add("person", undefined, p)}
                  >
                    <StageThumb kind="person" scale={p.scale} />
                    <span>{p.name}</span>
                    <small>预设</small>
                  </button>
                ))}
            </div>
          )}
          {!myAssets && category === "物体" && (
            <div className="wb-object-library">
              {Object.entries(stageItems)
                .filter(
                  ([key, n]) =>
                    key !== "model" && key !== "person" && n.includes(filter),
                )
                .map(([key, name]) => (
                  <button
                    key={key}
                    aria-label={name}
                    onClick={() => add(key as StageObject["kind"])}
                  >
                    <StageThumb kind={key as StageObject["kind"]} />
                    <span>{name}</span>
                    <small>预设</small>
                  </button>
                ))}
            </div>
          )}
          {category === "背景" && (
            <div className="wb-object-library">
              {assets
                .filter((a) => a.kind === "image" && a.title.includes(filter))
                .map((a) => (
                  <button
                    key={a.id}
                    onClick={() => {
                      skySeq.current++;
                      patch({ panorama: a.id });
                    }}
                  >
                    <img src={"/media/" + a.id + "?variant=thumb"} alt="" />
                    <span>{a.title}</span>
                  </button>
                ))}
              <button onClick={() => skyFile.current?.click()}>
                <Plus />
                导入全景图
              </button>
            </div>
          )}
          <input
            ref={modelFile}
            type="file"
            accept=".obj,.glb,.fbx"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              const seq = ++modelSeq.current;
              const startedMode = activeModeRef.current;
              setError("");
              void import("./import-model")
                .then((m) => m.importStageModel(f))
                .then((o) => {
                  if (
                    !dialog.current?.open ||
                    modelSeq.current !== seq ||
                    activeModeRef.current !== startedMode
                  )
                    return;
                  if (latest.current.objects.length >= 64)
                    throw new Error("最多放置 64 个对象");
                  if (
                    meshSize([...latest.current.objects, o]) > stageMeshBudget
                  )
                    throw new Error(
                      "场景的模型面数已满，请移除模型或使用低面数模型",
                    );
                  patch({ objects: [...latest.current.objects, o] });
                  select(o.id);
                })
                .catch((err) => {
                  if (dialog.current?.open && modelSeq.current === seq)
                    setError((err as Error).message);
                });
            }}
          />
          <details className="wb-stage-detection">
            <summary>AI 搭景</summary>
            <button
              disabled={detecting || busy}
              onClick={() => detectionFile.current?.click()}
            >
              {detecting ? "正在识别…" : "上传参考图"}
            </button>
            <input
              ref={detectionFile}
              type="file"
              hidden
              aria-label="AI 搭景参考图"
              accept="image/*"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void buildFromImage(f);
              }}
            />
            <select
              aria-label="从画布识图搭景"
              disabled={detecting || busy}
              value=""
              onChange={(e) => {
                if (e.target.value) void buildFromImage(e.target.value);
              }}
            >
              <option value="">从画布选择图片</option>
              {assets
                .filter((a) => a.kind === "image")
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
            </select>
          </details>
          {category === "机位" && (
            <>
              <h3>摄像机</h3>
              <button onClick={storeCamera}>
                <Plus />
                创建机位
              </button>
              {stage.cameras?.map((c) => (
                <button
                  key={c.id}
                  className="wb-list-row"
                  aria-pressed={chosenCamera?.id === c.id}
                  onClick={() => setCameraId(c.id)}
                >
                  <Camera />
                  {c.name}
                </button>
              ))}
            </>
          )}
        </aside>
        <main>
          <div className="wb-stage-agent-anchor" ref={agentHost}/>
          {assetsOpen && (
            <PanelWidthHandle
              className="wb-stage-split wb-split-left"
              label="资产面板宽度"
              value={leftWidth}
              change={setLeftWidth}
              min={146}
              max={Math.min(470, window.innerWidth * 0.37)}
            />
          )}
          {propsOpen && (
            <PanelWidthHandle
              className="wb-stage-split wb-split-right"
              label="属性面板宽度"
              value={rightWidth}
              change={setRightWidth}
              min={158}
              max={Math.min(500, window.innerWidth * 0.37)}
              reverse
            />
          )}

          {!assetsOpen && (
            <button
              className="wb-reopen-assets"
              aria-label="展开资产面板"
              onClick={() => setAssetsOpen(true)}
            >
              <PanelLeft />
            </button>
          )}
          {!propsOpen && (
            <button
              className="wb-reopen-properties"
              aria-label="展开对象与属性面板"
              onClick={() => setPropsOpen(true)}
            >
              <PanelRight />
            </button>
          )}
          {gpu && (
            <div className="wb-live-camera" style={{ width: previewWidth }}>
              <div className="wb-camera-bar">
                <select
                  aria-label="预览机位"
                  value={chosenCamera?.id ?? ""}
                  onChange={(e) => setCameraId(e.target.value)}
                >
                  <option value="">{dynamic ? "当前预演机位" : "导演视角"}</option>
                  {stage.cameras?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button
                  aria-label="收起或展开机位预览"
                  onClick={() => setPreviewOpen(!previewOpen)}
                >
                  {previewOpen ? "⌃" : "⌄"}
                </button>
              </div>
              {previewOpen && (
                <>
                  <canvas
                    className="wb-camera-preview"
                    ref={preview}
                    aria-label="独立机位预览"
                  />
                  {chosenCamera && <div className="wb-actions">
                    <button
                      onClick={() =>
                        editCamera({
                          eye: chosenCamera.eye,
                          target: chosenCamera.target,
                          lens: chosenCamera.lens,
                        })
                      }
                    >
                      切换至机位
                    </button>
                    <button
                      aria-label="更新机位"
                      onClick={() =>
                        patch({
                          cameras: stage.cameras?.map((c) =>
                            c.id === chosenCamera.id
                              ? {
                                  ...c,
                                  eye: displayed.eye,
                                  target: displayed.target,
                                  lens: displayed.lens,
                                }
                              : c,
                          ),
                        })
                      }
                    >
                      <Camera />
                    </button>
                    <button
                      aria-label="删除机位"
                      onClick={() =>
                        patch({
                          cameras: stage.cameras?.filter(
                            (c) => c.id !== chosenCamera.id,
                          ),
                        })
                      }
                    >
                      <Trash2 />
                    </button>
                  </div>}
                  <input
                    type="range"
                    aria-label="拖动调整预览大小"
                    min="128"
                    max="380"
                    value={previewWidth}
                    onChange={(e) => setPreviewWidth(+e.target.value)}
                  />
                </>
              )}
            </div>
          )}
          <button className="wb-stage-chat" aria-expanded={assistantOpen} onClick={e => assistant(e.currentTarget)}>
            <MessageSquare />
            描述场景、角色走位和运镜
          </button>
          <div className="wb-stage-tools">
            {(
              [
                [MousePointer2, "select", "选择 0"],
                [Move, "translate", "移动 1"],
                [RotateCw, "rotate", "旋转 2"],
                [Scaling, "scale", "缩放 3"],
              ] as const
            ).map(([Icon, m, title]) => (
              <button
                key={m}
                aria-label={title}
                title={title}
                aria-pressed={m === mode}
                disabled={busy}
                onClick={() => setMode(m)}
              >
                <Icon />
              </button>
            ))}
            <button
              aria-label="撤销场景操作"
              disabled={!history.current.past.length}
              onClick={() => travel()}
            >
              <Undo2 />
            </button>
            <button
              aria-label="重做场景操作"
              disabled={!history.current.future.length}
              onClick={() => travel(true)}
            >
              <Redo2 />
            </button>
            <button
              aria-pressed={walkMode}
              onClick={() => setWalkMode(!walkMode)}
              title="WASD 走位，Q/E 升降"
            >
              WASD
            </button>
            {dynamic && <button
              aria-label="绘制轨迹"
              title="在地面上绘制所选对象的轨迹"
              disabled={!object || object.locked || busy || playing}
              aria-pressed={tracing}
              onClick={() => {
                setTracing(!tracing);
                setPath([]);
              }}
            >
              <Route />
            </button>}
          </div>
          <div className="wb-frame-space">
            <div
              ref={host}
              tabIndex={0}
              className="wb-stage-view"
              style={
                {
                  aspectRatio: stage.ratio.replace(":", "/"),
                  "--wb-ratio":
                    Number(stage.ratio.split(":")[0]) /
                    Number(stage.ratio.split(":")[1]),
                } as React.CSSProperties
              }
              aria-label="3D 场景视口"
            >
              {tracing && (
                <svg
                  className="wb-path-overlay"
                  aria-label="运动轨迹绘图区"
                  viewBox="0 0 1000 1000"
                  preserveAspectRatio="none"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    tracePoint(e);
                  }}
                  onPointerMove={(e) => {
                    if (
                      e.buttons === 1 &&
                      e.currentTarget.hasPointerCapture(e.pointerId)
                    )
                      tracePoint(e);
                  }}
                  onPointerUp={(e) => e.stopPropagation()}
                >
                  <polyline
                    fill="none"
                    stroke="white"
                    strokeWidth="4"
                    vectorEffect="non-scaling-stroke"
                    points={path
                      .map((p) => p.x * 1000 + "," + p.y * 1000)
                      .join(" ")}
                  />
                  <polyline
                    fill="none"
                    stroke="#2685b2"
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                    points={path
                      .map((p) => p.x * 1000 + "," + p.y * 1000)
                      .join(" ")}
                  />
                  {path.map((p, i) => (
                    <circle
                      key={i}
                      cx={p.x * 1000}
                      cy={p.y * 1000}
                      r="4"
                      fill="#19769a"
                    />
                  ))}
                </svg>
              )}
            </div>
          </div>
          <StageCompass
            stage={displayed}
            reset={() =>
              editCamera({ eye: emptyStage().eye, target: emptyStage().target })
            }
            view={(eye) => editCamera({ eye, target: [0, 0.9, 0] })}
          />
          <div className="wb-view-presets">
            {dynamic && <select
              aria-label="预设运镜"
              disabled={playing}
              value=""
              onChange={(e) => {
                const move = e.target.value;
                if (!move) return;
                const origin = displayed.eye;
                const [x, y, z] = object?.position ?? displayed.target;
                const target: Vec3 = object ? [x, y + object.scale[1] * 0.9, z] : [x, y, z];
                const points = Array.from({ length: 7 }, (_, i): Vec3 => {
                  const t = i / 6,
                    dx = origin[0] - target[0],
                    dz = origin[2] - target[2],
                    a = (t * Math.PI) / 2;
                  if (move === "环绕")
                    return [
                      target[0] + dx * Math.cos(a) + dz * Math.sin(a),
                      origin[1],
                      target[2] + dz * Math.cos(a) - dx * Math.sin(a),
                    ];
                  if (move === "横移")
                    return [origin[0] + t * 2, origin[1], origin[2]];
                  if (move === "升高")
                    return [origin[0], origin[1] + t * 2, origin[2]];
                  const s = move === "推进" ? 1 - 0.45 * t : 1 + 0.45 * t;
                  return [
                    target[0] + dx * s,
                    target[1] + (origin[1] - target[1]) * s,
                    target[2] + dz * s,
                  ];
                });
                if (applyMotion((a, b) =>
                  motionKeys(displayed, null, points, a, b, target),
                )) {
                  setCameraDraft(null);
                  setCameraId("");
                }
              }}
            >
              <option value="">预设运镜</option>
              {["推进", "拉远", "横移", "升高", "环绕"].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>}
            {tracing && (
              <button
                disabled={path.length < 2 || !object || object.locked || playing}
                onClick={() => {
                  if (!object || object.locked) return;
                  const count = Math.min(16, path.length);
                  const points = Array.from({ length: count }, (_, index) =>
                    path[Math.round(index * (path.length - 1) / (count - 1))].at);
                  applyMotion((start, end) => motionKeys(stage, object.id, points, start, end));
                }}
              >
                应用轨迹
              </button>
            )}
            {Object.entries(views).map(([name, eye]) => (
              <button
                key={name}
                onClick={() => editCamera({ eye, target: [0, 0.9, 0] })}
              >
                {name}
              </button>
            ))}
          </div>
        </main>
        <aside hidden={!propsOpen} className="wb-scene-inspector">
          <div className="wb-outliner">
            <h3>
              <ListTree />
              对象
              <button
                aria-label="收起对象与属性面板"
                onClick={() => setPropsOpen(false)}
              >
                <PanelRight />
              </button>
            </h3>
            <input
              type="search"
              aria-label="搜索对象"
              placeholder="搜索对象"
              value={objectFilter}
              onChange={(e) => setObjectFilter(e.target.value)}
            />
            {Boolean(stage.cameras?.length) && (
              <details open>
                <summary>
                  <Camera />
                  机位 <small>{stage.cameras?.length}</small>
                </summary>
                {stage.cameras
                  ?.filter((c) => c.name.includes(objectFilter))
                  .map((c) => (
                    <button
                      key={c.id}
                      className="wb-list-row"
                      onClick={() => {
                        setCameraId(c.id);
                        select(null);
                      }}
                    >
                      <Camera />
                      {c.name}
                    </button>
                  ))}
              </details>
            )}
            {(["角色", "物体"] as const).map((group) => {
              const members = stage.objects.filter(
                (o) =>
                  (o.kind === "person" || Boolean(o.rig)) ===
                    (group === "角色") && o.name.includes(objectFilter),
              );
              const GroupIcon = group === "角色" ? PersonStanding : Box;
              return (
                members.length > 0 && (
                  <details open key={group}>
                    <summary>
                      <GroupIcon />
                      {group}
                      <small>{members.length}</small>
                    </summary>
                    {members.map((o) => (
                      <div className="wb-tree-row" key={o.id}>
                        <button
                          className="wb-list-row"
                          aria-pressed={selected === o.id}
                          onClick={() => select(o.id)}
                        >
                          <GroupIcon />
                          {o.name}
                        </button>
                        <button
                          aria-label={(o.hidden ? "显示 " : "隐藏 ") + o.name}
                          onClick={() => edit(o.id, { hidden: !o.hidden })}
                        >
                          {o.hidden ? <EyeOff /> : <Eye />}
                        </button>
                      </div>
                    ))}
                  </details>
                )
              );
            })}
          </div>
          <div className="wb-property-controls">
            <h3 className="wb-prop-title">
              <SlidersHorizontal />
              属性
            </h3>
            <StageEnvironment stage={stage} patch={patch}/>
            <details className="wb-stage-camera-options">
              <summary>相机与全景</summary>
            <label>
              画幅
              <select
                value={stage.ratio}
                onChange={(e) =>
                  patch({ ratio: e.target.value as Stage["ratio"] })
                }
              >
                {stageRatios.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              焦距 {Math.round(displayed.lens)} mm
              <input
                type="range"
                min="12"
                max="150"
                value={displayed.lens}
                onChange={(e) => editCamera({ lens: +e.target.value })}
              />
            </label>
            <label>
              全景背景
              <select
                value={stage.panorama ?? ""}
                onChange={(e) => {
                  skySeq.current++;
                  patch({ panorama: e.target.value || undefined });
                }}
              >
                <option value="">纯色背景</option>
                {assets
                  .filter((a) => a.kind === "image")
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title}
                    </option>
                  ))}
              </select>
            </label>
            <button onClick={() => skyFile.current?.click()}>导入全景图</button>
            <input
              hidden
              ref={skyFile}
              type="file"
              accept="image/*"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                const seq = ++skySeq.current;
                const startedMode = activeModeRef.current;
                setError("");
                void upload(f)
                  .then((a) => {
                    if (
                      dialog.current?.open &&
                      skySeq.current === seq &&
                      activeModeRef.current === startedMode
                    )
                      patch({ panorama: a.id });
                  })
                  .catch((err) => {
                    if (dialog.current?.open && skySeq.current === seq)
                      setError((err as Error).message);
                  });
              }}
            />
            </details>
            {object && (
              <>
                <h3>对象属性</h3>
                <label>
                  名称
                  <input
                    maxLength={80}
                    value={object.name}
                    onChange={(e) => edit(object.id, { name: e.target.value })}
                  />
                </label>
                <label>
                  颜色
                  <input
                    type="color"
                    value={object.color}
                    onChange={(e) => edit(object.id, { color: e.target.value })}
                  />
                </label>
                {(object.kind === "person" || object.rig) && (
                  <label>
                    姿势
                    <select
                      value={object.pose}
                      disabled={object.locked || playing}
                      onChange={(e) =>
                        edit(object.id, {
                          pose: e.target.value as StageObject["pose"],
                        })
                      }
                    >
                      <option value="standing">站立</option>
                      <option value="walking">行走</option>
                      <option value="seated">坐姿</option>
                    </select>
                  </label>
                )}
                {modeTab === "dynamic" &&
                  (object.kind === "person" || object.rig) && (
                    <details>
                      <summary>动作库</summary>
                      <div className="wb-presets">
                        {Object.entries(stageActions).map(([k, v]) => (
                          <button
                            key={k}
                            disabled={object.locked || playing}
                            onClick={() =>
                              applyMotion((a, b) =>
                                actorAction(
                                  stage,
                                  object,
                                  k as keyof typeof stageActions,
                                  a,
                                  b,
                                ),
                              )
                            }
                          >
                            {v}
                          </button>
                        ))}
                      </div>
                    </details>
                  )}
                {(object.kind === "person" || object.rig) && (
                  <details>
                    <summary>关节姿势</summary>
                    {Object.entries(joints).map(([k, label]) => (
                      <label key={k}>
                        {label}
                        <input
                          type="range"
                          min="-160"
                          max="160"
                          step="1"
                          value={object.joints?.[k as keyof typeof joints] ?? 0}
                          disabled={object.locked || playing}
                          onChange={(e) =>
                            edit(object.id, {
                              joints: {
                                ...object.joints,
                                [k]: +e.target.value,
                              },
                            })
                          }
                        />
                      </label>
                    ))}
                  </details>
                )}
                <div className="wb-actions">
                  <button
                    aria-label={object.hidden ? "显示对象" : "隐藏对象"}
                    onClick={() => edit(object.id, { hidden: !object.hidden })}
                  >
                    {object.hidden ? <EyeOff /> : <Eye />}
                  </button>
                  <button
                    aria-label={object.locked ? "解锁对象" : "锁定对象"}
                    onClick={() => edit(object.id, { locked: !object.locked })}
                  >
                    {object.locked ? <Lock /> : <Unlock />}
                  </button>
                </div>
                {(["position", "rotation", "scale"] as const).map((key, i) => (
                  <fieldset key={key}>
                    <legend>{["位置", "旋转", "缩放"][i]}</legend>
                    {object[key].map((v, j) => (
                      <label key={j}>
                        {"XYZ"[j]}
                        <StageNumber
                          step={0.1}
                          min={key === "scale" ? 0.01 : key === "position" ? -1000 : Math.ceil(-180000 / Math.PI)}
                          max={key === "scale" ? 100 : key === "position" ? 1000 : Math.floor(180000 / Math.PI)}
                          disabled={object.locked || playing}
                          label={["位置", "旋转", "缩放"][i] + "XYZ"[j]}
                          value={Number(
                            (key === "rotation"
                              ? (v * 180) / Math.PI
                              : v
                            ).toFixed(2),
                          )}
                          change={(value) => {
                            const a = [...object[key]] as Vec3;
                            a[j] = key === "rotation" ? value * Math.PI / 180 : value;
                            edit(object.id, { [key]: a });
                          }}
                        />
                      </label>
                    ))}
                  </fieldset>
                ))}
                <div className="wb-actions">
                  <button onClick={() => add(object.kind, object)}>
                    <Copy />
                    复制
                  </button>
                  <button onClick={remove} disabled={object.locked || playing}>
                    <Trash2 />
                    删除
                  </button>
                </div>
              </>
            )}
          </div>
        </aside>
      </div>
      {modeTab === "dynamic" && timelineOpen && (
        <StageTimeline
          stage={displayed}
          time={time}
          apply={(frames) => patch({ frames })}
          seek={seek}
          notify={setError}
          disabled={Boolean(busy || help || switching)}
        />
      )}
      {modeTab === "dynamic" && (
        <footer inert={Boolean(busy || help || switching)}>
          <button
            aria-label="时间轴"
            aria-expanded={timelineOpen}
            onClick={() => setTimelineOpen(!timelineOpen)}
          >
            <Film />
            时间轴
            <ChevronDown />
          </button>
          <button
            aria-label={playing ? "暂停预演" : "播放预演"}
            disabled={busy}
            onClick={() => {
              if (!playing) {
                setCameraDraft(null);
                setTracing(false);
                setPath([]);
              }
              setPlaying(!playing);
            }}
          >
            {playing ? <Pause /> : <Play />}
          </button>
          <button
            title="循环播放时间轴"
            aria-label="循环播放时间轴"
            aria-pressed={loop}
            onClick={() => setLoop(!loop)}
          >
            <Repeat2 />
          </button>
          <output>
            {Math.floor(time / 60)}:{(time % 60).toFixed(2).padStart(5, "0")} ·{" "}
            {Math.floor(time * fps)}f / {duration}s
          </output>
          <input
            aria-label="预演时间"
            type="range"
            min="0"
            max={duration}
            step=".1"
            value={time}
            disabled={busy}
            onChange={(e) => seek(+e.target.value)}
          />
          <button disabled={busy} onClick={addKey}>
            <Plus />
            记录机位
          </button>
          <label>
            帧率
            <select
              aria-label="帧率"
              value={fps}
              onChange={(e) =>
                patch({ fps: Number(e.target.value) as Stage["fps"] })
              }
            >
              {[24, 25, 30, 60].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label>
            总时长
            <StageNumber
              label="总时长"
              min={Math.max(1, stage.frames?.at(-1)?.time ?? 0)}
              max={stageLimits.duration}
              step="any"
              value={duration}
              change={(seconds) => {
                if (seconds === duration) return;
                patch({ duration: seconds });
                setTime((t) => Math.min(t, seconds));
              }}
            />
          </label>
          <label>
            动作时长
            <StageNumber
              label="动作时长（秒）"
              min={0.5}
              max={15}
              step={0.5}
              value={motionDuration}
              change={setMotionDuration}
            />
          </label>
        </footer>
      )}
      {captureMode && (
        <div className="wb-capture-bar" role="region" aria-label="拍摄设置">
          <label>
            视角
            <select
              aria-label="拍摄视角"
              disabled={busy}
              value={shootCamera}
              onChange={(e) => setShootCamera(e.target.value)}
            >
              <option value="">{captureMode === "video" ? "当前预演机位" : "导演视角"}</option>
              {stage.cameras?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            画幅
            <select
              aria-label="拍摄画幅"
              disabled={busy}
              value={stage.ratio}
              onChange={(e) =>
                patch({ ratio: e.target.value as Stage["ratio"] })
              }
            >
              {stageRatios.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
            <button
            title="保存到镜头素材"
            disabled={busy}
            onClick={() => void output(captureMode === "video", true)}
          >
            {outputLabel("takes") ?? "保存到镜头素材"}
          </button>
          <button
            disabled={busy}
            onClick={() => void output(captureMode === "video")}
          >
            {outputLabel("canvas") ??
              (captureMode === "video" ? "录制到画布" : "拍照到画布")}
          </button>
          {output_?.phase === "saving" ? (
            // The write has started; say so instead of offering a Stop that cannot hold.
            <span className="wb-capture-status" role="status">
              正在保存，无法停止
            </span>
          ) : busy && captureMode === "video" ? (
            // A long take can be stopped instead of waited out, until its save begins.
            <button
              className="wb-capture-stop"
              onClick={() => abort.current?.abort()}
            >
              停止录制
            </button>
          ) : (
            <button
              aria-label="关闭拍摄设置"
              disabled={busy}
              onClick={() => setCaptureMode(null)}
            >
              <X />
            </button>
          )}
        </div>
      )}
      {switching}
      {help && (
        <div className="wb-veil">
          <section role="dialog" aria-label="导演视角操作">
            <h2>导演视角操作</h2>
            <p>
              拖动旋转视角，滚轮缩放。WASD 移动，Q / E 升降，Shift 加速。I / J /
              K / L 旋转视角。
            </p>
            <p>0 选择，1 移动，2 旋转，3 缩放。选中物体后按 G 落到地面。</p>
            <p>动态预演可绘制走位、添加预设运镜。按 Shift + I 记录当前机位。</p>
            <button onClick={dismissHelp}>知道了</button>
          </section>
        </div>
      )}
      {showTakes && (
        <div className="wb-takes-popup">
          <strong>镜头素材</strong>
          {takes.length === 0 ? (
            <p>还没有拍摄素材</p>
          ) : (
            <>
              {[...takes].reverse().map((t, i) => (
                <div key={t.media} className="wb-take">
                  {t.kind === "image" ? (
                    <img
                      src={"/media/" + t.media + "?variant=thumb"}
                      alt={t.name}
                    />
                  ) : (
                    <DirectVideo
                      controls
                      playsInline
                      preload="metadata"
                      source={"/media/" + t.media}
                    />
                  )}
                  <button
                    aria-label={
                      "发送" + t.name + "到画布 " + (takes.length - i)
                    }
                    onClick={() =>
                      void recall(t).catch((e) => setError(e.message))
                    }
                  >
                    发送到画布
                  </button>
                </div>
              ))}
            </>
          )}
          <button onClick={() => setShowTakes(false)}>关闭</button>
        </div>
      )}


      {(error || planSaveError) && <p role="alert">{error || planSaveError}</p>}
    </dialog>
  );
}
