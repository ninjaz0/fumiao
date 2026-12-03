import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  ArrowUpRight,
  Copy,
  Expand,
  Images,
  Languages,
  Mic,
  Palette,
  Shirt,
  Video,
  type LucideIcon,
} from "lucide-react";
import {
  creativeTools,
  isCreativeTool,
  type CreativeToolId,
} from "@fumiao/web-compat/creative-tools";
import type { StudioState } from "./state";
import "./tool-catalog.css";
import { StudioIntegrations } from "./creative/StudioIntegrations";

const ToolLauncher = dynamic(() => import("./creative/ToolLauncher"));
// Saved canvases and render imports use the full workflow registry. The catalog
// lists only workflows without an equivalent entry in the regular canvas.
const sections = [
  {
    label: "视频",
    cards: [
      { id: "video-remake", icon: Copy },
      { id: "avatar", icon: Mic },
      { id: "reframe", icon: Expand },
    ],
  },
  {
    label: "图片",
    cards: [
      { id: "image-remake", icon: Images },
      { id: "styling", icon: Shirt },
      { id: "translate", icon: Languages },
    ],
  },
  {
    label: "营销与商品",
    cards: [
      { id: "product-ad", icon: Video },
      { id: "poster-remake", icon: Palette },
    ],
  },
] as const satisfies ReadonlyArray<{
  label: string;
  cards: ReadonlyArray<{ id: CreativeToolId; icon: LucideIcon }>;
}>;
type Group = "全部" | (typeof sections)[number]["label"];

export function ToolCatalog({
  state,
  openCanvas,
}: {
  state: StudioState;
  openCanvas(path: string): void;
}) {
  const [group, setGroup] = useState<Group>("全部"),
    [tool, setTool] = useState<CreativeToolId>();
  const lastTool = useRef<CreativeToolId | undefined>(undefined);
  useEffect(() => {
    const read = () => {
      const query = new URLSearchParams(location.search).get("tool");
      setTool(isCreativeTool(query) ? query : undefined);
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  useEffect(() => {
    if (tool) {
      lastTool.current = tool;
    } else if (lastTool.current) {
      const target =
        document.getElementById("card-" + lastTool.current) ??
        document.getElementById("tool-catalog-heading");
      target?.focus({ preventScroll: true });
      lastTool.current = undefined;
    }
  }, [tool]);
  function choose(id?: CreativeToolId) {
    const url = new URL(location.href);
    url.searchParams.set("page", "tools");
    url.searchParams.delete("source");
    if (id) url.searchParams.set("tool", id);
    else url.searchParams.delete("tool");
    if (id)
      history.pushState({ ...history.state, creativeToolEntry: true }, "", url);
    else if (history.state?.creativeToolEntry) {
      history.back();
    } else {
      history.replaceState(history.state, "", url);
    }
    setTool(id);
    window.scrollTo(0, 0);
  }
  if (tool)
    return (
      <ToolLauncher
        key={state.workspace_id + tool}
        id={tool}
        state={state}
        back={() => choose()}
        openCanvas={openCanvas}
      />
    );
  return (
    <section className="tool-catalog" aria-labelledby="tool-catalog-heading">
      <h1 id="tool-catalog-heading" tabIndex={-1}>
        AI工具
      </h1>
      <nav className="creative-groups" aria-label="工具分类">
        {(["全部", ...sections.map((s) => s.label)] as const).map((label) => (
          <button
            type="button"
            key={label}
            aria-pressed={group === label}
            onClick={() => setGroup(label)}
          >
            {label}
          </button>
        ))}
      </nav>
      {sections
        .filter((s) => s.label === group || group === "全部")
        .map(({ label, cards }) => (
          <section className="creative-group" key={label}>
            <h2>{label}</h2>
            <div className="creative-grid">
              {cards.map(({ id, icon: Icon }) => {
                const t = creativeTools[id];
                return (
                  <button
                    className="tool-card"
                    key={id}
                    id={"card-" + id}
                    data-tool={id}
                    type="button"
                    aria-label={t.title}
                    aria-describedby={"copy-" + id}
                    onClick={() => choose(id)}
                  >
                    <span className="tool-card-info">
                      <span className="tool-card-icon">
                        <Icon size={19} />
                      </span>
                      <span className="tool-card-copy">
                        <strong>{t.title}</strong>
                        <span id={"copy-" + id}>{t.description}</span>
                      </span>
                      <ArrowUpRight size={16} />
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      {group === "全部" && (
        <StudioIntegrations workspace={state.workspace_id} />
      )}
    </section>
  );
}
