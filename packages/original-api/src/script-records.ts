import type { Actor } from "@fumiao/platform/platform.js";
import { one, type Sql } from "@fumiao/platform/db.js";
import { requireValue } from "@fumiao/platform/security.js";
import {
  MAX_SCRIPT_BYTES, SCRIPT_DOC_KINDS as docKinds, type ScriptDocKind,
  type ScriptDocumentDetail, type ScriptDocumentSummary, type ScriptEntryType,
} from "@fumiao/web-compat/script-documents.js";

export function validateScriptBody(body: string) {
  requireValue(!body.includes("\0"), 400, "文档正文不能包含空字符");
  requireValue(Buffer.byteLength(body, "utf8") <= MAX_SCRIPT_BYTES, 400, "单个剧本文档不能超过 512 KiB");
}

export function splitParent(path: string): { parent: string; name: string } {
  const idx = path.lastIndexOf("/");
  if (idx < 0) return { parent: "", name: path };
  return { parent: path.slice(0, idx), name: path.slice(idx + 1) };
}

export function formatScriptSummary(row: any, user: Actor): ScriptDocumentSummary {
  const path = String(row.path);
  const { parent, name } = splitParent(path);
  const body = String(row.body_md ?? "");
  const entryType = (
    row.entry_type === "directory" ? "directory" : "file"
  ) as ScriptEntryType;
  const lines =
    entryType === "directory"
      ? 0
      : body.length === 0
        ? 0
        : body.split("\n").length;
  const preview =
    entryType === "directory"
      ? ""
      : body
          .replace(/^#+\s*/gm, "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 100);
  return {
    id: String(row.public_id),
    path,
    name,
    parent_path: parent,
    entry_type: entryType,
    doc_kind: (docKinds.includes(row.doc_kind)
      ? row.doc_kind
      : "script") as ScriptDocKind,
    canvas_id: row.canvas_public_id ? String(row.canvas_public_id) : null,
    series_id: row.series_public_id ? String(row.series_public_id) : null,
    revision: Number(row.revision),
    char_count: [...body].length,
    line_count: lines,
    preview,
    updated: Math.floor(new Date(row.updated_at).getTime() / 1000),
    can_delete: row.owner_id === user.id || user.role === "admin",
  };
}

export function formatScriptDetail(row: any, user: Actor): ScriptDocumentDetail {
  return {
    ...formatScriptSummary(row, user),
    body_md: String(row.body_md ?? ""),
  };
}

export async function scriptByPublicId(
  sql: Sql,
  workspaceId: string,
  publicId: string,
  lock = false,
) {
  requireValue(!publicId.includes("\0"), 404, "剧本文档不存在或已删除");
  if (lock) {
    const locked = await one(
      sql,
      `SELECT id FROM workspace_script_documents
       WHERE workspace_id=$1 AND public_id=$2 AND NOT deleted FOR UPDATE`,
      [workspaceId, publicId],
    );
    requireValue(locked, 404, "剧本文档不存在或已删除");
  }
  const row = await one(
    sql,
    `SELECT d.*,
            c.public_id AS canvas_public_id,
            s.public_id AS series_public_id
       FROM workspace_script_documents d
       LEFT JOIN documents c ON c.id = d.canvas_project_id AND NOT c.deleted
       LEFT JOIN series s ON s.id = d.series_id AND NOT s.deleted
      WHERE d.workspace_id=$1 AND d.public_id=$2 AND NOT d.deleted`,
    [workspaceId, publicId],
  );
  requireValue(row, 404, "剧本文档不存在或已删除");
  return row;
}

export async function writeScriptBody(sql: Sql, user: Actor, row: Record<string, any>, body: string) {
  const updated = await one(sql,
    `UPDATE workspace_script_documents
        SET body_md=$2, last_editor=$3, revision=revision+1, updated_at=now()
      WHERE id=$1 RETURNING body_md, revision, updated_at`,
    [row.id, body, user.id],
  );
  return { ...row, body_md: updated.body_md, revision: Number(updated.revision), updated_at: updated.updated_at };
}
