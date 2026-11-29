import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Box,
  Camera,
  Clapperboard,
  Copy,
  Focus,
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
  RotateCcw,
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
  joints,
  meshSize,
  stageMeshBudget,
  stageItems,
  stageRatios,
  type Workbench,
  type Stage,
  type StageObject,
  type StageTake,
  type Vec3,
} from "@fumiao/web-compat/canvas-workbench";
import { createStageView, type TransformMode } from "./stage-renderer";
import {
  stageFrame,
  sampleStage,
  motionKeys,
  actorAction,
  stageActions,
} from "./stage-animation";
import { PanelWidthHandle } from "./PanelWidthHandle";
import { StageCompass } from "./StageCompass";
import { StageTimeline } from "./StageTimeline";
import { StageThumb, actorPresets } from "./StageThumb";
import { recordCanvas } from "./record-canvas";

import type { WorkAsset } from "./CompositionEditor";
type Shared = {
  takes: StageTake[];
  recall(take: StageTake): Promise<void>;
  assets: WorkAsset[];
  upload(file: File): Promise<WorkAsset>;
  assistant(): void;
  agentHost(element: HTMLDivElement | null): void;
  onOutput(file: File): Promise<void>;
  archive(file: File): Promise<void>;
  onClose(): void;
  flush(): Promise<unknown>;
  saved: string;
};
type Props = Shared & { workbench: Workbench; save(value: Workbench): void };
type Mode = "static" | "dynamic";
export default function DirectorEditor({ workbench, save, ...shared }: Props) {
  const mode = workbench.mode ?? "static";
  const [switching, setSwitching] = useState(false);
  const [confirmed, confirm] = useState(false);
  const scene =
    mode === "static"
      ? workbench.scene!
      : (workbench.rehearsal ?? workbench.scene!);
  function switchMode(sync: boolean) {
    const source = workbench.scene!;
    const ids = new Set(source.objects.map((o) => o.id));
    const previous = workbench.rehearsal;
    const dynamic: Stage = sync
      ? {
          ...source,
          duration: previous?.duration ?? source.duration,
          fps: previous?.fps ?? source.fps,
          objects: source.objects.map((o) => {
            const earlier = previous?.objects.find((p) => p.id === o.id);
            return {
              ...o,
              pose: earlier?.pose ?? "standing",
              joints: earlier?.joints,
            };
          }),
          frames: previous?.frames?.map((f) => ({
            ...f,
            actors: f.actors.filter((a) => ids.has(a.id)),
          })),
        }
      : (previous ?? emptyStage());
    setSwitching(false);
    confirm(false);
    save({ ...workbench, mode: "dynamic", rehearsal: dynamic });
  }
  return (
    <DirectorScene
      key={mode}
      {...shared}
      initial={scene}
      modeTab={mode}
      onChange={(next) =>
        save({
          ...workbench,
          [mode === "dynamic" ? "rehearsal" : "scene"]: next,
        })
      }
      onTab={(next) => {
        if (next === mode) return;
        if (next === "static") save({ ...workbench, mode: next });
        else {
          confirm(false);
          setSwitching(true);
        }
      }}
      cancelSwitch={() => setSwitching(false)}
      switching={
        switching && (
          <div className="wb-veil">
            <section role="alertdialog" aria-label="同步预演场景">
              <h2>将静态预演场景应用于动态预演？</h2>
              <p>同步角色、道具和机位。已有角色的动态姿势和时间轴会保留。</p>
              <label>
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => confirm(e.target.checked)}
                />
                确认覆盖动态预演场景
              </label>
              <div className="wb-actions">
                <button onClick={() => setSwitching(false)}>取消</button>
                <button onClick={() => switchMode(false)}>
                  不同步，直接切换
                </button>
                <button disabled={!confirmed} onClick={() => switchMode(true)}>
                  覆盖并切换
                </button>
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
function DirectorScene({
  initial,
  modeTab,
  onTab,
  cancelSwitch,
  switching,
  assistant,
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
  const [assetsOpen, setAssetsOpen] = useState(true),
    [propsOpen, setPropsOpen] = useState(true),
    [myAssets, setMyAssets] = useState(false),
    [timelineOpen, setTimelineOpen] = useState(false),
    [loop, setLoop] = useState(true),
    [versions, setVersions] = useState(false);
  const [cameraId, setCameraId] = useState<string | null>(null),
    [walkMode, setWalkMode] = useState(true);
  const [tracing, setTracing] = useState(false);
  const [path, setPath] = useState<{ x: number; y: number; at: Vec3 }[]>([]);
  const [motionDuration, setMotionDuration] = useState(3);
  useEffect(() => {
    view.current?.trace(tracing);
  }, [tracing]);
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
      if (
        prev.length >= 16 ||
        (last && Math.hypot(x - last.x, y - last.y) < 0.035)
      )
        return prev;
      return [...prev, { x, y, at }];
    });
  }
  function applyMotion(
    make: (start: number, end: number) => NonNullable<Stage["frames"]>,
  ) {
    const end = Math.min(duration, time + motionDuration);
    if (end <= time) {
      setError("请将播放头移到时间轴结束前");
      return;
    }
    try {
      patch({ frames: make(time, end) });
      setError("");
      setTracing(false);
      setPath([]);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  const modelFile = useRef<HTMLInputElement>(null);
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
    past: [],
    future: [],
  });
  const chosenCamera =
    stage.cameras?.find((c) => c.id === cameraId) ?? stage.cameras?.[0];
  const object = stage.objects.find((o) => o.id === selected);
  const duration =
    stage.duration ?? Math.max(20, stage.frames?.at(-1)?.time ?? 0);
  const fps = stage.fps ?? 30;
  onChangeRef.current = onChange;
  useEffect(() => {
    if (initial !== latest.current) {
      latest.current = initial;
      setStage(initial);
    }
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
    }
  }
  function storeCamera() {
    if ((stage.cameras?.length ?? 0) >= 64) return;
    const c = {
      id: crypto.randomUUID(),
      name: "机位 " + ((stage.cameras?.length ?? 0) + 1),
      eye: stage.eye,
      target: stage.target,
      lens: stage.lens,
    };
    patch({ cameras: [...(stage.cameras ?? []), c] });
    setCameraId(c.id);
  }
  function patch(part: Partial<Stage>) {
    update({ ...latest.current, ...part });
  }
  function edit(id: string, change: Partial<StageObject>) {
    patch({
      objects: latest.current.objects.map((o) =>
        o.id === id ? { ...o, ...change } : o,
      ),
    });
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
    patch({ objects: stage.objects.filter((o) => o.id !== selected) });
    select(null);
  }
  function moveCamera(eye: Vec3, target: Vec3) {
    if (!operation.current) patch({ eye, target });
  }
  useLayoutEffect(() => {
    dialog.current?.showModal();
    if (!host.current) return;
    const v = createStageView(host.current, {
      select,
      move: edit,
      camera: moveCamera,
    });
    view.current = v;
    v.update(latest.current, null, "translate");
    return () => {
      abort.current?.abort();
      view.current = null;
      v.dispose();
    };
  }, []);
  useLayoutEffect(() => {
    if (!operation.current) view.current?.update(stage, selected, mode);
  }, [stage, selected, mode]);
  useLayoutEffect(() => {
    if (preview.current && chosenCamera && !busy)
      view.current?.preview(preview.current, chosenCamera, stage.ratio);
  }, [stage, chosenCamera, busy]);
  useEffect(() => {
    if (!playing) return;
    const start = performance.now() - (time >= duration ? 0 : time * 1000),
      model = latest.current;
    let raf = 0;
    const tick = () => {
      const elapsed = (performance.now() - start) / 1000;
      const t = loop ? elapsed % duration : Math.min(duration, elapsed);
      setTime(t);
      const sampled = sampleStage(model, t);
      view.current?.update(sampled, null, mode);
      if (preview.current && chosenCamera && previewOpen)
        view.current?.preview(preview.current, chosenCamera, sampled.ratio);
      if (t < duration) raf = requestAnimationFrame(tick);
      else setPlaying(false);
    };
    tick();
    return () => {
      cancelAnimationFrame(raf);
      view.current?.update(latest.current, selected, mode);
    };
  }, [playing, loop, duration, chosenCamera, previewOpen]);
  function seek(t: number) {
    setTime(t);
    setPlaying(false);
    const s = sampleStage(latest.current, t);
    update(s);
  }
  function addKey() {
    const frames = (stage.frames ?? []).filter((f) => f.time !== time);
    if (frames.length >= 40) {
      setError("最多设置 40 个关键帧");
      return;
    }
    patch({
      frames: [...frames, stageFrame(stage, time)].sort(
        (a, b) => a.time - b.time,
      ),
    });
  }
  async function output(video: boolean, archiveOnly = false) {
    const renderer = view.current;
    if (!renderer || operation.current) return;
    operation.current = true;
    setBusy(true);
    setPlaying(false);
    setError("");
    const controller = new AbortController();
    abort.current = controller;
    try {
      const shot = stage.cameras?.find((c) => c.id === shootCamera);
      const shotStage = (s: Stage) =>
        shot
          ? { ...s, eye: shot.eye, target: shot.target, lens: shot.lens }
          : s;
      let blob: Blob;
      if (video) {
        const surface = host.current?.querySelector("canvas");
        if (!surface) throw new Error("视频录制需要启用浏览器图形加速");
        const [w, h] = stage.ratio.split(":").map(Number);
        const frame = document.createElement("canvas");
        frame.width = w >= h ? 1280 : Math.round((1280 * w) / h);
        frame.height = Math.round((frame.width * h) / w);
        const ctx = frame.getContext("2d");
        if (!ctx) throw new Error("无法创建录像");
        blob = await recordCanvas(
          frame,
          duration,
          (t) => {
            renderer.update(shotStage(sampleStage(stage, t)), null, mode);
            renderer.recordFrame(frame);
            setTime(t);
          },
          controller.signal,
          undefined,
          fps,
        );
      } else {
        renderer.update(shotStage(stage), null, mode);
        blob = await renderer.capture(stage.ratio);
      }
      controller.signal.throwIfAborted();
      const ext = video ? (blob.type === "video/mp4" ? "mp4" : "webm") : "png";
      await (archiveOnly ? archive : onOutput)(
        new File([blob], (video ? "导演台运镜" : "导演台取景") + "." + ext, {
          type: blob.type,
        }),
      );
      if (archiveOnly) {
        setCaptureMode(null);
        setShowTakes(true);
      }
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      operation.current = false;
      setBusy(false);
      view.current?.update(latest.current, selected, mode);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="wb-dialog wb-director"
      aria-label="3D 导演台"
      onCancel={(e) => {
        e.preventDefault();
        if (busy) return;
        if (help) dismissHelp();
        else if (switching) cancelSwitch();
        else if (versions) setVersions(false);
        else if (showTakes) setShowTakes(false);
        else if (captureMode) setCaptureMode(null);
        else if (tracing) setTracing(false);
        else onClose();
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
        if ((e.target as HTMLElement).closest("input,select,textarea") || busy)
          return;
        const k = e.key.toLowerCase(),
          mod = e.metaKey || e.ctrlKey;
        if (mod && k === "z") travel(e.shiftKey);
        else if (
          walkMode &&
          !mod &&
          k.length === 1 &&
          "wasdeqijkl".includes(k)
        ) {
          const factor = e.shiftKey ? 3 : 1,
            origin = stage.eye,
            aim = stage.target;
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
            patch({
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
            else if (!object) patch({ eye: shift(origin), target: shift(aim) });
          }
        } else if (k === "i") addKey();
        else if (k === "l" && object)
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
          patch({ eye: emptyStage().eye, target: emptyStage().target });
        else if (k === "f" && object)
          patch({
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
      <header>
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
              disabled={busy}
              onClick={() => {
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
            onClick={() => setShowTakes(!showTakes)}
          >
            <ImageIcon />
          </button>
          <button aria-label="返回画布" disabled={busy} onClick={onClose}>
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
                  <button key={a.id} onClick={() => patch({ panorama: a.id })}>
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
              if (f)
                void import("./import-model")
                  .then((m) => m.importStageModel(f))
                  .then((o) => {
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
                  .catch((err) => setError(err.message));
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
          {chosenCamera && (
            <div className="wb-live-camera" style={{ width: previewWidth }}>
              <div className="wb-camera-bar">
                <select
                  aria-label="预览机位"
                  value={chosenCamera.id}
                  onChange={(e) => setCameraId(e.target.value)}
                >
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
                  <div className="wb-actions">
                    <button
                      onClick={() =>
                        patch({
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
                                  eye: stage.eye,
                                  target: stage.target,
                                  lens: stage.lens,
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
                  </div>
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
          <button className="wb-stage-chat" onClick={assistant}>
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
            <button
              aria-label="绘制轨迹"
              title="在地面上绘制所选对象的轨迹"
              disabled={!object || object.locked || busy}
              aria-pressed={tracing}
              onClick={() => {
                setTracing(!tracing);
                setPath([]);
              }}
            >
              <Route />
            </button>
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
            stage={stage}
            reset={() =>
              patch({ eye: emptyStage().eye, target: emptyStage().target })
            }
            view={(eye) => patch({ eye, target: [0, 0.9, 0] })}
          />
          <div className="wb-view-presets">
            <select
              aria-label="预设运镜"
              value=""
              onChange={(e) => {
                const move = e.target.value;
                if (!move) return;
                const origin = stage.eye,
                  target = object?.position ?? stage.target;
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
                applyMotion((a, b) =>
                  motionKeys(stage, null, points, a, b).map((f) =>
                    f.time >= a && f.time <= b ? { ...f, target } : f,
                  ),
                );
              }}
            >
              <option value="">预设运镜</option>
              {["推进", "拉远", "横移", "升高", "环绕"].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
            {tracing && (
              <button
                disabled={path.length < 2 || !object}
                onClick={() =>
                  applyMotion((start, end) =>
                    motionKeys(
                      stage,
                      object!.id,
                      path.map((p) => p.at),
                      start,
                      end,
                    ),
                  )
                }
              >
                应用轨迹
              </button>
            )}
            {Object.entries(views).map(([name, eye]) => (
              <button
                key={name}
                onClick={() => patch({ eye, target: [0, 0.9, 0] })}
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
              焦距 {Math.round(stage.lens)} mm
              <input
                type="range"
                min="12"
                max="150"
                value={stage.lens}
                onChange={(e) => patch({ lens: +e.target.value })}
              />
            </label>
            <label>
              环境预设
              <select
                aria-label="环境预设"
                value=""
                onChange={(e) => {
                  if (e.target.value === "影棚")
                    patch({
                      background: "#171717",
                      floor: "#242424",
                      light: 3.4,
                      fillPower: 2.1,
                      rimPower: 1.1,
                    });
                  if (e.target.value === "日光")
                    patch({
                      background: "#b6d0e2",
                      floor: "#939386",
                      light: 3,
                      fillPower: 2,
                      rimPower: 0.5,
                    });
                  if (e.target.value === "白棚")
                    patch({
                      background: "#e6e7e9",
                      floor: "#dddddf",
                      light: 2.4,
                      fillPower: 2.4,
                      rimPower: 1,
                    });
                }}
              >
                <option value="">选择环境</option>
                {["影棚", "白棚", "日光"].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <label>
              背景颜色
              <input
                type="color"
                value={stage.background}
                onChange={(e) => patch({ background: e.target.value })}
              />
            </label>
            <label>
              全景背景
              <select
                value={stage.panorama ?? ""}
                onChange={(e) =>
                  patch({ panorama: e.target.value || undefined })
                }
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
                if (f)
                  void upload(f)
                    .then((a) => patch({ panorama: a.id }))
                    .catch((err) => setError(err.message));
                e.target.value = "";
              }}
            />
            <label>
              灯光
              <input
                type="range"
                min="0"
                max="5"
                step=".1"
                value={stage.light}
                onChange={(e) => patch({ light: +e.target.value })}
              />
            </label>
            <label>
              显示网格
              <input
                type="checkbox"
                checked={stage.grid}
                onChange={(e) => patch({ grid: e.target.checked })}
              />
            </label>
            <details>
              <summary>地面与灯光</summary>
              <label>
                显示地面
                <input
                  type="checkbox"
                  checked={stage.showFloor !== false}
                  onChange={(e) => patch({ showFloor: e.target.checked })}
                />
              </label>
              <label>
                阴影
                <input
                  type="checkbox"
                  checked={stage.shadows !== false}
                  onChange={(e) => patch({ shadows: e.target.checked })}
                />
              </label>
              {(
                [
                  ["floor", "地面颜色", "#242424"],
                  ["keyColor", "主光颜色", "#ffffff"],
                  ["fillColor", "补光颜色", "#ffffff"],
                  ["rimColor", "轮廓光颜色", "#ffffff"],
                ] as const
              ).map(([k, label, def]) => (
                <label key={k}>
                  {label}
                  <input
                    type="color"
                    value={stage[k] ?? def}
                    onChange={(e) => patch({ [k]: e.target.value })}
                  />
                </label>
              ))}
              {(
                [
                  ["floorOpacity", "地面不透明度", 0, 1, 0.85],
                  ["exposure", "曝光", 0.1, 3, 1.05],
                  ["keyAngle", "水平角度", -180, 180, 35],
                  ["keyHeight", "仰角", 0, 90, 52],
                  ["fillPower", "补光强度", 0, 5, 1.6],
                  ["rimPower", "轮廓光强度", 0, 5, 0.8],
                ] as const
              ).map(([k, label, min, max, def]) => (
                <label key={k}>
                  {label}
                  <input
                    type="range"
                    min={min}
                    max={max}
                    step=".05"
                    value={stage[k] ?? def}
                    onChange={(e) => patch({ [k]: +e.target.value })}
                  />
                </label>
              ))}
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
                      <label>
                        动作时长（秒）
                        <input
                          type="number"
                          min=".5"
                          max="15"
                          step=".5"
                          value={motionDuration}
                          onChange={(e) =>
                            setMotionDuration(
                              Math.min(15, Math.max(0.5, +e.target.value)),
                            )
                          }
                        />
                      </label>
                      <div className="wb-presets">
                        {Object.entries(stageActions).map(([k, v]) => (
                          <button
                            key={k}
                            disabled={object.locked}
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
                        <input
                          type="number"
                          step=".1"
                          disabled={object.locked}
                          aria-label={["位置", "旋转", "缩放"][i] + "XYZ"[j]}
                          value={Number(
                            (key === "rotation"
                              ? (v * 180) / Math.PI
                              : v
                            ).toFixed(2),
                          )}
                          onChange={(e) => {
                            if (!e.target.value) return;
                            const a = [...object[key]] as Vec3;
                            a[j] = Math.min(
                              key === "scale" ? 100 : 1000,
                              Math.max(
                                key === "scale" ? 0.01 : -1000,
                                Number(e.target.value) *
                                  (key === "rotation" ? Math.PI / 180 : 1),
                              ),
                            );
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
                  <button onClick={remove}>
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
          stage={stage}
          time={time}
          apply={update}
          seek={seek}
          notify={setError}
        />
      )}
      {modeTab === "dynamic" && (
        <footer>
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
            onClick={() => setPlaying(!playing)}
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
            <input
              type="number"
              aria-label="总时长"
              min={Math.max(1, stage.frames?.at(-1)?.time ?? 0)}
              max="120"
              value={duration}
              onChange={(e) => {
                const seconds = e.currentTarget.valueAsNumber;
                if (
                  Number.isFinite(seconds) &&
                  seconds >= Math.max(1, stage.frames?.at(-1)?.time ?? 0) &&
                  seconds <= 120
                ) {
                  patch({ duration: seconds });
                  setTime((t) => Math.min(t, seconds));
                }
              }}
            />
          </label>
          {(stage.frames ?? []).map((f) => (
            <button
              key={f.time}
              title={"机位 " + f.time + " 秒"}
              onClick={() => seek(f.time)}
            >
              <Focus />
              {f.time}s
            </button>
          ))}
          {stage.frames?.some((f) => f.time === time) && (
            <button
              aria-label="移除当前关键帧"
              onClick={() =>
                patch({ frames: stage.frames?.filter((f) => f.time !== time) })
              }
            >
              <Trash2 />
            </button>
          )}
        </footer>
      )}
      {captureMode && (
        <div className="wb-capture-bar" role="region" aria-label="拍摄设置">
          <label>
            视角
            <select
              aria-label="拍摄视角"
              value={shootCamera}
              onChange={(e) => setShootCamera(e.target.value)}
            >
              <option value="">导演视角</option>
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
            {busy ? "处理中…" : "保存到镜头素材"}
          </button>
          <button
            disabled={busy}
            onClick={() => void output(captureMode === "video")}
          >
            {captureMode === "video" ? "录制到画布" : "拍照到画布"}
          </button>
          <button
            aria-label="关闭拍摄设置"
            disabled={busy}
            onClick={() => setCaptureMode(null)}
          >
            <X />
          </button>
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
                    <video
                      controls
                      preload="metadata"
                      src={"/media/" + t.media}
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


      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
