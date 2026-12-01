import { ChatReplyError, type ChatMessage } from "@fumiao/plugin-sdk/chat.js";
import type { ChatTool } from "@fumiao/plugin-sdk/chat-tools.js";
import { StudioCatalog } from "@fumiao/platform/catalog.js";
import { one, type Sql } from "@fumiao/platform/db.js";
import { DomainError, hash, requireValue } from "@fumiao/platform/security.js";
import { uuid5 } from "@fumiao/platform/uuid.js";
import {
  canvasActions,
  type CanvasAssistantAction,
} from "@fumiao/web-compat/canvas-assistant.js";
import { OriginalCanvases, canvasConflict } from "./canvases.js";
import { parseCanvasDocument } from "./canvas-draft.js";
import { canvasDocumentJson, canvasText } from "./canvas-values.js";
import type { ChatExecution } from "./chat-execution.js";
import type { FrozenTool } from "./chat-tools.js";
import type { OriginalActor } from "./identity.js";
import { applyCanvasProposalOps } from "./proposals.js";

type Parameters = ChatTool["parameters"];
export type CanvasTool =
  "read_canvas_graph" | "edit_canvas" | "generate_canvas_video";

export async function canvasRetryActions(sql: Sql, chat: string, userMessage: string) {
  const { rows } = await sql.query<{ context: string }>(
    `SELECT context FROM chat_messages
     WHERE conversation_id=$1 AND reply_to=$2 AND role='assistant' AND context<>'{}'
     ORDER BY public_id`,
    [chat, userMessage],
  );
  // Pre-existing retries could hide receipts behind an empty assistant message.
  const actions = new Map<string, CanvasAssistantAction>();
  for (const row of rows) {
    for (const action of canvasActions(row.context)) {
      const key = action.project + ":" + action.signature;
      if (!actions.has(key)) actions.set(key, action);
    }
  }
  return [...actions.values()];
}

export function canvasRetryMessages(messages: ChatMessage[], actions: CanvasAssistantAction[]) {
  const [system, ...history] = messages;
  if (!actions.length || system?.role !== "system") return messages;
  const committed = actions.map(({ revision, nodes, video }) => ({
    revision,
    ...(nodes && { nodes }),
    ...(video && { video_node: video.node }),
  }));
  return [{
    ...system,
    content: system.content + "\n本条请求正在重试。以下是已提交的画布操作回执，按执行顺序排列。"
      + "使用其中的实际节点 ID，只继续未完成的操作。已记录的视频卡片由用户确认或查看，无需再次创建。\n"
      + JSON.stringify(committed),
  }, ...history];
}

export function canvasChatTools(
  project: string,
  editing: boolean,
): FrozenTool[] {
  function tool(
    name: CanvasTool,
    title: string,
    description: string,
    properties: Parameters["properties"],
    required: string[] = [],
  ): FrozenTool {
    const parameters: Parameters = {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    };
    return {
      plugin: "builtin-canvas-agent",
      version: "2.0.0",
      builtin: name,
      boundProject: project,
      declaration: {
        id: name.replaceAll("_", "-"),
        title,
        description,
        parameters,
        audience: "member",
        program: "builtin",
      },
      model: {
        type: "function",
        function: { name: "fm_" + name, description, parameters },
      },
    };
  }
  const read = tool(
    "read_canvas_graph",
    "读取画布",
    "读取当前画布名称、版本、节点、连线、镜序和音轨。用 query 按标题、正文或提示词查找节点及相连的边，用 node_id 读全部字段。用 model_kind 查询工作区开放的图片、视频或音频模型 ID，用 offset 继续读取列表。",
    {
      project_id: { type: "string" },
      node_id: { type: "string" },
      query: { type: "string" },
      model_kind: { type: "string", enum: ["video", "image","audio"] },
      offset: { type: "integer" },
    },
  );
  if (!editing) return [read];
  return [
    read,
    tool(
      "edit_canvas",
      "编辑画布",
      "立即按顺序原子修改当前画布。音频节点用 audio。读取已有节点的 workbench 字段，可用 update_node 编辑导演台场景对象、机位、图层、时间线素材和导演工具参数。operations_json 是操作数组。add_node 用 temp_id,type,title,x,y,text/prompt，其他属性放 fields。update_node 用 id 和 patch（支持尺寸、分组、素材、模型 params 等），对象只更新指定字段，数组整体替换。remove_node/remove_edge 用 id。add_edge 用 source,target 和可选端口。update_edge 用 id,patch。set_shots 用 shots 数组。set_canvas 可改 title,bgm,loudnorm。本批可引用 temp_id，返回的 nodes 映射给出实际 ID。版本冲突时告知用户。",
      {
        base_revision: { type: "integer" },
        operations_json: { type: "string" },
      },
      ["base_revision", "operations_json"],
    ),
    tool(
      "generate_canvas_video",
      "生成镜头视频",
      "用户要求生成视频时调用。目标必须为当前画布已有的视频节点。先完成所需编辑，使用最后返回的版本和实际节点 ID。将在此对话显示积分报价，由用户点击生成，结果回到镜头。",
      { base_revision: { type: "integer" }, node_id: { type: "string" } },
      ["base_revision", "node_id"],
    ),
  ];
}

export async function runCanvasChatTool(
  store: ChatExecution,
  turnId: string,
  lease: string,
  tool: FrozenTool,
  call: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
  guard?: (value: unknown) => void,
) {
  try {
    return await store.p.db.transaction(async (sql) => {
      signal.throwIfAborted();
      const turn = await one(
        sql,
        `SELECT t.owner_id,t.user_message,t.assistant_message,w.public_id AS workspace_number,
        w.id AS workspace_id,u.context AS request,a.context AS receipt FROM chat_turns t
        JOIN chat_conversations c ON c.id=t.conversation_id JOIN workspaces w ON w.id=c.workspace_id
        JOIN chat_messages u ON u.id=t.user_message JOIN chat_messages a ON a.id=t.assistant_message
        WHERE t.id=$1 AND t.lease_token=$2 AND t.lease_until>$3 AND t.state='running' AND c.deleted_at IS NULL FOR UPDATE OF t`,
        [turnId, lease, store.chats.clock()],
      );
      if (!turn) throw new ChatReplyError("这次对话已停止");
      const actor = (await one(
        sql,
        "SELECT * FROM users WHERE id=$1 AND active AND deleted_at IS NULL FOR SHARE",
        [turn.owner_id],
      )) as OriginalActor | undefined;
      requireValue(actor, 403, "当前账号无法使用画布助手");
      await store.chats.identity.requireWorkspace(
        sql,
        actor,
        turn.workspace_number,
      );
      const project = tool.boundProject;
      requireValue(
        project && (!args.project_id || args.project_id === project),
        403,
        "当前对话仅允许操作绑定的画布",
      );
      const write = tool.builtin !== "read_canvas_graph";
      const context = JSON.parse(turn.request);
      if (write)
        requireValue(
          context.canvas_assistant && context.project === project,
          403,
          "请从画布 AI 创作助手发送本条消息",
        );
      const canvases = new OriginalCanvases(store.p);
      const row = await canvases.project(sql, actor, project, write);
      requireValue(
        row.workspace_id === turn.workspace_id,
        403,
        "画布不属于当前工作区",
      );
      const doc = parseCanvasDocument(canvasDocumentJson(row.document));
      const title = canvasText(row.original_title);
      const revision = Number(row.revision);
      if (!write) {
        const offset = Math.max(0, Number(args.offset) || 0);
        const size = 32;
        if (args.model_kind) {
          const catalog = new StudioCatalog(store.p.db);
          const models = await catalog.catalog(sql);
          const enabled = await catalog.effective(sql, row.workspace_id);
          const choices = Object.entries(models)
            .filter(
              ([id, model]) =>
                enabled[id] && !model.hidden && model.kind === args.model_kind,
            )
            .map(([id, model]) => ({ id, label: model.label }));
          return JSON.stringify({
            ok: true,
            graph: {
              id: project,
              revision,
              models: choices.slice(offset, offset + size),
              next_offset:
                offset + size < choices.length ? offset + size : null,
            },
          });
        }
        if (args.node_id) {
          const node = doc.nodes.find((n) => n.id === args.node_id);
          requireValue(node, 404, "节点不存在");
          return JSON.stringify({
            ok: true,
            graph: { id: project, revision, node },
          });
        }
        const query = String(args.query ?? "")
          .trim()
          .toLowerCase();
        const matches = query
          ? doc.nodes.filter((n) =>
              [n.id, n.title, n.text, n.prompt].some((field) =>
                field.toLowerCase().includes(query),
              ),
            )
          : doc.nodes;
        const matchingIds = new Set(matches.map((n) => n.id));
        const edges = query
          ? doc.edges.filter(
              (e) => matchingIds.has(e.source) || matchingIds.has(e.target),
            )
          : doc.edges;
        const nodes = matches.slice(offset, offset + size).map((n) => ({
          id: n.id,
          type: n.type,
          title: n.title,
          x: n.x,
          y: n.y,
          width: n.width,
          height: n.height,
          parent_id: n.parent_id,
          model: n.params.model,
          text: [...n.text].slice(0, 100).join(""),
          prompt: [...n.prompt].slice(0, 100).join(""),
        }));
        return JSON.stringify({
          ok: true,
          graph: {
            id: project,
            title,
            revision,
            nodes,
            edges: edges.slice(offset, offset + size),
            total_nodes: matches.length,
            total_edges: edges.length,
            shots: doc.shots,
            bgm: doc.bgm,
            loudnorm: doc.loudnorm,
            next_offset:
              offset + size < Math.max(matches.length, edges.length)
                ? offset + size
                : null,
          },
        });
      }
      const receipts = canvasActions(turn.receipt);
      const actions = receipts.filter((action) => action.project === project);
      const inherited: number = JSON.parse(turn.receipt).inherited_canvas_actions ?? 0;
      const signature = hash(JSON.stringify([tool.builtin, args]));
      // Provider call IDs can be reused after a retry. Arguments can replay all committed actions.
      const old = receipts.slice(inherited).find((a) => a.project === project && a.call === call)
        ?? actions.find((a) => a.signature === signature);
      if (old) {
        requireValue(
          old.signature === signature,
          409,
          "重复的工具调用参数不一致",
        );
        return toolResult(old);
      }
      const expected = actions.at(-1)?.revision ?? context.expected_revision;
      requireValue(
        expected === revision && args.base_revision === revision,
        409,
        canvasConflict,
      );
      const action: CanvasAssistantAction = {
        project,
        call,
        signature,
        revision,
      };
      if (tool.builtin === "edit_canvas") {
        let ops: unknown;
        try {
          ops = JSON.parse(String(args.operations_json));
        } catch {
          throw new DomainError(400, "operations_json 不是有效 JSON");
        }
        requireValue(
          Array.isArray(ops) && ops.length && ops.length <= 200,
          400,
          "画布编辑需要 1 至 200 项操作",
        );
        guard?.({ project_id: project, operations: ops });
        const patch = applyCanvasProposalOps(doc, ops);
        guard?.({ operations: patch.ops });
        const saved = await canvases.saveLocked(
          sql,
          actor,
          row,
          patch.title ?? title,
          patch.document,
        );
        action.nodes = patch.tempMap;
        action.revision = saved.revision;
      } else {
        const node = doc.nodes.find((n) => n.id === args.node_id);
        requireValue(
          node?.type === "video" && !node.workbench,
          400,
          "请选择当前画布的视频节点",
        );
        const previous = actions.find((a) => a.video?.node === node.id);
        if (previous) return toolResult({ ...previous, revision });
        action.video = {
          uid: uuid5(String(turn.user_message), node.id),
          node: node.id,
          title: node.title,
          owner: Number(actor.public_id),
        };
      }
      if (action.video)
        guard?.({ node: action.video.node, title: action.video.title });
      signal.throwIfAborted();
      await sql.query("UPDATE chat_messages SET context=$2 WHERE id=$1", [
        turn.assistant_message,
        JSON.stringify({
          canvas_actions: [...receipts, action],
          ...(inherited && { inherited_canvas_actions: inherited }),
        }),
      ]);
      return toolResult(action);
    });
  } catch (error) {
    if (error instanceof DomainError)
      return JSON.stringify({
        ok: false,
        status: error.status,
        error: error.message,
      });
    throw error;
  }
}

function toolResult(action: CanvasAssistantAction) {
  return JSON.stringify({
    ok: true,
    revision: action.revision,
    nodes: action.nodes,
    ...(action.video && { node: action.video.node, status: "awaiting_user" }),
  });
}
