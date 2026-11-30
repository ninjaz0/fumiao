import { useEffect, useRef } from "react";
import { Play } from "lucide-react";
import { reducedMotionQuery } from "../app/motion";
import type { CinematographySpec } from "./types";

const eyeLevel = { image: "eye-level", shoulder: "over-shoulder", head: 0.32, body: 0.54 };
const angles: Record<string, typeof eyeLevel> = {
  "低角度仰拍": { image: "low-angle", shoulder: "over-shoulder-low", head: 0.25, body: 0.54 },
  "高角度俯拍": { image: "high-angle", shoulder: "over-shoulder-high", head: 0.28, body: 0.53 },
  "鸟瞰航拍": { image: "overhead", shoulder: "over-shoulder-overhead", head: 0.36, body: 0.48 },
};
const shots: Record<string, { scale: number; headroom: number }> = {
  "特写": { scale: 4.25, headroom: 1 },
  "近景": { scale: 2.65, headroom: 0.83 },
  "中景": { scale: 1.77, headroom: 0.59 },
  "全景": { scale: 1.14, headroom: 0 },
  "大远景": { scale: 1, headroom: 0 },
  "过肩镜头": { scale: 1.13, headroom: 0.23 },
};
const lensScales: Record<string, number> = {
  "24mm广角": 1,
  "35mm人文": 1.09,
  "50mm标准": 1.21,
  "85mm人像": 1.38,
  "135mm长焦": 1.56,
};
const lights: Record<string, { filter: string; overlay?: string }> = {
  "自然日光": { filter: "brightness(1.12) saturate(.94)" },
  "黄金时刻": {
    filter: "sepia(.21) saturate(1.25)",
    overlay: "radial-gradient(ellipse at 88% 22%, #ffb44963, transparent 66%)",
  },
  "赛博霓虹": {
    filter: "brightness(.77) saturate(1.18)",
    overlay: "linear-gradient(122deg, #2bdced50, transparent 46%, #ca3b9a70)",
  },
  "逆光轮廓": {
    filter: "contrast(1.27) brightness(.86)",
    overlay: "radial-gradient(ellipse at 52% 24%, #fff7da7a, transparent 54%)",
  },
  "高对比顶光": {
    filter: "contrast(1.32) brightness(.83) saturate(.82)",
    overlay: "linear-gradient(#fff6dd43, transparent 55%, #0c142176)",
  },
  "柔和室内光": {
    filter: "contrast(.8) brightness(1.07) saturate(.86)",
    overlay: "radial-gradient(ellipse at 20% 28%, #ffe9c631, transparent 72%)",
  },
};
const moods: Record<string, string> = {
  "电影写实": "contrast(1.12) saturate(.88)",
  "悬疑紧张": "contrast(1.19) brightness(.78) saturate(.61) hue-rotate(14deg)",
  "温馨治愈": "sepia(.22) contrast(.86) brightness(1.14)",
  "史诗震撼": "contrast(1.38) saturate(.84)",
  "赛博科幻": "saturate(1.37) hue-rotate(28deg) contrast(1.17)",
  "复古胶片": "sepia(.39) saturate(.72) contrast(.93)",
};

type Movement = { frames: string[]; duration: number };
const movements: Record<string, Movement> = {
  "缓慢推进": { frames: ["scale(1)", "scale(1.24)"], duration: 2100 },
  "镜头拉远": { frames: ["scale(1.24)", "scale(1)"], duration: 2100 },
  "水平跟拍": { frames: ["translateX(7%) scale(1.17)", "translateX(-7%) scale(1.17)"], duration: 1800 },
  "环绕运镜": {
    frames: [
      "translateX(7%) scale(1.2) skewY(-4deg)",
      "scale(1.12)",
      "translateX(-7%) scale(1.2) skewY(4deg)",
    ],
    duration: 2200,
  },
  "手持晃动": {
    frames: [
      "translate(1%, -2%) rotate(-1deg) scale(1.1)",
      "translate(-2%, 2%) rotate(1deg) scale(1.1)",
      "translate(2%, 1%) rotate(-1deg) scale(1.1)",
      "translate(-1%, -1%) scale(1.1)",
      "scale(1.1)",
    ],
    duration: 1350,
  },
  "升降起幅": { frames: ["translateY(7%) scale(1.18)", "translateY(-7%) scale(1.18)"], duration: 1900 },
};

function preset<T>(options: Record<string, T>, value?: string): T | undefined {
  const key = value?.trim() ?? "";
  return Object.hasOwn(options, key) ? options[key] : undefined;
}

function playMovement(element: HTMLElement, movement: Movement) {
  for (const animation of element.getAnimations()) animation.cancel();
  return element.animate(
    movement.frames.map((transform) => ({ transform })),
    { duration: movement.duration, easing: "ease-in-out", fill: "forwards" },
  );
}

export function CinematographyPreview({ value }: { value: CinematographySpec | null }) {
  const shot = value?.shot_size?.trim() ?? "";
  const angle = value?.camera_angle?.trim() ?? "";
  const lens = value?.lens?.trim() ?? "";
  const light = preset(lights, value?.lighting);
  const mood = preset(moods, value?.mood);
  const movement = preset(movements, value?.camera_movement);
  const motionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = motionRef.current;
    if (!element || !movement) return;
    const preference = matchMedia(reducedMotionQuery);
    const autoplay = preference.matches ? undefined : playMovement(element, movement);
    const reduce = (event: MediaQueryListEvent) => {
      if (event.matches) autoplay?.cancel();
    };
    preference.addEventListener("change", reduce);
    return () => {
      preference.removeEventListener("change", reduce);
      for (const animation of element.getAnimations()) animation.cancel();
    };
  }, [movement]);

  const overShoulder = shot === "过肩镜头";
  const view = preset(angles, angle) ?? eyeLevel;
  const image = overShoulder ? view.shoulder : view.image;
  const frame = preset(shots, shot) ?? { scale: 1.07, headroom: 0.13 };
  const tilt = angle === "荷兰斜角" ? -8 : 0;
  const overscan = tilt ? 1.32 : 1;
  const focalScale = preset(lensScales, lens) ?? 1.1;
  const scale = overscan * frame.scale * focalScale;
  const focus = view.body + (view.head - view.body) * frame.headroom;
  const safeShift = (scale - overscan) * 50;
  const shift = Math.max(-safeShift, Math.min(safeShift, ((0.5 - focus) * scale - 0.04) * 100));
  const filter = [light?.filter, mood].filter(Boolean).join(" ");

  return (
    <div className="fm-cine-viewfinder" role="group" aria-label="示例预览">
      <div className="fm-cine-motion" ref={motionRef}>
        <div
          className="fm-cine-view"
          style={{ transform: `translateY(${shift}%) rotate(${tilt}deg) scale(${scale})` }}
        >
          <img
            className="fm-cine-frame-image"
            src={`/director-preview/${image}.webp`}
            alt="站台取景示意"
            width={832}
            height={468}
            draggable={false}
            style={{ filter: filter || undefined }}
          />
        </div>
      </div>
      {light?.overlay && <div className="fm-cine-light" style={{ background: light.overlay }} />}
      <div className="fm-cine-viewfinder-top" aria-hidden="true">
        <span>示例预览</span>
        <span>16:9</span>
      </div>
      <div className="fm-cine-reticle" aria-hidden="true" />
      {movement && (
        <button
          type="button"
          className="fm-cine-replay"
          onClick={() => {
            const element = motionRef.current;
            if (element) playMovement(element, movement);
          }}
        >
          <Play size={14} aria-hidden="true" />
          重播运镜
        </button>
      )}
    </div>
  );
}
