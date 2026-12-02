import { canvasNodeLimit, canvasEdgeLimit } from "@fumiao/plugin-sdk/canvas-limits";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "../workspace-api";
import { api } from "./api";
import { scriptApi, type WorkspaceCanvasSummary } from "./script-api";
import { boundsOf, type cloneSelection } from "./selection";
import type { Project } from "./types";

export function SaveSelection({
  current,
  selection,
  saved,
}: {
  current: string;
  selection: ReturnType<typeof cloneSelection>;
  saved: (title: string) => void;
}) {
  const [projects, setProjects] = useState<WorkspaceCanvasSummary[]>([]);
  const [target, setTarget] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    void scriptApi
      .listCanvases()
      .then(({ projects: items }) => {
        if (live) setProjects(items.filter((p) => p.id !== current));
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [current, attempt]);
  const choices = projects.filter((p) =>
    p.title.toLowerCase().includes(search.trim().toLowerCase()),
  );
  async function save() {
    if (submitting.current || !choices.some((p) => p.id === target)) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const project = await api<Project>(`/api/canvases/${target}`);
      const document = project.document;
      const existing = new Set(document.nodes.map((n) => n.id));
      if (selection.nodes.every((n) => existing.has(n.id))) {
        saved(project.title);
        return;
      }
      if (selection.nodes.some((n) => existing.has(n.id)))
        throw new Error("已保存的节点在目标画布中发生变更，请重新选择节点");
      if (document.nodes.length + selection.nodes.length > canvasNodeLimit)
        throw new Error(`目标画布最多容纳 ${canvasNodeLimit} 个节点`);
      if (document.edges.length + selection.edges.length > canvasEdgeLimit)
        throw new Error(`目标画布最多容纳 ${canvasEdgeLimit} 条连线`);
      const from = boundsOf(selection.nodes);
      const to = document.nodes.length ? boundsOf(document.nodes) : null;
      const dx = to ? to.x + to.width + 96 - from.x : 0;
      const dy = to ? to.y - from.y : 0;
      const nodes = selection.nodes.map((n) => ({
        ...n,
        x: n.x + dx,
        y: n.y + dy,
      }));
      await api(
        `/api/canvases/${target}/document`,
        {
          title: project.title,
          expected_revision: project.revision,
          document: {
            ...document,
            nodes: [...document.nodes, ...nodes],
            edges: [...document.edges, ...selection.edges],
          },
        },
        "PUT",
      );
      saved(project.title);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 409
          ? "目标画布已被编辑。再次保存会基于最新版本添加节点。"
          : (e as Error).message,
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="wb-transfer">
      <input
        type="search"
        aria-label="搜索目标画布"
        placeholder="搜索画布"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="wb-transfer-list" role="radiogroup" aria-label="目标画布">
        {choices.map((p) => (
          <label key={p.id}>
            <input
              type="radio"
              name="canvas-target"
              disabled={busy}
              checked={target === p.id}
              onChange={() => setTarget(p.id)}
            />
            {p.title}
          </label>
        ))}
        {loading && <p role="status">正在读取工作区画布…</p>}
        {!loading && !error && !choices.length && (
          <p>{search ? "没有匹配的画布" : "当前工作区没有其他画布"}</p>
        )}
      </div>
      {error && (
        <p role="alert">
          {error}{" "}
          {!projects.length && (
            <button onClick={() => setAttempt((n) => n + 1)}>重新读取</button>
          )}
        </p>
      )}
      <button
        className="primary"
        disabled={busy || !choices.some((p) => p.id === target)}
        onClick={() => void save()}
      >
        {busy ? "正在保存…" : "保存"}
      </button>
    </div>
  );
}
