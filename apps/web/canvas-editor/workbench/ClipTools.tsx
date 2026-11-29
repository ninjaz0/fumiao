import {
  AudioLines,
  ChevronDown,
  Clapperboard,
  Film,
  Layers,
  Scissors,
  Sun,
} from "lucide-react";
import { audioTools, type ClipEdit } from "./ClipEditor";

const groups = [
  { name: "素材拆解", icon: Film, actions: ["抽帧", "拉片"] },
  { name: "画面优化", icon: Sun, actions: ["光效", "清晰度"] },
  { name: "音频编辑", icon: AudioLines, actions: ["音频分离"] },
  {
    name: "基础剪辑",
    icon: Scissors,
    actions: ["截取", "裁剪", "旋转", "倒放", "倍速"],
  },
  { name: "片段创作", icon: Clapperboard, actions: ["片段重拍", "向后延长"] },
  { name: "专业剪辑", icon: Layers, actions: ["在多轨编辑器中打开"] },
] as const;
export type ClipMenuName = (typeof groups)[number]["name"] | "clip-tools";
type Action = (typeof groups)[number]["actions"][number] | ClipEdit["tool"];
export function ClipTools({
  video,
  menu,
  toggle,
  action,
  continuation,
  reshoot,
}: {
  video: boolean;
  menu: string | null;
  toggle: (m: ClipMenuName | null) => void;
  action: (a: Action) => void;
  continuation: boolean;
  reshoot: boolean;
}) {
  const compact = video
    ? groups.flatMap((g) => [...g.actions])
    : ([...audioTools, "在多轨编辑器中打开"] as const);
  const menus = video
    ? [
        ...groups,
        { name: "clip-tools", icon: Scissors, actions: compact } as const,
      ]
    : [{ name: "clip-tools", icon: AudioLines, actions: compact } as const];
  return (
    <>
      {menus.map(({ name, icon: Icon, actions }) => (
        <span
          key={name}
          className={
            "menu-trigger wb-image-trigger " +
            (!video
              ? ""
              : name === "clip-tools"
                ? "wb-clip-compact"
                : "wb-clip-wide")
          }
        >
          <button
            aria-label={
              name === "clip-tools" ? (video ? "视频剪辑" : "音频剪辑") : name
            }
            aria-expanded={menu === name}
            onClick={() => toggle(menu === name ? null : name)}
          >
            <Icon size={15} />
            {name === "clip-tools" ? "剪辑" : name}
            <ChevronDown size={12} />
          </button>
          {menu === name && (
            <div className="cv-menu wb-image-menu">
              {actions.map((a) => (
                <button
                  key={a}
                  disabled={
                    (a === "向后延长" && !continuation) ||
                    (a === "片段重拍" && !reshoot)
                  }
                  title={
                    a === "向后延长" && !continuation
                      ? "当前工作区没有可用的首帧视频模型"
                      : a === "片段重拍" && !reshoot
                        ? "当前工作区没有支持视频参考的模型"
                        : undefined
                  }
                  onClick={() => action(a)}
                >
                  {a}
                </button>
              ))}
            </div>
          )}
        </span>
      ))}
    </>
  );
}
