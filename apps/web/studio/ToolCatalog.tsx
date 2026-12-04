import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  ArrowUpRight,
  Copy,
  Crop,
  Images,
  Languages,
  MessageSquare,
  Mic,
  Palette,
  Shirt,
  type LucideIcon,
} from "lucide-react";
import {
  creativeTools,
  isCreativeTool,
  toolGroups,
  type CreativeToolId,
  type ToolGroup,
} from "@fumiao/web-compat/creative-tools";
import type { AssetUploadReceipt, StudioState } from "./state";
import "./tool-catalog.css";
import { StudioIntegrations } from "./creative/StudioIntegrations";

const ToolLauncher = dynamic(() => import("./creative/ToolLauncher"));
// Only independent workflows get a card. The full registry is also used by
// saved canvases, bookmarked launchers and render imports.
const catalogIcons = {
  "video-remake": Copy,
  avatar: Mic,
  reframe: Crop,
  "image-remake": Images,
  styling: Shirt,
  translate: Languages,
  "poster-remake": Palette,
} satisfies Partial<Record<CreativeToolId, LucideIcon>>;
type CatalogId = keyof typeof catalogIcons;
const catalogIds = Object.keys(catalogIcons) as CatalogId[];
const catalogGroups = toolGroups.filter(
  (group) => group === "精选" || catalogIds.some((id) => creativeTools[id].group === group),
);
const featuredCovers: Partial<Record<CatalogId, string>> = {
  "video-remake": "/director-preview/over-shoulder.webp",
};
export function ToolCatalog({
  state,
  onUploaded,
  openChat,
  openCanvas,
}: {
  state: StudioState;
  onUploaded(asset: AssetUploadReceipt): void;
  openChat(): void;
  openCanvas(path: string): void;
}) {
  const [group, setGroup] = useState<"全部" | ToolGroup>("全部"),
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
      const target = document.getElementById("card-" + lastTool.current) ??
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
        onUploaded={onUploaded}
        back={() => choose()}
        openCanvas={openCanvas}
      />
    );
  return (
    <section className="tool-catalog" aria-labelledby="tool-catalog-heading">
      <header className="fm-page-head">
        <div>
          <h1 id="tool-catalog-heading" tabIndex={-1}>AI 工具</h1>
          <p>选择一个工具，上传素材后会生成可继续编辑的画布。</p>
        </div>
      </header>
      <nav className="creative-groups" aria-label="工具分类">
        {(["全部", ...catalogGroups] as const).map((label) => (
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
      {catalogGroups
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
              {catalogIds
                .filter((k) => creativeTools[k].group === g)
                .map((id) => {
                  const t = creativeTools[id],
                    Icon = catalogIcons[id];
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
