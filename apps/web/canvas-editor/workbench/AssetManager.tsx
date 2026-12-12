import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AudioLines,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Folder,
  LocateFixed,
  Ellipsis,
  Filter,
  Image,
  LayoutGrid,
  List,
  Search,
  Settings2,
  SquarePlay,
  StickyNote,
  Type,
  X,
  type LucideIcon,
} from "lucide-react";
import type { CanvasNode, Job } from "../types";
import { names } from "../types";
import { resolveNodeFromIndex } from "../performance";
import { workbenchNames } from "@fumiao/web-compat/canvas-workbench";
import { PanelWidthHandle } from "./PanelWidthHandle";
import { useEditorPopover } from "../use-editor-popover";
import { VideoThumb } from "../VideoThumb";
import type { WorkAsset } from "./CompositionEditor";

/** Nodes without media show the icon of their kind, as on the canvas. */
const placeholderIcons: Partial<Record<string, LucideIcon>> = {
  text: Type,
  video: SquarePlay,
  audio: AudioLines,
  sticky: StickyNote,
  plugin: Settings2,
};
function KindIcon({ type }: { type: string }) {
  const Icon = placeholderIcons[type] ?? Image;
  return <Icon />;
}

const tagNames: Record<string, string> = {
  mint: "青绿色",
  blue: "靛蓝色",
  purple: "紫色",
  orange: "橙色",
  yellow: "黄色",
};
export type AssetAction =
  "duplicate" | "reference" | "chat" | "links" | "delete";
type Props = {
  width: number;
  maxWidth: number;
  setWidth(value: number): void;
  nodes: CanvasNode[];
  runs: ReadonlyMap<string, readonly Job[]>;
  assets: WorkAsset[];
  focus(ids: string[]): void;
  rename(id: string, name: string): void;
  act(action: AssetAction, ids: string[]): void;
  insert(ids: string[]): void;
  close(): void;
};
export function AssetManager({
  width, maxWidth, setWidth,
  nodes,
  runs,
  assets,
  focus,
  rename,
  act,
  insert,
  close,
}: Props) {
  const [tab, setTab] = useState<"canvas" | "all">("canvas"),
    [query, setQuery] = useState(""),
    [list, setList] = useState(false),
    [menu, setMenu] = useState("");
  const [multi, setMulti] = useState(false),
    [picked, setPicked] = useState<string[]>([]),
    [kinds, setKinds] = useState<string[]>([]),
    [color, setColor] = useState("");
  const [renameId, setRenameId] = useState(""),
    [label, setLabel] = useState(""),
    [folded, setFolded] = useState<string[]>([]);
  const [hover,setHover] = useState<{id:string;x:number;y:number;host:HTMLElement}|null>(null);
  const popover = useEditorPopover(menu, () => setMenu(""));
  function toggleMenu(key: string, button: HTMLButtonElement) {
    popover.trigger.current = button;
    setMenu(current => current === key ? "" : key);
  }
  const hoverTimer = useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  function dismissPreview() {
    clearTimeout(hoverTimer.current);
    setHover(null);
  }
  function previewCard(button:HTMLButtonElement,id:string) {
    dismissPreview();
    const panel = button.closest("aside");
    const host = button.closest<HTMLElement>(".canvas-workspace");
    if (!panel || !host || !window.matchMedia("(hover:hover)").matches) return;
    const panelBounds = panel.getBoundingClientRect(), card = button.getBoundingClientRect();
    if (window.innerWidth-panelBounds.right<224) return;
    hoverTimer.current = setTimeout(()=>setHover({id,x:panelBounds.right+8,y:Math.max(8,Math.min(card.top,window.innerHeight-180)),host}),180);
  }
  useEffect(()=>{
    window.addEventListener("resize",dismissPreview);
    return ()=>{clearTimeout(hoverTimer.current);window.removeEventListener("resize",dismissPreview)};
  },[]);
  const items = useMemo(
    () =>
      tab === "all"
        ? assets.map((a) => ({
            id: a.id,
            title: a.title,
            label: names[a.kind],
            type: a.kind,
            media: a.id,
            tags: [] as string[],
            parent: null as string | null,
          }))
        : nodes
            .slice()
            .reverse()
            .map((n) => ({
              id: n.id,
              title: n.title,
              label: n.workbench
                ? workbenchNames[n.workbench.kind]
                : names[n.type],
              type: n.type,
              media: resolveNodeFromIndex(n, runs).media,
              tags: n.tags ?? [n.color],
              parent: n.parent_id,
            })),
    [tab, assets, nodes, runs],
  );
  const counts = new Map<string, number>();
  for (const item of items)
    counts.set(item.label, (counts.get(item.label) ?? 0) + 1);
  const filtered = useMemo(() => {
    const byId = new Map(items.map(i => [i.id,i]));
    const children = new Map<string, typeof items>();
    const roots: typeof items = [];
    const matched = new Set<string>();
    for (const item of items) {
      if (item.parent && byId.get(item.parent)?.type === "group") {
        const siblings = children.get(item.parent) ?? [];
        siblings.push(item); children.set(item.parent,siblings);
      } else roots.push(item);
      if (!item.title.toLowerCase().includes(query.trim().toLowerCase()) || (kinds.length && !kinds.includes(item.label)) || (color && !item.tags.includes(color))) continue;
      let ancestor: typeof item | undefined = item;
      while (ancestor && !matched.has(ancestor.id)) {
        matched.add(ancestor.id);
        ancestor = ancestor.parent ? byId.get(ancestor.parent) : undefined;
      }
    }
    const result: typeof items = [], visited = new Set<string>();
    function visit(item: typeof items[number], hidden: boolean) {
      if (visited.has(item.id)) return;
      visited.add(item.id);
      if (!hidden && matched.has(item.id)) result.push(item);
      for (const child of children.get(item.id) ?? []) visit(child,hidden || folded.includes(item.id));
    }
    roots.sort((a,b) => Number(a.type === "group") - Number(b.type === "group")).forEach(item => visit(item,false));
    // Recover old imported groups with a cyclic parent link without rendering a duplicate.
    items.forEach(item => { if (!visited.has(item.id)) visit(item,false); });
    return result;
  }, [items, query, kinds, color, folded]);
  const preview = hover && filtered.find(i=>i.id===hover.id && i.media);
  // Type and colour filters only narrow the list; clearing them never removes anything.
  const filtering = kinds.length > 0 || Boolean(color);
  function clearFilters() {
    setKinds([]);
    setColor("");
  }
  function switchTab(next: typeof tab) {
    dismissPreview();
    setTab(next);
    setPicked([]);
    setKinds([]);
    setColor("");
    setQuery("");
    setMenu("");
    setRenameId("");
  }
  function toggle(id: string) {
    dismissPreview();
    if (multi) {
      setPicked((old) =>
        old.includes(id) ? old.filter((x) => x !== id) : [...old, id],
      );
      return;
    }
    setPicked([id]);
    if (tab === "canvas") focus([id]);
  }
  function perform(action: AssetAction, ids: string[]) {
    if (menu) popover.close();
    act(action, ids);
    if (action === "delete") setPicked([]);
  }
  const actions = [
    ["duplicate", "复制副本"],
    ["reference", "引用并创建"],
    ["chat", "添加到对话"],
    ["links", "查看引用节点"],
    ["delete", "删除"],
  ] as const;
  return (
    <aside
      className="wb-manager"
      aria-label="资产管理"
      style={{ width }}
      onKeyDown={(e) => {
        if (popover.escape(e)) return;
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          if (renameId) {
            setRenameId("");
            popover.trigger.current?.focus({ preventScroll: true });
          } else close();
        }
      }}
    >
      <header>
        <div role="tablist" aria-label="资产范围">
          {(
            [
              ["canvas", "画布资产"],
              ["all", "全部资产"],
            ] as const
          ).map(([v, t]) => (
            <button
              key={v}
              role="tab"
              aria-selected={tab === v}
              onClick={() => switchTab(v)}
            >
              {t}
            </button>
          ))}
        </div>
        <button aria-label="关闭资产管理" onClick={close}>
          <X />
        </button>
      </header>
      <div className="wb-manager-tools">
        <label>
          <Search />
          <input
            type="search"
            aria-label="搜索资产"
            placeholder={tab === "canvas" ? "搜索节点…" : "搜索素材…"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button
          title="多选"
          aria-label="多选"
          aria-pressed={multi}
          onClick={() => {
            setMulti(!multi);
            setPicked([]);
          }}
        >
          <CheckSquare />
        </button>
        <button
          title={filtering ? "筛选（已启用）" : "筛选"}
          aria-label={filtering ? "筛选资产（已启用）" : "筛选资产"}
          aria-expanded={menu === "filter"}
          data-filtered={filtering || undefined}
          onClick={e => toggleMenu("filter", e.currentTarget)}
        >
          <Filter />
        </button>
        <button
          title="布局"
          aria-label="资产布局"
          aria-expanded={menu === "layout"}
          onClick={e => toggleMenu("layout", e.currentTarget)}
        >
          {list ? <List /> : <LayoutGrid />}
        </button>
      </div>
      {menu === "filter" && (
        <div ref={popover.panel} className="wb-manager-pop">
          <strong>{tab === "canvas" ? "节点类型" : "素材类型"}</strong>
          {Array.from(counts, ([v, n]) => (
            <label key={v}>
              <input
                type="checkbox"
                checked={kinds.includes(v)}
                onChange={() =>
                  setKinds((old) =>
                    old.includes(v) ? old.filter((x) => x !== v) : [...old, v],
                  )
                }
              />
              {v} {n}
            </label>
          ))}
          {tab === "canvas" && (
            <div className="wb-tags">
              {Object.entries(tagNames).map(([k, v]) => (
                <button
                  key={k}
                  className={"color-choice " + k}
                  aria-label={v}
                  title={v}
                  aria-pressed={color === k}
                  onClick={() => setColor(color === k ? "" : k)}
                />
              ))}
            </div>
          )}
          <button disabled={!filtering} onClick={clearFilters}>
            清除筛选
          </button>
        </div>
      )}
      {menu === "layout" && (
        <div ref={popover.panel} className="wb-manager-pop">
          <button
            onClick={() => {
              setList(true);
              popover.close();
            }}
          >
            <List />
            列表视图
          </button>
          <button
            onClick={() => {
              setList(false);
              popover.close();
            }}
          >
            <LayoutGrid />
            宫格视图
          </button>
          {tab === "canvas" && (
            <>
              <button
                onClick={() => {
                  setFolded([]);
                  popover.close();
                }}
              >
                展开全部编组
              </button>
              <button
                onClick={() => {
                  setFolded(
                    nodes.filter((n) => n.type === "group").map((n) => n.id),
                  );
                  popover.close();
                }}
              >
                收起全部编组
              </button>
            </>
          )}
        </div>
      )}
      <div className={"wb-manager-items " + (list ? "is-list" : "")} onScroll={dismissPreview}>
        {filtered.map((i) => (
          <article key={i.id} data-selected={picked.includes(i.id)} data-folder={i.type === "group" || undefined}>
            {i.type === "group" ? <div className="wb-asset-folder">
              <button aria-expanded={!folded.includes(i.id)} onClick={()=>setFolded(old=>old.includes(i.id) ? old.filter(id=>id!==i.id) : [...old,i.id])}>
                {folded.includes(i.id) ? <ChevronRight/> : <ChevronDown/>}<Folder/>{i.title}
              </button>
              {multi ? <button aria-label={"选择"+i.title} aria-pressed={picked.includes(i.id)} onClick={()=>toggle(i.id)}><CheckSquare/></button> : <button aria-label="在画布中定位" title="在画布中定位" onClick={()=>focus([i.id])}><LocateFixed/></button>}
            </div> : <button
              className="wb-asset-card"
              title={i.title}
              aria-label={i.title}
              aria-pressed={picked.includes(i.id)}
              onPointerEnter={e=>{if(e.pointerType==="mouse" && i.media && (i.type==="image"||i.type==="video"))previewCard(e.currentTarget,i.id)}}
              onPointerLeave={dismissPreview}
              onFocus={e=>{if(e.currentTarget.matches(":focus-visible") && i.media && (i.type==="image"||i.type==="video"))previewCard(e.currentTarget,i.id)}}
              onBlur={dismissPreview}
              onClick={() => toggle(i.id)}
              onDoubleClick={() => { if (tab === "all") insert([i.id]); }}
            >
              <span className="wb-manager-thumb">
                {i.media && i.type === "image" ? (
                  <img
                    loading="lazy"
                    alt=""
                    src={"/media/" + i.media + "?variant=thumb"}
                  />
                ) : i.media && i.type === "video" ? (
                  <VideoThumb mediaId={i.media} />
                ) : (
                  <KindIcon type={i.type} />
                )}
              </span>
              <span>{i.title}</span>
              {multi && picked.includes(i.id) && (
                <Check className="wb-card-check" />
              )}
            </button>}
            {renameId === i.id && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (label.trim()) rename(i.id, label.trim());
                  setRenameId("");
                }}
              >
                <input
                  autoFocus
                  aria-label="资产名称"
                  maxLength={80}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                />
                <button aria-label="保存名称">
                  <Check />
                </button>
              </form>
            )}
            <button
              className="wb-asset-more"
              aria-label={i.title + "的操作"}
              aria-expanded={menu === i.id}
              onClick={e => toggleMenu(i.id, e.currentTarget)}
            >
              <Ellipsis />
            </button>
            {menu === i.id && (
              <div ref={popover.panel} className="wb-manager-actions" role="menu">
                {tab === "all" ? (
                  <button
                    role="menuitem"
                    onClick={() => {
                      insert([i.id]);
                      setMenu("");
                    }}
                  >
                    添加到画布
                  </button>
                ) : (
                  <>
                    {actions
                      .filter(([a]) => a !== "delete")
                      .map(([a, v]) => (
                        <button
                          role="menuitem"
                          key={a}
                          disabled={
                            a === "reference" &&
                            ["group", "sticky", "plugin"].includes(i.type)
                          }
                          onClick={() => perform(a, [i.id])}
                        >
                          {v}
                        </button>
                      ))}
                    <button
                      role="menuitem"
                      onClick={() => {
                        setLabel(i.title);
                        setRenameId(i.id);
                        setMenu("");
                      }}
                    >
                      重命名
                    </button>
                    <button
                      role="menuitem"
                      onClick={() => perform("delete", [i.id])}
                    >
                      删除
                    </button>
                  </>
                )}
              </div>
            )}
          </article>
        ))}
      </div>
      {!filtered.length && (
        <p className="wb-manager-empty">
          {query || filtering ? "没有匹配的资产" : "暂无素材"}
          {filtering && <button onClick={clearFilters}>清除筛选</button>}
        </p>
      )}
      {picked.length > 0 && (multi || tab === "all") && (
        <footer>
          <span>已选 {picked.length} 项</span>
          {tab === "all" ? (
            <button onClick={() => insert(picked)}>添加到画布</button>
          ) : (
            <>
              <button onClick={() => focus(picked)}>定位</button>
              <button onClick={() => perform("chat", picked)}>
                添加到对话
              </button>
              <button onClick={() => perform("duplicate", picked)}>复制</button>
            </>
          )}
        </footer>
      )}
      <PanelWidthHandle
        className="wb-manager-split"
        label="资产管理宽度"
        value={width}
        change={setWidth}
        min={240}
        max={maxWidth}
      />
      {hover && preview && createPortal(<figure className="wb-asset-peek" aria-label="素材预览" style={{left:hover.x,top:hover.y}}>
        {preview.type==="video" ? <video src={"/media/"+preview.media} muted autoPlay loop playsInline/> : <img src={"/media/"+preview.media} alt=""/>}
        <figcaption>{preview.title}</figcaption>
      </figure>,hover.host)}
    </aside>
  );
}
