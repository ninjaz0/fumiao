"use client";

import { useEffect, useState } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { canvasLoginPath } from "../auth/return-path";
import { api, initializeWorkspace, setWorkspace, workspaceURL } from "./api";
import { CanvasWorkspace } from "./CanvasWorkspace";
import { takeUploadReport, type UploadReport } from "./upload-report";
import "./canvas-overrides.css";
import "./script-workspace.css";
import "./workbench/workbench.css";
import type { Project, Studio } from "./types";

export default function CanvasEditor({ loadingLogo }: { loadingLogo: string }) {
  const [loaded, setLoaded] = useState<{ project: Project; studio: Studio; uploadReport: UploadReport | null }>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    let active = true;
    setMounted(true);
    initializeWorkspace();
    const id = location.pathname.split("/")[2];
    async function load() {
      const project = await api<Project>("/api/canvases/" + id);
      if (!active) return;
      setWorkspace(project.workspace);
      const studio = await api<Studio>("/api/state");
      if (!active) return;
      setWorkspace(studio.workspace_id);
      const uploadReport = takeUploadReport(studio.me.id, studio.workspace_id, project);
      setLoaded({ project, studio, uploadReport });
    }
    void load().catch((error) => {
      if (!active) return;
      if (error.status === 401)
        location.replace(canvasLoginPath(location.pathname, new URLSearchParams(location.search)));
      else setError(error.message);
    });
    return () => {
      active = false;
    };
  }, [attempt]);

  return (
    <div id="canvas-root">
      {error ? (
        <main className="canvas-error">
          <h1>画布暂时无法打开</h1>
          <p>{error}</p>
          <button type="button" className="secondary" onClick={() => {
            setError("");
            setAttempt(value => value + 1);
          }}>重试</button>
          <a href={workspaceURL("/canvas")}>返回画布列表</a>
        </main>
      ) : loaded ? (
        <ReactFlowProvider>
          <CanvasWorkspace key={loaded.project.id} {...loaded} />
        </ReactFlowProvider>
      ) : (
        <div className="canvas-loading" role="status" aria-label="正在加载画布" aria-busy="true">
          <img
            src={mounted ? "/static/mark.svg" : loadingLogo}
            alt=""
            width={mounted ? undefined : 48}
            height={mounted ? undefined : 48}
          />
          <strong>{attempt ? "正在重试…" : "弗淼 AIGC"}</strong>
        </div>
      )}
    </div>
  );
}
