import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Download,
  Favorite,
  MediaImage,
  ReferenceMedia,
  VideoCardPreview,
  useCardClasses,
  useHoverVideo,
} from "./AssetMedia";
import { JobCard, kindLabel } from "./History";
import { Icon } from "./Icon";
import {
  assetDownloadFilename,
  type Asset,
  type Job,
  type StudioState,
} from "./state";
import { MAX_ASSET_SELECTION } from "@fumiao/original-api/asset-limits";
import { groupHistoryJobs } from "./library-history";
import { assetSelectionScope, selectAllAssets } from "./library-selection";
import { formatCardDuration } from "./media-metadata";

export type LibraryTab = "videos" | "images" | "audio";
export type LibraryScope = "history" | "favorites";
export type LibraryFilter = { tab: LibraryTab; scope: LibraryScope };

const jobKind = { videos: "video", images: "image", audio: "audio" } as const;
const uploadKind = {
  videos: "ref_video",
  images: "ref",
  audio: "ref_audio",
} as const;
const filters = [
  ["videos", "视频"],
  ["images", "图片"],
  ["audio", "语音"],
] as const;

/**
 * The tab that holds the newest work, whether a job or an upload made it.
 * A tie goes to the first one seen (jobs, then uploads, each newest first);
 * an upload without a time (from an older server) never outranks a job.
 */
function newestTab(state: StudioState): LibraryTab {
  const results = new Set(state.jobs.map((job) => job.result));
  let newest: { tab: LibraryTab; created: number } | undefined;
  const consider = (tab: LibraryTab | undefined, created: number) => {
    if (tab && (!newest || created > newest.created)) newest = { tab, created };
  };
  for (const job of state.jobs)
    consider(filters.find(([tab]) => jobKind[tab] === job.kind)?.[0], job.created);
  for (const asset of state.assets)
    if (!results.has(asset.id))
      consider(
        filters.find(([tab]) => uploadKind[tab] === (asset.kind || "ref"))?.[0],
        asset.created ?? Number.NEGATIVE_INFINITY,
      );
  return newest?.tab ?? "videos";
}
const scopes = [
  ["history", "生成历史"],
  ["favorites", "收藏夹"],
] as const;

function moveFilterFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const tabs = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  );
  const index = tabs.findIndex((tab) => tab === event.target);
  if (index < 0) return;
  const count = tabs.length;
  const next = {
    ArrowLeft: (index + count - 1) % count,
    ArrowRight: (index + 1) % count,
    Home: 0,
    End: count - 1,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  if (next === index) return;
  tabs[next].focus();
  tabs[next].click();
}

export function isOwner(state: StudioState, item: { owner: number }) {
  return state.me.role === "admin" || item.owner === state.me.id;
}
export function canSelect(job: Job) {
  return job.status !== "queued" && job.status !== "running";
}
export function useLibrary(
  state: StudioState | null,
  notify: (message: string) => void,
  pendingFavorites: ReadonlyMap<string, boolean>,
) {
  const [filter, setFilter] = useState<LibraryFilter>({
    tab: "videos",
    scope: "history",
  });
  const [selecting, setSelecting] = useState(false);
  const preferenceKey = state && `${state.me.id}/${state.workspace_id}`;
  const preference = useRef<Partial<LibraryFilter> & { key: string | null }>({ key: null });
  const [selected, setSelected] = useState<string[]>([]);
  const selectionSession = useRef(0);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [downloading, setDownloading] = useState(false);
  const { records, visibleJobs, visibleAssets, visible } = useMemo(() => {
    const jobs = state?.jobs ?? [];
    const assets = state?.assets ?? [];
    const favorites = state?.favorites ?? [];
    const results = new Set(jobs.map((job) => job.result));
    const matches = (key: string) =>
      filter.scope === "history" || favorites.includes(key);
    const visibleJobs = jobs.filter(
      (job) => job.kind === jobKind[filter.tab] && matches("job:" + job.id),
    );
    const visibleAssets = assets.filter(
      (asset) =>
        !results.has(asset.id) &&
        (asset.kind || "ref") === uploadKind[filter.tab] &&
        matches("asset:" + asset.id),
    );
    const records = new Map([
      ...jobs.filter(canSelect).map(
        (job) =>
          [
            "job:" + job.id,
            {
              owner: job.owner,
              downloadable: job.status === "done" && !!job.result,
            },
          ] as const,
      ),
      ...assets.map(
        (asset) =>
          [
            "asset:" + asset.id,
            { owner: asset.owner, downloadable: true },
          ] as const,
      ),
    ]);
    const visible = [
      ...visibleJobs.filter(canSelect).map((job) => "job:" + job.id),
      ...visibleAssets.map((asset) => "asset:" + asset.id),
    ];
    return { records, visibleJobs, visibleAssets, visible };
  }, [state, filter]);
  const favorites = state?.favorites ?? [];
  const visibleKeys = useMemo(() => new Set(visible), [visible]);
  const existingKeys = (ids: string[]) => ids.filter((id) => records.has(id));
  const retained = existingKeys(selected);
  const keys = filter.scope === "favorites" && pendingFavorites.size
    ? retained.filter((key) => pendingFavorites.get(key) !== false)
    : retained;
  const { count, capacity, all } = assetSelectionScope(retained, visible);
  const selectionNote = keys.length > count ? `其中 ${keys.length - count} 项不在当前视图` : "";
  const pendingCount = retained.length - keys.length;
  const limitMessage = `一次最多选择 ${MAX_ASSET_SELECTION} 项`;
  const pendingLimit = `${limitMessage}，其中 ${pendingCount} 项正在更新收藏`;

  useEffect(() => {
    setSelected((current) => {
      const available = current.filter((key) => records.has(key));
      return available.length === current.length ? current : available;
    });
  }, [records]);

  function reset() {
    selectionSession.current++;
    setSelecting(false);
    setSelected([]);
  }
  function choose(next: LibraryFilter, options: { highlight?: number; remember?: keyof LibraryFilter } = {}) {
    if (options.remember) {
      const previous = preference.current.key === preferenceKey ? preference.current : {};
      preference.current = { ...previous, key: preferenceKey, [options.remember]: next[options.remember] };
      if (filter.scope === next.scope && filter.tab === next.tab) return;
    }
    reset();
    setFilter(next);
    setHighlight(options.highlight ?? null);
  }
  function toggle(key: string) {
    if (!visibleKeys.has(key) || downloading) return;
    if (!retained.includes(key) && retained.length >= MAX_ASSET_SELECTION) {
      notify(pendingCount ? pendingLimit : limitMessage);
      return;
    }
    setSelecting(true);
    setSelected((current) => {
      const ids = existingKeys(current);
      return ids.includes(key) ? ids.filter((id) => id !== key) : [...ids, key].slice(0, MAX_ASSET_SELECTION);
    });
  }
  function selectAll() {
    if (!all && new Set([...retained, ...visible]).size > MAX_ASSET_SELECTION)
      notify(pendingCount ? pendingLimit : `${limitMessage}，已选中 ${MAX_ASSET_SELECTION} 项`);
    setSelected((current) => selectAllAssets(existingKeys(current), visible));
  }

  return {
    filter,
    choose,
    arrive: () => {
      if (!state) return;
      const saved = preference.current.key === preferenceKey ? preference.current : null;
      choose({ tab: saved?.tab ?? newestTab(state), scope: saved?.scope ?? "history" });
    },
    selecting,
    start: () => setSelecting(true),
    reset,
    toggle,
    keys,
    visibleJobs,
    visibleAssets,
    highlight,
    clearHighlight: () => setHighlight(null),
    count,
    selectionNote,
    all,
    selectAll,
    hasVisible: !!visible.length,
    canToggleVisible: capacity > 0 || count > 0,
    allSaved: keys.length > 0 && keys.every((key) => favorites.includes(key)),
    downloadable:
      keys.length > 0 && keys.every((key) => records.get(key)?.downloadable),
    removable:
      !!state &&
      keys.length > 0 &&
      keys.every((key) => isOwner(state, records.get(key)!)),
    downloading,
    setDownloading,
    deselectOnSuccess(removed: string[]) {
      const session = selectionSession.current;
      const targets = new Set(removed.filter((key) => selected.includes(key)));
      return () => {
        if (session === selectionSession.current && targets.size)
          setSelected((current) => current.filter((key) => !targets.has(key)));
      };
    },
  };
}

type ReferencePicking = { ids: Set<string>; finish: () => void };
type LibraryActions = {
  favorite: (key: string, saved: boolean) => void;
  edit: (id: number) => void;
  job: (id: number) => void;
  image: (id: string) => void;
  preview: (id: string, button: HTMLButtonElement, manage?: boolean) => void;
  use: (id: string) => void;
  remove: (id: string, button: HTMLButtonElement) => void;
  batchFavorite: () => void;
  batchDownload: () => void;
  batchDelete: () => void;
  filter: (next: LibraryFilter, field: keyof LibraryFilter) => void;
};

export function Library({
  pluginButtons,
  importButton,
  library,
  state,
  composer,
  referencePicking,
  actions,
}: {
  pluginButtons?: ReactNode;
  importButton?: ReactNode;
  library: ReturnType<typeof useLibrary>;
  state: StudioState;
  composer: ReactNode;
  referencePicking: ReferencePicking | null;
  actions: LibraryActions;
}) {
  const { filter, keys, selecting, visibleJobs, visibleAssets, downloading } =
    library;
  const surface = useRef<HTMLDivElement>(null);
  const floating = useRef<HTMLDivElement>(null);
  const wasSelecting = useRef(selecting);
  useLayoutEffect(() => {
    if (wasSelecting.current === selecting) return;
    wasSelecting.current = selecting;
    if (document.activeElement !== document.body) return;
    const target = surface.current?.querySelector<HTMLElement>(
      selecting ? '[data-act="select-all"]' : '[data-act="start-select"]',
    ) ?? surface.current?.querySelector<HTMLElement>('.asset-filter [aria-selected="true"]');
    target?.focus({ preventScroll: true });
  }, [selecting]);
  useLayoutEffect(() => {
    const node = surface.current!;
    const holder = floating.current!;
    // A full redraw measures the composer before selection hides it again.
    if (holder.hidden) {
      holder.hidden = false;
      const height = Math.ceil(
        holder.lastElementChild!.getBoundingClientRect().height,
      );
      node
        .closest<HTMLElement>(".shell")
        ?.style.setProperty("--composer-height", height + "px");
      holder.hidden = true;
    }
  }, [filter]);
  const images = filter.tab === "images";
  const groups = groupHistoryJobs(
    referencePicking
      ? visibleJobs.filter(
          (job) =>
            job.status === "done" &&
            state.assets.some(
              (asset) =>
                asset.id === job.result && (!asset.kind || asset.kind === "ref"),
            ),
        )
      : visibleJobs,
  );

  function checkbox(key: string, label: string) {
    if (referencePicking)
      return (
        <span className="reference-pick-check" aria-hidden="true">
          <Icon name="check" />
        </span>
      );
    return (
      <button
        className="asset-checkbox"
        hidden={!selecting}
        role="checkbox"
        aria-checked={keys.includes(key)}
        aria-label={"选择" + label}
        data-act="select-asset"
        data-key={key}
        onClick={() => library.toggle(key)}
      >
        <Icon name="check" />
      </button>
    );
  }

  return (
    <>
      <div
        className={`assets-view ${selecting ? "is-selecting" : ""} ${referencePicking ? "is-picking-reference" : ""}`}
        ref={surface}
      >
        {!referencePicking && (
          <header className="fm-page-head library-head">
            <div>
              <h1>资产</h1>
              <p>当前空间生成和上传的全部作品与素材。</p>
            </div>
          </header>
        )}
        <div className="asset-top">
          <div
            className="library-scopes"
            role="tablist"
            aria-label="资产视图"
            onKeyDown={moveFilterFocus}
          >
            {scopes.map(([scope, label]) => (
              <button
                key={scope}
                className={`top-tab ${filter.scope === scope ? "selected" : ""}`}
                role="tab"
                aria-selected={filter.scope === scope}
                tabIndex={filter.scope === scope ? 0 : -1}
                data-act="library-scope"
                data-value={scope}
                onClick={() => actions.filter({ ...filter, scope }, "scope")}
              >
                {label}
              </button>
            ))}
          </div>
          <div id="selection-toolbar">
            {referencePicking ? (
              <div className="reference-pick-toolbar">
                <span className="fm-number" role="status">{`已添加 ${referencePicking.ids.size} 张图片`}</span>
                <button
                  className="primary"
                  data-act="finish-reference-picking"
                  onClick={referencePicking.finish}
                >
                  完成选择
                </button>
              </div>
            ) : selecting ? (
              <div className="bulk-toolbar" role="group" aria-label="批量操作">
                <button
                  className="select-all"
                  role="checkbox"
                  aria-label="全选当前分类"
                  aria-checked={
                    library.all ? true : library.count ? "mixed" : false
                  }
                  data-act="select-all"
                  disabled={!library.canToggleVisible || downloading}
                  onClick={library.selectAll}
                >
                  <span>{library.count > 0 && <Icon name="check" />}</span>全选
                </button>
                <span aria-live="polite">
                  <span className="selection-count fm-number">已选择 {keys.length} 项内容</span>
                  {library.selectionNote && <>，<span className="selection-scope-note">{library.selectionNote}</span></>}
                </span>
                <div className="bulk-actions">
                  {pluginButtons}
                  <button
                    data-act="batch-delete"
                    disabled={!library.removable || downloading}
                    title={
                      keys.length && !library.removable
                        ? "只能删除自己的已结束任务和素材"
                        : "删除"
                    }
                    onClick={actions.batchDelete}
                  >
                    <Icon name="trash" />
                    删除
                  </button>
                  <button
                    data-act="batch-download"
                    aria-busy={downloading}
                    disabled={!library.downloadable || downloading}
                    onClick={actions.batchDownload}
                  >
                    <Icon name="download" />
                    {downloading ? "正在准备下载…" : "下载"}
                  </button>
                  <button
                    data-act="batch-favorite"
                    disabled={!library.downloadable || downloading}
                    onClick={actions.batchFavorite}
                  >
                    <Icon name="star" />
                    {library.allSaved ? "取消收藏" : "收藏"}
                  </button>
                </div>
                <button
                  className="cancel-select"
                  data-act="cancel-select"
                  disabled={downloading}
                  onClick={library.reset}
                >
                  <Icon name="close" />
                  取消选择
                </button>
              </div>
            ) : (
              <>
                {importButton}
                {/* Nothing to pick in this view yet, so no 多选. */}
                {library.hasVisible && (
                  <button
                    className="secondary"
                    data-act="start-select"
                    onClick={library.start}
                  >
                    <Icon name="check" />
                    多选
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        <div
          className="asset-filter"
          role="tablist"
          aria-label="资产类型"
          onKeyDown={moveFilterFocus}
        >
          {filters
            .filter(([tab]) => !referencePicking || tab === "images")
            .map(([tab, label]) => (
              <button
                key={tab}
                role="tab"
                aria-selected={filter.tab === tab}
                tabIndex={filter.tab === tab ? 0 : -1}
                data-tab={tab}
                onClick={() => actions.filter({ ...filter, tab }, "tab")}
              >
                {label}
              </button>
            ))}
        </div>
        <div
          id="library-grid"
          key={`${filter.scope}:${filter.tab}`}
        >
          {!groups.length && !visibleAssets.length && (
              <div className="empty-state fm-empty">
                <Icon name={filter.scope === "favorites" ? "star" : "library"} />
                {filter.scope === "favorites"
                  ? "还没有收藏。在作品上点星标，就会收在这里"
                  : `生成或上传的${filters.find(([tab]) => tab === filter.tab)?.[1] ?? "作品"}会出现在这里`}
              </div>
            )}
          {groups.map(({ key, label, jobs }) => (
            <JobGroup
              key={key}
              date={label}
              jobs={jobs}
              state={state}
              checkbox={checkbox}
              library={library}
              referencePicking={referencePicking}
              actions={actions}
            />
          ))}
          {visibleAssets.length > 0 && (
            <>
              <h2 className="asset-date">
                {images
                  ? "上传图片"
                  : filter.tab === "videos"
                    ? "上传视频"
                    : "上传音频"}
              </h2>
              <div className="asset-grid">
                {visibleAssets.map((asset) => (
                  <UploadCard
                    key={asset.id}
                    asset={asset}
                    images={images}
                    state={state}
                    library={library}
                    referencePicking={referencePicking}
                    checkbox={checkbox}
                    actions={actions}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
      <div
        id="asset-composer"
        className={`floating-composer${referencePicking ? "" : " mobile-asset-composer"}`}
        hidden={selecting}
        ref={floating}
      >
        <div id="asset-composer-panel">{composer}</div>
      </div>
    </>
  );
}

function UploadCard({
  asset,
  images,
  state,
  library,
  referencePicking,
  checkbox,
  actions,
}: {
  asset: Asset;
  images: boolean;
  state: StudioState;
  library: ReturnType<typeof useLibrary>;
  referencePicking: ReferencePicking | null;
  checkbox: (key: string, label: string) => ReactNode;
  actions: LibraryActions;
}) {
  const key = "asset:" + asset.id;
  const saved = state.favorites.includes(key);
  const { selecting } = library;
  const referenceAdded = referencePicking?.ids.has(asset.id);
  const { active, ...hoverVideo } = useHoverVideo(
    asset.kind === "ref_video" && !selecting && !referencePicking,
  );
  const classes = useCardClasses(
    saved,
    library.keys.includes(key),
    false,
    !images,
    referenceAdded,
  );
  return (
    <article {...classes} data-asset-key={key}>
      {checkbox(key, images ? "图片 " + asset.id.slice(0, 6) : "参考素材")}
      <button
        className="asset-preview"
        data-act={images ? "image-detail" : "h3-preview"}
        data-key={asset.id}
        aria-label={
          referencePicking
            ? referenceAdded
              ? "已添加为参考图片"
              : "添加为参考图片"
            : selecting
              ? images
                ? "选择图片 " + asset.id.slice(0, 6)
                : "选择参考素材"
              : images
                ? "预览图片"
                : "预览参考素材"
        }
        aria-pressed={referencePicking ? referenceAdded : selecting ? library.keys.includes(key) : undefined}
        onClick={(event) => {
          if (referencePicking) actions.use(asset.id);
          else if (selecting) library.toggle(key);
          else if (!images) actions.preview(asset.id, event.currentTarget, true);
          else actions.image(asset.id);
        }}
        {...hoverVideo}
      >
        {images ? (
          <MediaImage
            loading="lazy"
            id={asset.id}
            variant="thumb"
            alt="参考图片"
          />
        ) : (
          <>
            {asset.kind === "ref_video" ? (
              <VideoCardPreview id={asset.id} active={active} />
            ) : (
              <ReferenceMedia id={asset.id} kind={asset.kind} />
            )}
            <span className="asset-duration">
              {formatCardDuration(asset.seconds)}
            </span>
          </>
        )}
      </button>
      <div
        className="asset-actions"
        style={
          !images && selecting ? { display: "flex", opacity: 1 } : undefined
        }
      >
        {!images && (
          <button
            type="button"
            data-act="h3-preview"
            data-key={asset.id}
            title="预览"
            aria-label="预览参考素材"
            style={selecting ? { display: "grid" } : undefined}
            onClick={(event) =>
              actions.preview(asset.id, event.currentTarget, !selecting)
            }
          >
            <Icon name="play" />
          </button>
        )}
        {!selecting && (
          <>
            <button
              data-act="use"
              data-key={asset.id}
              title={images ? "用作参考图" : "用作参考"}
              onClick={() => actions.use(asset.id)}
            >
              <Icon name="plus" />
            </button>
            <Download id={asset.id} filename={assetDownloadFilename(asset)} />
            <Favorite id={key} saved={saved} change={actions.favorite} />
            {!images && isOwner(state, asset) && (
              <button
                type="button"
                data-act="delete-asset"
                data-key={asset.id}
                title="删除"
                aria-label="删除"
                onClick={(event) =>
                  actions.remove(asset.id, event.currentTarget)
                }
              >
                <Icon name="trash" />
              </button>
            )}
          </>
        )}
      </div>
    </article>
  );
}

function JobGroup({
  date,
  jobs,
  state,
  checkbox,
  library,
  referencePicking,
  actions,
}: {
  date: string;
  jobs: Job[];
  state: StudioState;
  checkbox: (key: string, label: string) => ReactNode;
  library: ReturnType<typeof useLibrary>;
  referencePicking: ReferencePicking | null;
  actions: {
    use: (id: string) => void;
    favorite: (key: string, saved: boolean) => void;
    edit: (id: number) => void;
    job: (id: number) => void;
  };
}) {
  return (
    <>
      <h2 className="asset-date">{date}</h2>
      <div className="asset-grid">
        {jobs.map((job) => {
          const key = "job:" + job.id;
          return (
            <JobCard
              key={job.id}
              job={job}
              state={state}
              selecting={library.selecting}
              selected={library.keys.includes(key)}
              selection={
                canSelect(job) && checkbox(key, kindLabel(job) + " #" + job.id)
              }
              highlight={library.highlight === job.id}
              referenceAdded={referencePicking?.ids.has(job.result!)}
              favorite={actions.favorite}
              edit={actions.edit}
              detail={
                referencePicking
                  ? () => actions.use(job.result!)
                  : library.selecting
                    ? () => library.toggle(key)
                    : actions.job
              }
            />
          );
        })}
      </div>
    </>
  );
}
