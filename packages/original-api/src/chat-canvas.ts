import type { Actor, Platform } from "@fumiao/platform/platform.js";
import { one, type Sql } from "@fumiao/platform/db.js";
import { requireValue } from "@fumiao/platform/security.js";
import { directorRehearsal, stageDuration, validWorkbench, type StageFrame } from "@fumiao/web-compat/canvas-workbench.js";
import { directorBasis } from "@fumiao/web-compat/director.js";
import { OriginalLibrary } from "./library.js";
import type { ChatContextInput } from "./chat-draft.js";
import { canvasDocumentJson } from "./canvas-values.js";
/** Bind the user message and its references to the version the editor actually saw. */
export async function chatCanvasContext(
  p: Platform,
  sql: Sql,
  actor: Actor,
  workspace: string,
  input: ChatContextInput,
): Promise<Record<string, any>> {
  if (input === null) return {};
  requireValue(/^[a-f0-9]{32}$/.test(input.project), 404, "画布不存在或已删除");
  const row = await one(
    sql,
    "SELECT * FROM documents WHERE public_id=$1 AND kind='canvas' AND NOT deleted FOR SHARE",
    [input.project],
  );
  requireValue(row, 404, "画布不存在或已删除");
  await new OriginalLibrary(p).access(
    sql,
    actor,
    { kind: "asset", row },
    workspace,
  );
  requireValue(
    row.revision === input.expected_revision,
    409,
    "画布已被其他成员修改。你的修改已保留，请重新载入或下载本地副本。",
  );
  const native = await one(
    sql,
    "SELECT document FROM canvas_documents WHERE project_id=$1",
    [row.id],
  );
  const document = native
    ? canvasDocumentJson(native.document)
    : row.body?.legacyDocument;
  requireValue(
    document && Array.isArray(document.nodes),
    503,
    "原画布文档尚未完成迁移",
  );
  const hasRefs =
    Boolean(input.script_ids?.length) || Boolean(input.node_ids?.length);
  let resolvedNode: { id: string; title: string; text: string } | null = null;
  if (input.node || input.writeback) {
    const node = document.nodes.find((n: any) => n.id === input.node);
    if (input.writeback) {
      requireValue(
        node && ["text", "sticky"].includes(node.type),
        409,
        "这个文本节点已被删除或修改",
      );
    } else if (input.node) {
      requireValue(node, 409, "这个文本节点已被删除或修改");
      if (!hasRefs) {
        requireValue(
          ["text", "sticky"].includes(node.type),
          409,
          "这个文本节点已被删除或修改",
        );
      }
    }
    if (node && ["text", "sticky"].includes(node.type)) {
      if (!Object.hasOwn(node, "title") || !Object.hasOwn(node, "text"))
        throw new Error("Invalid original canvas node");
      resolvedNode = {
        id: node.id,
        title: node.title,
        text: node.text,
      };
    } else if (node) {
      resolvedNode = {
        id: String(node.id),
        title: String(node.title ?? ""),
        text: String(node.text || node.prompt || ""),
      };
    }
  }

  if (input.canvas_assistant || input.director_node) {
    requireValue(
      !("tokenId" in actor && actor.tokenId) && !input.writeback,
      403,
      "画布对话编辑需要用户会话",
    );
  }
  const selected = new Set(input.selected_node_ids ?? input.node_ids);
  const baseResult: Record<string, any> = {
    ...(input.canvas_assistant && !input.director_node && {
      canvas_assistant: true,
      expected_revision: row.revision,
      selected_nodes: document.nodes.map((node: {id: string}) => node.id).filter((id: string) => selected.has(id)),
    }),
    ...(row.body?.creativeTool && !input.director_node && { official_openai: true }),
    project: row.public_id,
    node: resolvedNode ? resolvedNode.id : "",
    title: resolvedNode ? resolvedNode.title : String(row.title ?? ""),
    text: resolvedNode ? resolvedNode.text : "",
    writeback: input.writeback,
  };

  if (input.director_node) {
    const director = document.nodes.find((node: { id: string }) => node.id === input.director_node);
    requireValue(director?.workbench?.kind === "director" &&
      validWorkbench(director.workbench, director.type), 409, "3D 导演台已移除或场景不可用");
    const stage = directorRehearsal(director.workbench)!;
    const frames = stage.frames ?? [];
    const routes = new Map<string, (StageFrame["actors"][number] & { time: number })[]>();
    for (const frame of frames) {
      for (const actor of frame.actors) {
        const keys = routes.get(actor.id) ?? [];
        keys.push({ ...actor, time: frame.time });
        routes.set(actor.id, keys);
      }
    }
    const routeBudget = Math.max(2, Math.floor(160 / Math.max(1, routes.size)));
    const yaw = (radians: number) => Math.round(radians * 180 / Math.PI);
    baseResult.node = director.id;
    baseResult.director_stage = {
      node: director.id,
      title: String(director.title ?? ""),
      basis: await directorBasis(stage),
      duration: stageDuration(stage),
      background: stage.background,
      ratio: stage.ratio,
      camera: { eye: stage.eye, target: stage.target, lens: stage.lens },
      cameras: stage.cameras ?? [],
      objects: stage.objects.map(({ id, name, kind, position, scale, rotation, pose, hidden, locked }) => {
        const keys = routes.get(id) ?? [];
        const sampled = keys.length <= routeBudget ? keys : Array.from({ length: routeBudget }, (_, index) =>
          keys[Math.round(index * (keys.length - 1) / (routeBudget - 1))]);
        return {
          id, name, kind, position, scale, yaw: yaw(rotation[1]), pose,
          hidden: hidden === true, locked: locked === true,
          ...(keys.length > sampled.length && { total_keys: keys.length }),
          ...(sampled.length && { route: sampled.map((key) => ({
            time: key.time, position: key.position, yaw: yaw(key.rotation[1]), pose: key.pose,
          })) }),
        };
      }),
      camera_keys: frames.filter(({ camera }) => camera !== false).map(({ time, eye, target, lens }) => ({ time, eye, target, lens })),
    };
  }

  if (["describe","pose"].includes(row.body?.creativeTool?.id) && input.canvas_assistant && !input.director_node &&
      (selected.has("source-1-1") || selected.has("tool-frames"))) {
    const frames = document.nodes.find((n: {id:string}) => n.id === "tool-frames");
    const source = frames ?? document.nodes.find((n: {id:string}) => n.id === "source-1-1");
    requireValue(source?.type === "image" && source.media_id, 409, "请重新选择参考图或采样原视频");
    const asset = await one(sql, "SELECT * FROM assets WHERE public_id=$1 AND workspace_id=$2 AND state='ready' AND mime LIKE 'image/%' FOR SHARE", [source.media_id,workspace]);
    requireValue(asset, 404, "参考画面不存在或无权访问");
    await new OriginalLibrary(p).access(sql,actor,{kind:"asset",row:asset},workspace);
    baseResult.visual_asset = asset.public_id;
  }

  if (hasRefs) {
    const TOTAL_REF_BUDGET = 12000;
    const candidates: {
      kind: "script" | "node";
      label: string;
      rawContent: string;
    }[] = [];
    const omitted_references: string[] = [];

    if (input.script_ids?.length) {
      const uniqueIds = [...new Set(input.script_ids.filter(Boolean))].slice(
        0,
        6,
      );
      if (uniqueIds.length) {
        const { rows: scriptRows } = await sql.query(
          `SELECT public_id, path, body_md
             FROM workspace_script_documents
            WHERE workspace_id=$1
              AND public_id = ANY($2::text[])
              AND entry_type='file'
              AND NOT deleted`,
          [workspace, uniqueIds],
        );
        const byPublicId = new Map(
          scriptRows.map((r: any) => [String(r.public_id), r]),
        );
        for (const sid of uniqueIds) {
          const sRow = byPublicId.get(sid);
          if (!sRow) {
            omitted_references.push(`剧本(${sid})：不存在或无权访问`);
            continue;
          }
          const rawContent = String(sRow.body_md ?? "");
          if (!rawContent) {
            omitted_references.push(`剧本「${String(sRow.path)}」：内容为空`);
            continue;
          }
          candidates.push({
            kind: "script",
            label: String(sRow.path),
            rawContent,
          });
        }
      }
    }

    if (input.node_ids?.length) {
      const uniqueNodeIds = [...new Set(input.node_ids.filter(Boolean))].slice(
        0,
        6,
      );
      for (const nid of uniqueNodeIds) {
        const targetNode = document.nodes.find((n: any) => n.id === nid);
        if (!targetNode) {
          omitted_references.push(`节点(${nid})：已从画布移除`);
          continue;
        }
        const rawContent = String(
          targetNode.text || targetNode.prompt || "",
        );
        if (!rawContent) {
          omitted_references.push(
            `节点「${String(targetNode.title || targetNode.id)}」：内容为空`,
          );
          continue;
        }
        candidates.push({
          kind: "node",
          label: String(targetNode.title || targetNode.id),
          rawContent,
        });
      }
    }

    // Two-pass water-filling budget allocation so explicit @ nodes are NEVER starved by long @ scripts
    if (candidates.length > 0) {
      const allocations = new Array<number>(candidates.length).fill(0);
      const settled = new Array<boolean>(candidates.length).fill(false);
      let remainingBudget = TOTAL_REF_BUDGET;
      let unsettledCount = candidates.length;

      while (unsettledCount > 0 && remainingBudget > 0) {
        const fairShare = Math.max(
          1,
          Math.floor(remainingBudget / unsettledCount),
        );
        let anyShortSettled = false;
        for (let i = 0; i < candidates.length; i++) {
          if (settled[i]) continue;
          const len = candidates[i].rawContent.length;
          if (len <= fairShare) {
            allocations[i] = len;
            settled[i] = true;
            remainingBudget -= len;
            unsettledCount--;
            anyShortSettled = true;
          }
        }
        if (!anyShortSettled) {
          for (let i = 0; i < candidates.length; i++) {
            if (settled[i]) continue;
            const share = Math.max(
              1,
              Math.floor(remainingBudget / unsettledCount),
            );
            allocations[i] = share;
            settled[i] = true;
            remainingBudget -= share;
            unsettledCount--;
          }
          break;
        }
      }

      const references = candidates.map((c, idx) => {
        const limit = allocations[idx];
        const truncated = c.rawContent.length > limit;
        return {
          kind: c.kind,
          label: c.label,
          content: c.rawContent.slice(0, limit),
          truncated,
          total_chars: c.rawContent.length,
        };
      });
      baseResult.references = references;
    }

    if (omitted_references.length > 0) {
      baseResult.omitted_references = omitted_references;
    }
  }

  return baseResult;
}
