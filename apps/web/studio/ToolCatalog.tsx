import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  Aperture,
  ArrowUpRight,
  Box,
  Brush,
  Camera,
  Clapperboard,
  Copy,
  Crop,
  Eraser,
  Expand,
  Film,
  Focus,
  Frame,
  Image as Picture,
  Images,
  Languages,
  Layers,
  LayoutGrid,
  Lightbulb,
  Maximize,
  MessageSquare,
  Mic,
  Move3d,
  Package,
  Paintbrush,
  Palette,
  PersonStanding,
  Scan,
  Scissors,
  Shirt,
  Sparkles,
  Sun,
  Video,
  WandSparkles,
} from "lucide-react";
import {
  creativeTools,
  isCreativeTool,
  toolGroups,
  type CreativeToolId,
  type ToolGroup,
} from "@fumiao/web-compat/creative-tools";
import type { StudioState } from "./state";
import "./tool-catalog.css";
import { StudioIntegrations } from "./creative/StudioIntegrations";

const ToolLauncher = dynamic(() => import("./creative/ToolLauncher"));
const icons = {
  "video-remake": Copy,
  "smart-edit": WandSparkles,
  upscale: Focus,
  reshoot: Clapperboard,
  describe: Scan,
  "video-generate": Video,
  "video-edit": Film,
  avatar: Mic,
  extend: Expand,
  reframe: Crop,
  "image-generate": Picture,
  "image-edit": Paintbrush,
  "image-remake": Images,
  repaint: Brush,
  cutout: Scissors,
  erase: Eraser,
  outpaint: Maximize,
  styling: Shirt,
  layers: Layers,
  resize: Frame,
  translate: Languages,
  "product-suite": LayoutGrid,
  "product-photo": Camera,
  "product-ad": Sparkles,
  "poster-remake": Palette,
  "product-swap": Package,
  orbit: Move3d,
  lighting: Sun,
  panorama: Aperture,
  stage: Box,
  pose: PersonStanding,
};
const featuredCovers: Partial<Record<CreativeToolId, string>> = {
  "video-remake": "/director-preview/over-shoulder.webp",
  "smart-edit": "/canvas-grade/filter-example-v1.webp",
  reshoot: "/director-preview/low-angle.webp",
  describe: "/director-preview/high-angle.webp",
  upscale: "/canvas-grade/filter-example-v1.webp",
};
export function ToolCatalog({
  state,
  openChat,
  openCanvas,
}: {
  state: StudioState;
  openChat(): void;
  openCanvas(path: string): void;
}) {
  const [group, setGroup] = useState<"全部" | ToolGroup>("全部"),
    [tool, setTool] = useState<CreativeToolId>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const read = () => {
      const query = new URLSearchParams(location.search).get("tool");
      setTool(isCreativeTool(query) ? query : undefined);
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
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
    if (!id)
      requestAnimationFrame(() =>
        document
          .getElementById("card-" + trigger.current?.dataset.tool)
          ?.focus({ preventScroll: true }),
      );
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
      <h1 id="tool-catalog-heading">AI工具</h1>
      <nav className="creative-groups" aria-label="工具分类">
        {(["全部", ...toolGroups] as const).map((label) => (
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
      {toolGroups
        .filter((g) => g === group || group === "全部")
        .map((g) => (
          <section className="creative-group" key={g}>
            <h2>{g}</h2>
            <div className="creative-grid">
              {g === "精选" && (
                <button
                  type="button"
                  className="tool-card"
                  aria-label="AI 对话"
                  onClick={openChat}
                >
                  <img
                    className="tool-card-cover"
                    src="/tool-covers/chat.webp"
                    alt=""
                  />
                  <span className="tool-card-info">
                    <MessageSquare size={19} />
                    <span className="tool-card-copy">
                      <strong>AI 对话</strong>
                      <span>讨论创意、写作和修改提示词</span>
                    </span>
                    <ArrowUpRight size={16} />
                  </span>
                </button>
              )}
              {(Object.keys(creativeTools) as CreativeToolId[])
                .filter((k) => creativeTools[k].group === g)
                .map((id) => {
                  const t = creativeTools[id],
                    Icon = icons[id] || Lightbulb;
                  return (
                    <button
                      className="tool-card"
                      key={id}
                      id={"card-" + id}
                      data-tool={id}
                      type="button"
                      aria-label={t.title}
                      aria-describedby={"copy-" + id}
                      onClick={(e) => {
                        trigger.current = e.currentTarget;
                        choose(id);
                      }}
                    >
                      {featuredCovers[id] && (
                        <img
                          className={"tool-card-cover cover-" + id}
                          src={featuredCovers[id]}
                          alt=""
                          loading="lazy"
                        />
                      )}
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
