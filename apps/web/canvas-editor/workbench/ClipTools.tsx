import { AudioLines, ChevronDown } from "lucide-react";
import { audioTools } from "./ClipEditor";

export type ClipMenuName = "clip-tools";
const actions = [...audioTools, "在多轨编辑器中打开"] as const;

export function ClipTools({
  menu,
  toggle,
  action,
}: {
  menu: string | null;
  toggle: (menu: ClipMenuName | null) => void;
  action: (name: (typeof actions)[number]) => void;
}) {
  const open = menu === "clip-tools";
  return (
    <span className="menu-trigger wb-image-trigger">
      <button
        aria-label="音频剪辑"
        aria-expanded={open}
        onClick={() => toggle(open ? null : "clip-tools")}
      >
        <AudioLines size={15} />
        剪辑
        <ChevronDown size={12} />
      </button>
      {open && (
        <div className="cv-menu wb-image-menu">
          {actions.map((name) => (
            <button key={name} onClick={() => action(name)}>
              {name}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}
