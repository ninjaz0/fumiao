import type {
  ScriptDocKind, ScriptDocumentDetail, ScriptDocumentSummary, ScriptEntryType,
  ScriptSearchCanvasResult, ScriptSearchFileResult,
} from "@fumiao/web-compat/script-documents.js";
import { api } from "./api";

export type WorkspaceCanvasSummary = {
  id: string;
  title: string;
  count: number;
  updated: number;
};

export const scriptApi = {
  list: () => api<{ items: ScriptDocumentSummary[] }>("/api/workspace/scripts"),

  get: (id: string) =>
    api<ScriptDocumentDetail>(`/api/workspace/scripts/${encodeURIComponent(id)}`),

  create: (body: {
    path: string;
    entry_type?: ScriptEntryType;
    doc_kind?: ScriptDocKind;
    body_md?: string;
    template?: "blank" | ScriptDocKind | null;
    canvas_id?: string | null;
    series_id?: string | null;
  }) => api<ScriptDocumentDetail>("/api/workspace/scripts", body, "POST"),

  createSuite: (body: {
    folder?: string;
    project_title: string;
    canvas_id?: string | null;
    series_id?: string | null;
  }) =>
    api<{ created: ScriptDocumentSummary[] }>(
      "/api/workspace/scripts/suite",
      body,
      "POST",
    ),

  update: (
    id: string,
    body: {
      expected_revision: number;
      path?: string;
      doc_kind?: ScriptDocKind;
      body_md?: string;
      canvas_id?: string | null;
      series_id?: string | null;
    },
  ) =>
    api<ScriptDocumentDetail>(
      `/api/workspace/scripts/${encodeURIComponent(id)}`,
      body,
      "PUT",
    ),

  remove: (
    id: string,
    recursive = false,
    guards?: {
      expectedRevision?: number;
      expectedDescendants?: number;
      expectedRevisionSum?: number;
      expectedDescendantSig?: string;
    },
  ) => {
    const sp = new URLSearchParams();
    if (recursive) sp.set("recursive", "true");
    if (guards?.expectedRevision !== undefined) {
      sp.set("expected_revision", String(guards.expectedRevision));
    }
    if (guards?.expectedDescendants !== undefined) {
      sp.set("expected_descendants", String(guards.expectedDescendants));
    }
    if (guards?.expectedRevisionSum !== undefined) {
      sp.set("expected_revision_sum", String(guards.expectedRevisionSum));
    }
    if (guards?.expectedDescendantSig) {
      sp.set("expected_descendant_sig", guards.expectedDescendantSig);
    }
    const qs = sp.toString();
    return api<{ ok: boolean }>(
      `/api/workspace/scripts/${encodeURIComponent(id)}${qs ? `?${qs}` : ""}`,
      undefined,
      "DELETE",
    );
  },

  search: (query: string, caseSensitive = false) =>
    api<{
      scanned_files: number;
      total_files?: number;
      scanned_canvases?: number;
      total_canvases?: number;
      total_matches: number;
      truncated?: boolean;
      files: ScriptSearchFileResult[];
      canvases?: ScriptSearchCanvasResult[];
    }>(
      "/api/workspace/scripts/search",
      { query, case_sensitive: caseSensitive },
      "POST",
    ),

  replace: (
    replacements: {
      id: string;
      expected_revision: number;
      expected_text: string;
      next_text: string;
    }[],
    canvasReplacements: {
      canvas_id: string;
      expected_revision: number;
      nodes: {
        node_id: string;
        expected_text: string;
        next_text: string;
      }[];
    }[] = [],
  ) =>
    api<{
      results: {
        id: string;
        saved: boolean;
        revision?: number;
        error?: string;
      }[];
      canvas_results?: {
        canvas_id: string;
        saved: boolean;
        revision?: number;
        error?: string;
      }[];
    }>(
      "/api/workspace/scripts/replace",
      {
        replacements,
        ...(canvasReplacements.length
          ? { canvas_replacements: canvasReplacements }
          : {}),
      },
      "POST",
    ),

  listCanvases: () =>
    api<{ projects: WorkspaceCanvasSummary[] }>("/api/canvases"),
};
