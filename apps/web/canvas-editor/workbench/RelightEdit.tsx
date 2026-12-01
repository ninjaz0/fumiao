"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Eye, Lightbulb, RotateCcw, SlidersHorizontal } from "lucide-react";
import type { Studio } from "../types";
import {
  aimLamp, clamp, colorHSV, defaultLight, directionName, hsvColor, lampVector, lightDirections,
  lightingPresets, prepareRelight, recommendedColors, relightPixels, relightPrompt, type LightSettings,
} from "./relight";
import { useImageEditGeneration, type PreparedImage } from "./useImageEditGeneration";
import "./relight.css";

type Preview = { media: string; width: number; height: number; source: ReturnType<typeof prepareRelight>; original: ImageData; frame: ImageData };
const preferredSizes = ["2K", "1K", "4K"];
const directions = [
  { label: "左侧", azimuth: -90, elevation: 0 }, { label: "顶部", azimuth: 0, elevation: 90 },
  { label: "右侧", azimuth: 90, elevation: 0 }, { label: "前方", azimuth: 0, elevation: 0 },
  { label: "底部", azimuth: 0, elevation: -90 }, { label: "后方", azimuth: 180, elevation: 0 },
];
const arrows = [
  { label: "左", x: -5, y: 0, icon: ChevronLeft }, { label: "上", x: 0, y: 5, icon: ChevronUp },
  { label: "右", x: 5, y: 0, icon: ChevronRight }, { label: "下", x: 0, y: -5, icon: ChevronDown },
];
function LampControl({ media, light, change }: { media: string; light: LightSettings; change(v: Partial<LightSettings>): void }) {
  const [perspective, setPerspective] = useState(true);
  const drag = useRef<{ id: number; x: number; y: number; azimuth: number; elevation: number } | null>(null);
  const yaw = perspective ? 20 : 0, pitch = perspective ? 13 * Math.PI / 180 : 0;
  const view = lampVector(light.azimuth - yaw, light.elevation);
  const screenY = view.y * Math.cos(pitch) + view.z * Math.sin(pitch);
  const behind = view.z * Math.cos(pitch) - view.y * Math.sin(pitch) < 0;
  const label = directionName(light);
  function move(e: PointerEvent<HTMLDivElement>, finish = false) {
    const held = drag.current;
    if (!held || held.id !== e.pointerId) return;
    const rect = e.currentTarget.getBoundingClientRect(), dx = e.clientX - held.x, dy = e.clientY - held.y;
    if (Math.hypot(dx, dy) > 2) change(aimLamp(held.azimuth + dx / rect.width * 200, held.elevation - dy / rect.height * 155));
    else if (finish) {
      const x = 2 * (e.clientX - rect.left) / rect.width - 1, y = 2 * (e.clientY - rect.top) / rect.height - 1;
      const r = Math.max(1, Math.hypot(x, y)), sx = x / r, sy = y / r, z = Math.sqrt(Math.max(0, 1 - sx * sx - sy * sy));
      const vy = sy * Math.cos(pitch) - z * Math.sin(pitch), vz = z * Math.cos(pitch) + sy * Math.sin(pitch);
      change(aimLamp(yaw + Math.atan2(sx, vz) * 180 / Math.PI, -Math.asin(clamp(vy, -1, 1)) * 180 / Math.PI));
    }
  }
  function keys(e: KeyboardEvent<HTMLDivElement>) {
    const key = ["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"].indexOf(e.key);
    if (key === -1) return;
    e.preventDefault(); e.stopPropagation();
    change(aimLamp(light.azimuth + arrows[key].x, light.elevation + arrows[key].y));
  }
  return <div className="wb-relight-lamp">
    <div className="wb-relight-views" role="group" aria-label="灯位视图">{["透视", "正面"].map((v, i) =>
      <button type="button" key={v} aria-pressed={perspective === !i} onClick={() => setPerspective(!i)}>{v}</button>)}
    </div>
    <div className="wb-relight-orbit-stage">
      <div className="wb-relight-globe" role="group" aria-label="灯位" tabIndex={0} data-view={perspective ? "perspective" : "front"}
        aria-description="拖动灯位或使用方向键，每次按键移动五度" onKeyDown={keys}
        onPointerDown={e => {
          if (e.button !== 0 || drag.current) return;
          e.preventDefault(); e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, azimuth: light.azimuth, elevation: light.elevation };
        }} onPointerMove={e => move(e)} onPointerUp={e => {
          if (drag.current?.id !== e.pointerId) return;
          move(e, true); drag.current = null; e.currentTarget.releasePointerCapture(e.pointerId);
        }} onLostPointerCapture={() => { drag.current = null; }}>
        <div className="wb-relight-orbit" /><img src={"/media/" + encodeURIComponent(media) + "?variant=thumb"} alt="" draggable={false} />
        <span className="wb-relight-beam" style={{ background: "radial-gradient(ellipse at " + (view.x + 1) * 50 + "% " + (screenY + 1) * 50 + "%, " + light.color + "66, transparent 56%)" }} />
        <span className="wb-relight-point" data-behind={behind || undefined} style={{ left: (view.x + 1) * 50 + "%", top: (screenY + 1) * 50 + "%", backgroundColor: light.color }}><Lightbulb size={13} /></span>
      </div>
      {arrows.map(({ label, x, y, icon: Icon }, i) => <button type="button" className={"wb-relight-arrow at-" + i} key={label}
        aria-label={"灯位向" + label + "移动5°"} onClick={() => change(aimLamp(light.azimuth + x, light.elevation + y))}><Icon size={15} /></button>)}
    </div>
    <label className="wb-relight-location">当前光位：<select aria-label="当前光位" value={label} onChange={e => {
      const v = lightDirections.find(d => d.name === e.target.value);
      if (v) change({ azimuth: v.azimuth, elevation: v.elevation });
    }}>{lightDirections.map(d => <option key={d.name}>{d.name}</option>)}</select></label>
  </div>;
}
function ColorPicker({ color, change }: { color: string; change(hex: string): void }) {
  const [hsv, setHSV] = useState(() => colorHSV(color));
  const [draft, setDraft] = useState(color);
  function apply(h: number, s: number, v: number) {
    const hex = hsvColor(h, s, v);
    setHSV({ h, s, v }); setDraft(hex); change(hex);
  }
  function choose(hex: string) {
    const next = colorHSV(hex);
    if (next.s === 0) next.h = hsv.h;
    setHSV(next); setDraft(hex); change(hex);
  }
  function hexInput() {
    const short = draft.trim().replace(/^#/, "");
    const full = short.length === 3 ? short.split("").map(c => c + c).join("") : short;
    if (/^[a-f\d]{6}$/i.test(full)) choose("#" + full.toUpperCase());
    else setDraft(color);
  }
  function point(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    apply(hsv.h, clamp((e.clientX - box.left) / box.width, 0, 1), 1 - clamp((e.clientY - box.top) / box.height, 0, 1));
  }
  return <div className="wb-relight-color-picker" role="group" aria-label="灯光颜色">
    <div className="wb-relight-sv" role="group" aria-label="饱和度与明度" tabIndex={0} style={{ backgroundColor: hsvColor(hsv.h, 1, 1) }}
      onPointerDown={e => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId); point(e); }}
      onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) point(e); }}
      onKeyDown={e => {
        const d = e.shiftKey ? .1 : .01;
        const dx = e.key === "ArrowRight" ? d : e.key === "ArrowLeft" ? -d : 0;
        const dy = e.key === "ArrowUp" ? d : e.key === "ArrowDown" ? -d : 0;
        if (!dx && !dy) return;
        e.preventDefault(); e.stopPropagation(); apply(hsv.h, clamp(hsv.s + dx, 0, 1), clamp(hsv.v + dy, 0, 1));
      }}><span style={{ left: hsv.s * 100 + "%", top: (1 - hsv.v) * 100 + "%" }} /></div>
    <input type="range" className="wb-relight-hue" min={0} max={359} step={1} aria-label="色相" value={Math.round(hsv.h) % 360}
      onChange={e => apply(Number(e.target.value), hsv.s, hsv.v)} />
    <div className="wb-relight-hex"><span>HEX</span><input aria-label="HEX 颜色" value={draft} spellCheck={false} maxLength={7}
      onChange={e => { const v = e.target.value; setDraft(v); if (/^#?[a-f\d]{6}$/i.test(v)) choose("#" + v.replace(/^#/, "").toUpperCase()); }}
      onBlur={hexInput} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); hexInput(); } }} /></div>
    <div className="wb-relight-swatches" role="group" aria-label="推荐色">{recommendedColors.map(c => <button type="button" key={c} aria-label={c}
      aria-pressed={color === c} style={{ backgroundColor: c }} onClick={() => choose(c)} />)}</div>
  </div>;
}
function Presets({ selected, select }: { selected: string; select(p: (typeof lightingPresets)[number]): void }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const portrait = new Image();
    portrait.onload = () => {
      const frames = root.current?.querySelectorAll("canvas");
      if (!frames?.length) return;
      const sample = document.createElement("canvas"); sample.width = sample.height = 100;
      const ctx = sample.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      const tileW = portrait.naturalWidth / 6, tileH = portrait.naturalHeight / 2, crop = Math.min(tileW, tileH);
      ctx.drawImage(portrait, (tileW - crop) / 2, (tileH - crop) * .3, crop, crop, 0, 0, 100, 100);
      const source = prepareRelight(100, 100, ctx.getImageData(0, 0, 100, 100).data), frame = ctx.createImageData(100, 100);
      frames.forEach((canvas, i) => { relightPixels(source, lightingPresets[i].settings, frame.data); canvas.getContext("2d")?.putImageData(frame, 0, 0); });
    };
    portrait.src = "/canvas-portrait/texture-presets-v1.webp";
    return () => { portrait.onload = null; };
  }, []);
  return <section className="wb-relight-presets" aria-label="灯光预设"><h3>灯光预设</h3>
    <div className="wb-relight-preset-grid" ref={root}>{lightingPresets.map(choice => <button type="button" key={choice.name}
      aria-label={choice.name} aria-pressed={selected === choice.name} onClick={() => select(choice)}>
      <canvas width={100} height={100} aria-hidden="true" /><span>{choice.name}</span>
    </button>)}</div>
  </section>;
}
export function RelightEdit({ media, studio, models, save }: {
  media: string; studio: Studio; models: [string, string][]; save(prepared: PreparedImage): Promise<void>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [preview, setPreview] = useState<Preview>();
  const [light, setLight] = useState(defaultLight);
  const [preset, setPreset] = useState("");
  const [compare, setCompare] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const loaded = preview?.media === media ? preview : undefined;
  const generation = useImageEditGeneration(studio, models, media, loaded?.width ?? 1, loaded?.height ?? 1, !!loaded, preferredSizes);

  useEffect(() => {
    let active = true;
    const image = new Image();
    image.onload = () => {
      if (!active) return;
      try {
        const width = image.naturalWidth, height = image.naturalHeight;
        const scale = Math.min(1, 960 / Math.max(width, height), Math.sqrt(420000 / (width * height)));
        const input = document.createElement("canvas");
        input.width = Math.max(1, Math.round(width * scale));
        input.height = Math.max(1, Math.round(height * scale));
        const ctx = input.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("无法读取原图像素");
        ctx.drawImage(image, 0, 0, input.width, input.height);
        const original = ctx.getImageData(0, 0, input.width, input.height);
        const source = prepareRelight(input.width, input.height, original.data);
        setPreview({ media, width, height, source, original, frame: ctx.createImageData(input.width, input.height) });
        setError("");
      } catch {
        setError("无法读取原图像素，请重新打开智能打光");
      }
    };
    image.onerror = () => { if (active) setError("无法读取参考图"); };
    image.src = "/media/" + encodeURIComponent(media);
    return () => { active = false; image.onload = null; image.onerror = null; };
  }, [media]);
  useEffect(() => {
    if (!loaded) return;
    const frame = requestAnimationFrame(() => {
      const ctx = canvas.current?.getContext("2d");
      if (!ctx) return;
      if (!compare) relightPixels(loaded.source, light, loaded.frame.data);
      ctx.putImageData(compare ? loaded.original : loaded.frame, 0, 0);
    });
    return () => cancelAnimationFrame(frame);
  }, [loaded, light, compare]);

  const [popup, setPopup] = useState<"color" | "model" | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!popup) return;
    function outside(e: Event) {
      if (e.target instanceof Node && !popupRef.current?.contains(e.target) && !opener.current?.contains(e.target)) setPopup(null);
    }
    function escape(e: globalThis.KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault(); e.stopPropagation(); setPopup(null); opener.current?.focus();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape, true); };
  }, [popup]);
  function change(next: Partial<LightSettings>) {
    setLight(current => ({ ...current, ...next })); setPreset(""); setCompare(false);
  }
  function select(choice: (typeof lightingPresets)[number]) { setLight(choice.settings); setPreset(choice.name); setCompare(false); setPopup(null); }
  async function submit(draft = false) {
    if (!loaded || submitting.current || (!draft && !generation.authorization)) return;
    submitting.current = true; setBusy(true); setError("");
    try {
      await save({ width: loaded.width, height: loaded.height, prompt: relightPrompt(light, preset), model: generation.model,
        params: generation.params, authorization: draft ? undefined : generation.authorization });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "智能打光保存失败"); }
    finally { submitting.current = false; setBusy(false); }
  }
  return <section className="wb-relight-editor" aria-label="智能打光编辑器">
    <figure className="wb-relight-preview">{loaded ? <>
      <canvas ref={canvas} className="wb-relight-source" width={loaded.source.width} height={loaded.source.height}
        role="img" aria-label={compare ? "原图预览" : "打光效果预览"} />
      <button type="button" className="wb-relight-compare" aria-label="对比原图" aria-pressed={compare} onClick={() => setCompare(!compare)}><Eye size={14} />原图</button>
    </> : !error && <span role="status">正在读取原图…</span>}</figure>
    <div className="wb-relight-cards"><section className="wb-relight-panel">
      <header><h3>智能打光</h3><button className="wb-relight-reset" type="button" aria-label="重置打光"
        onClick={() => { setLight(defaultLight); setPreset(""); setCompare(false); setPopup(null); }}><RotateCcw size={13} />重置</button></header>
      <div className="wb-relight-controls"><LampControl media={media} light={light} change={change} />
        <div className="wb-relight-settings"><h4>光源设置</h4>
          <div className="wb-relight-color-row"><span>颜色</span><button type="button" aria-label="选择灯光颜色" aria-expanded={popup === "color"}
            onClick={e => { opener.current = e.currentTarget; setPopup(popup === "color" ? null : "color"); }}>
            <i style={{ backgroundColor: light.color }} /><span>{light.color}</span><ChevronDown size={12} />
          </button>{popup === "color" && <div className="wb-relight-flyout is-color" ref={popupRef}><ColorPicker color={light.color} change={color => change({ color })} /></div>}</div>
          <label className="wb-relight-brightness"><span>亮度<output>{light.brightness}</output></span>
            <input aria-label="亮度" type="range" min={10} max={100} step={1} value={light.brightness} onChange={e => change({ brightness: Number(e.target.value) })} />
          </label>
          <fieldset className="wb-relight-direction"><legend>方位</legend><div>{directions.map(d =>
            <button type="button" key={d.label} aria-pressed={Math.abs((light.azimuth - d.azimuth) % 360) === 0 && light.elevation === d.elevation}
              onClick={() => change({ azimuth: d.azimuth, elevation: d.elevation })}>{d.label}</button>)}</div></fieldset>
          <fieldset className="wb-relight-diffusion"><legend>漫反射</legend><div>{["硬光", "柔光"].map((d,i) =>
            <button type="button" key={d} aria-pressed={light.soft === !!i} onClick={() => change({ soft: !!i })}>{d}</button>)}</div></fieldset>
          <footer className="wb-relight-footer">
            {models.length > 0 && <button type="button" aria-label="模型与清晰度" title="模型与清晰度" aria-expanded={popup === "model"}
              onClick={e => { opener.current = e.currentTarget; setPopup(popup === "model" ? null : "model"); }}><SlidersHorizontal size={14} /></button>}
            {popup === "model" && <div className="wb-relight-flyout is-model" ref={popupRef}>
              <label>模型<select aria-label="选择模型" value={generation.model} onChange={e => generation.setModel(e.target.value)}>
                {models.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select></label>{generation.resolutions.length > 0 ? <label>清晰度<select aria-label="清晰度" value={String(generation.params.resolution ?? "")}
                onChange={e => generation.setSize(e.target.value)}>{generation.resolutions.map(r => <option key={r.value} value={r.value} disabled={r.disabled}>{r.label}</option>)}
              </select></label> : generation.native && <small>清晰度 · 原生</small>}
            </div>}
            <small className="wb-relight-cost" role="status" title={generation.cost}>{generation.cost}</small>
            {!generation.authorization && <button type="button" className="wb-relight-draft" disabled={!loaded || busy} onClick={() => { void submit(true); }}>仅创建节点</button>}
            <button type="button" className="wb-relight-submit" aria-label="生成智能打光" disabled={!loaded || busy || !generation.authorization}
              onClick={() => { void submit(); }}>{busy ? "保存中…" : "生成"}</button>
          </footer>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
    </section><Presets selected={preset} select={select} /></div>
  </section>;
}
