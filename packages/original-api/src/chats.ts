import { officialChatPlugin, officialNativeRoute } from "@fumiao/platform/official-openai.js";
import { canvasActions } from "@fumiao/web-compat/canvas-assistant.js";
import { listedStudioCatalog } from "@fumiao/platform/studio-plugin-profile.js";
import { randomUUID } from "node:crypto";
import type { Actor, Platform } from "@fumiao/platform/platform.js";
import { one, type Sql } from "@fumiao/platform/db.js";
import { requireValue, hash } from "@fumiao/platform/security.js";
import { StudioCatalog } from "@fumiao/platform/catalog.js";
import {
  resolvePublishedRoute,
  type FrozenModelRoute,
} from "@fumiao/platform/model-access/publication.js";
import {
  chatBill,
  type ChatCallUsage,
} from "@fumiao/platform/model-access/chat.js";
import { checkAndRecordBudget } from "@fumiao/platform/budgets.js";
import { chatQuoteFields } from "./chat-draft.js";
import {
  prepareNativeChat,
  readChatBills,
  retryTarget,
  retryChatContext,
  type NativeChatSnapshot,
} from "./chat-billing.js";
import { snapshotTurnSkills } from "./skills.js";
import { ChatProviders, preferredOfficialChat } from "@fumiao/platform/chat-providers.js";
import { chatBytes, chatText, chatJson } from "@fumiao/platform/chat-values.js";
import {
  pythonStrip,
  pythonWhitespace,
} from "@fumiao/plugin-sdk/python-values.js";
import { OriginalIdentity, type OriginalActor } from "./identity.js";
import { OriginalLibrary } from "./library.js";
import { parseBody } from "./validation.js";
import {
  chatCreateFields,
  chatRenameFields,
  chatVideoRetryFields,
  parseChatSend,
  type ChatContextInput,
} from "./chat-draft.js";
import { detectBoundCanvasProject, freezeChatTools } from "./chat-tools.js";
import { chatCanvasContext } from "./chat-canvas.js";
import { canvasRetryActions } from "./canvas-assistant.js";
import { OriginalCanvases } from "./canvases.js";
import { canvasBatchItemUid, canvasBatchRequestHash } from "./batch-precheck.js";
export type ChatFinish = {
  state: "complete" | "failed" | "stopped" | "interrupted";
  text?: string;
  error?: string;
  usage?: Record<string, number | bigint>;
  calls?: ChatCallUsage[];
  reason?: string;
};
/** Independent original conversations, sharing only identity, policy and the wallet.
 * This service never dispatches provider I/O and never touches SQLite/media jobs. */
export class OriginalChats {
  readonly identity: OriginalIdentity;
  constructor(
    readonly p: Platform,
    readonly clock = () => Date.now() / 1000,
  ) {
    this.identity = new OriginalIdentity(p);
  }
  private async models(sql: Sql) {
    return (
      await sql.query(
        `SELECT id,descriptor FROM ${await listedStudioCatalog(sql)} c WHERE descriptor->>'kind'='chat' ORDER BY position,id`,
      )
    ).rows;
  }
  async access(
    sql: Sql,
    actor: Actor,
    key: string,
    workspace: string,
    options: { deleted?: boolean; lock?: boolean } = {},
  ) {
    requireValue(/^[a-f0-9]{32}$/.test(key), 404, "内容不存在或无权访问");
    const row = await one(
      sql,
      `SELECT c.*,w.public_id AS workspace_number,u.public_id AS owner_number FROM chat_conversations c
      JOIN workspaces w ON w.id=c.workspace_id JOIN users u ON u.id=c.owner_id WHERE c.public_id=$1${options.lock ? " FOR UPDATE OF c" : ""}`,
      [key],
    );
    requireValue(row, 404, "内容不存在或无权访问");
    await new OriginalLibrary(this.p).access(
      sql,
      actor,
      { kind: "asset", row },
      workspace,
    );
    requireValue(options.deleted || row.deleted_at === null, 404, "对话已删除");
    return row;
  }
  async publicChat(sql: Sql, row: any, actor: Actor) {
    const active = Object.hasOwn(row, "active_turn")
      ? { public_id: row.active_turn }
      : await one(
          sql,
          "SELECT public_id FROM chat_turns WHERE conversation_id=$1 AND state='running'",
          [row.id],
        );
    return {
      id: row.public_id,
      workspace: Number(row.workspace_number),
      owner: Number(row.owner_number),
      title: chatText(row.title),
      model: row.model,
      created: row.created,
      updated: row.updated,
      revision: row.revision,
      active_turn: active?.public_id ?? null,
      can_delete: actor.id === row.owner_id || actor.role === "admin",
    };
  }
  async snapshot(sql: Sql, row: any, actor: Actor) {
    const records = (
      await sql.query(
        `SELECT m.*,u.public_id AS author_number,COALESCE(NULLIF(u.nickname,''),u.name) AS author_name,r.public_id AS reply_number,
      t.public_id AS turn_number,t.error,t.usage,t.started,t.finished,t.finish_reason FROM chat_messages m
      LEFT JOIN users u ON u.id=m.author_id LEFT JOIN chat_messages r ON r.id=m.reply_to LEFT JOIN chat_turns t ON t.assistant_message=m.id
      WHERE m.conversation_id=$1 AND NOT m.superseded ORDER BY m.public_id`,
        [row.id],
      )
    ).rows;
    const videoActions = records.flatMap((m) =>
      m.role === "assistant"
        ? canvasActions(m.context).filter((a) => a.video)
        : [],
    );
    if (videoActions.length) {
      const { rows: receipts } = await sql.query(
        `SELECT root.uid AS root_uid, COALESCE(root.assistant_retry_uid, root.uid) AS uid,
                attempt.response, d.public_id AS project, u.public_id AS owner
         FROM canvas_batch_runs root
         JOIN documents d ON d.id=root.project_id JOIN users u ON u.id=root.owner_id
         LEFT JOIN canvas_batch_runs attempt ON attempt.owner_id=root.owner_id AND attempt.project_id=root.project_id
           AND attempt.uid=COALESCE(root.assistant_retry_uid, root.uid) AND attempt.status='completed'
         WHERE d.workspace_id=$1 AND root.uid=ANY($2::uuid[])`,
        [row.workspace_id, videoActions.map((action) => action.video!.uid)],
      );
      const byCard = new Map(
        receipts.map((r) => [
          r.project + ":" + r.owner + ":" + r.root_uid,
          r,
        ]),
      );
      for (const message of records) {
        if (message.role !== "assistant") continue;
        const actions = canvasActions(message.context);
        for (const action of actions) {
          const video = action.video;
          if (!video) continue;
          const receipt = byCard.get(
            action.project + ":" + video.owner + ":" + video.uid,
          );
          if (!receipt) continue;
          video.uid = receipt.uid;
          const result = receipt.response;
          const job = result?.submitted?.find(
            (item: { node: string }) => item.node === video.node,
          );
          if (job) video.job = job.job_id;
          else if (Array.isArray(result?.submitted) && result.submitted.length === 0)
            video.retryReason = result.skipped?.[0]?.reason || "视频未提交";
        }
        if (actions.length)
          message.context = JSON.stringify({ canvas_actions: actions });
      }
    }
    return {
      conversation: await this.publicChat(sql, row, actor),
      messages: records.map((m) => ({
        id: Number(m.public_id),
        role: m.role,
        content: chatText(m.content),
        state: m.state,
        model: m.model,
        created: m.created,
        author: m.author_number === null ? null : Number(m.author_number),
        context: m.context,
        reply_to: m.reply_number === null ? null : Number(m.reply_number),
        author_name: m.author_name,
        turn: m.turn_number,
        error: m.error === null ? null : chatText(m.error),
        usage: m.usage,
        started: m.started,
        finished: m.finished,
        finish_reason:
          m.finish_reason === null ? null : chatText(m.finish_reason),
      })),
    };
  }
  async list(actor: Actor, selected?: string, project = "", node = "") {
    return this.p.db.transaction(async (sql) => {
      await sql.query(
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      const workspace = await this.identity.activeWorkspace(
        sql,
        actor,
        selected,
      );
      if (
        project &&
        (!/^[a-f0-9]{32}$/.test(project) ||
          (node !== "" && !/^[A-Za-z0-9_-]{1,80}$/.test(node)))
      )
        return { conversations: [] };
      const rows = (
        await sql.query(
          `SELECT c.*,w.public_id AS workspace_number,u.public_id AS owner_number,
        (SELECT t.public_id FROM chat_turns t WHERE t.conversation_id=c.id AND t.state='running') AS active_turn FROM chat_conversations c
        JOIN workspaces w ON w.id=c.workspace_id JOIN users u ON u.id=c.owner_id
        WHERE c.workspace_id=$1 AND c.deleted_at IS NULL AND ($2='' OR EXISTS(SELECT 1 FROM canvas_chat_links l JOIN documents d ON d.id=l.project_id WHERE NOT d.deleted AND l.conversation_id=c.id AND d.public_id=$2 AND l.node=$3))
        ORDER BY c.updated DESC,c.ordinal DESC LIMIT 200`,
          [workspace.id, project, project ? node : ""],
        )
      ).rows;
      return {
        conversations: await Promise.all(
          rows.map((r) => this.publicChat(sql, r, actor)),
        ),
      };
    });
  }
  async get(actor: Actor, key: string, selected?: string) {
    return this.p.db.transaction(async (sql) => {
      await sql.query(
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      const workspace = await this.identity.activeWorkspace(
        sql,
        actor,
        selected,
      );
      return this.snapshot(
        sql,
        await this.access(sql, actor, key, workspace.id),
        actor,
      );
    });
  }
  async retryCanvasVideo(actor: OriginalActor, key: string, value: unknown, selected?: string) {
    const body = parseBody(value, chatVideoRetryFields, true);
    return this.p.db.transaction(async (sql) => {
      const workspace = await this.identity.activeWorkspace(sql, actor, selected);
      const chat = await this.access(sql, actor, key, workspace.id, { lock: true });
      const message = await one(sql,
        `SELECT context FROM chat_messages WHERE conversation_id=$1 AND public_id=$2
           AND role='assistant' AND NOT superseded`, [chat.id, body.message]);
      const action = message && canvasActions(message.context).find(item =>
        item.call === body.call && item.video && item.video.node === body.node && item.video.owner === Number(actor.public_id));
      requireValue(action?.video, 404, "视频确认卡片不存在或无权访问");
      const video = action.video;
      const project = await new OriginalCanvases(this.p).project(sql, actor, action.project, true);
      requireValue(project.workspace_id === workspace.id, 404, "视频确认卡片不存在或无权访问");
      const batch = (uid: string) => one(sql,
        `SELECT request_hash, status, response, assistant_retry_uid FROM canvas_batch_runs
         WHERE owner_id=$1 AND project_id=$2 AND uid=$3`, [actor.id, project.id, uid]);
      const root = await batch(video.uid);
      requireValue(root, 409, "只能重试明确未接单的视频请求");
      const active = root.assistant_retry_uid ?? video.uid;
      if (body.uid === active) {
        const attempt = active === video.uid ? root : await batch(active);
        const requestHash = canvasBatchRequestHash({ node_ids: [video.node], stages: ["video"] });
        requireValue(attempt?.status === "completed" && attempt.request_hash === requestHash &&
          Array.isArray(attempt.response?.submitted) && attempt.response.submitted.length === 0,
        409, "只能重试明确未接单的视频请求");
        const accepted = await one(sql,
          `SELECT 1 FROM canvas_job_links WHERE owner_id=$1 AND project_id=$2 AND uid=$3`,
          [actor.id, project.id, canvasBatchItemUid(active, action.project, video.node, "video")]);
        requireValue(!accepted, 409, "视频已接单，请查看已有任务");
        await sql.query(
          `UPDATE canvas_batch_runs SET assistant_retry_uid=$4 WHERE owner_id=$1 AND project_id=$2 AND uid=$3`,
          [actor.id, project.id, video.uid, randomUUID()]);
        await sql.query("UPDATE chat_conversations SET revision=revision+1 WHERE id=$1", [chat.id]);
      }
      return {
        ...(await this.snapshot(sql, await this.access(sql, actor, key, workspace.id), actor)),
        canvas_revision: Number(project.revision),
      };
    });
  }
  async requireAccess(actor: Actor, key: string, selected?: string) {
    await this.p.db.transaction(async (sql) => {
      await sql.query(
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      const workspace = await this.identity.activeWorkspace(
        sql,
        actor,
        selected,
      );
      await this.access(sql, actor, key, workspace.id);
    });
  }
  async create(
    actor: Actor,
    value: unknown,
    selected?: string,
    transaction?: Sql,
  ) {
    const body = parseBody(value, chatCreateFields, true);
    const create = async (sql: Sql) => {
      const models = await this.models(sql);
      const workspace = await this.identity.activeWorkspace(sql, actor, selected);
      const preferred = !body.model && models.some((m) => m.descriptor.default_agent)
        ? preferredOfficialChat(
            await new ChatProviders(this.p).read(sql),
            await new StudioCatalog(this.p.db).effective(sql, workspace.id),
          )
        : undefined;
      const model = body.model ?? preferred ?? models[0]?.id;
      requireValue(
        models.some((m) => m.id === model),
        400,
        "未知对话模型",
      );
      await sql.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        "chat-create:" + workspace.id,
      ]);
      const context = await chatCanvasContext(
        this.p,
        sql,
        actor,
        workspace.id,
        body.context,
      );
      const count = await one(
        sql,
        "SELECT count(*) FROM chat_conversations WHERE workspace_id=$1 AND deleted_at IS NULL",
        [workspace.id],
      );
      requireValue(
        Number(count.count) < 500,
        409,
        "对话数量已达 500，请先整理旧对话",
      );
      const stamp = this.clock();
      const row = await one(
        sql,
        "INSERT INTO chat_conversations(workspace_id,owner_id,model,created,updated) VALUES($1,$2,$3,$4,$4) RETURNING public_id,id",
        [workspace.id, actor.id, model, stamp],
      );
      if (context.project)
        await sql.query(
          "INSERT INTO canvas_chat_links(project_id,node,conversation_id,created) SELECT id,$2,$3,$4 FROM documents WHERE public_id=$1",
          [context.project, context.node, row.id, stamp],
        );
      return this.snapshot(
        sql,
        await this.access(sql, actor, row.public_id, workspace.id),
        actor,
      );
    };
    return transaction ? create(transaction) : this.p.db.transaction(create);
  }
  async rename(actor: Actor, key: string, value: unknown, selected?: string) {
    const body = parseBody(value, chatRenameFields, true),
      title = pythonStrip(body.title);
    requireValue(title, 400, "请输入对话名称");
    return this.p.db.transaction(async (sql) => {
      const workspace = await this.identity.activeWorkspace(
          sql,
          actor,
          selected,
        ),
        row = await this.access(sql, actor, key, workspace.id, { lock: true });
      requireValue(
        row.revision === body.expected_revision,
        409,
        "对话已更新，请重试",
      );
      await sql.query(
        "UPDATE chat_conversations SET title=$2,custom_title=true,revision=revision+1 WHERE id=$1",
        [row.id, chatBytes(title)],
      );
      return this.snapshot(
        sql,
        await this.access(sql, actor, key, workspace.id),
        actor,
      );
    });
  }
  async remove(actor: Actor, key: string, selected?: string) {
    return this.p.db.transaction(async (sql) => {
      const workspace = await this.identity.activeWorkspace(
        sql,
        actor,
        selected,
      );
      await sql.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        "chat-create:" + workspace.id,
      ]);
      const row = await this.access(sql, actor, key, workspace.id, {
        lock: true,
      });
      requireValue(
        row.owner_id === actor.id || actor.role === "admin",
        403,
        "只有创建者或管理员可以删除对话",
      );
      requireValue(
        !(await one(
          sql,
          "SELECT id FROM chat_turns WHERE conversation_id=$1 AND state='running'",
          [row.id],
        )),
        409,
        "请先停止回复，再删除对话",
      );
      const deleted = await one(
        sql,
        "UPDATE chat_conversations SET deleted_at=$2,revision=revision+1 WHERE id=$1 RETURNING revision",
        [row.id, this.clock()],
      );
      return {
        ok: true,
        conversation: { id: row.public_id, revision: deleted.revision },
      };
    });
  }
  async restore(actor: Actor, key: string, selected?: string) {
    return this.p.db.transaction(async (sql) => {
      const workspace = await this.identity.activeWorkspace(
        sql,
        actor,
        selected,
      );
      await sql.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        "chat-create:" + workspace.id,
      ]);
      const row = await this.access(sql, actor, key, workspace.id, {
        lock: true,
        deleted: true,
      });
      requireValue(
        row.owner_id === actor.id || actor.role === "admin",
        403,
        "无法恢复对话",
      );
      await sql.query(
        "UPDATE chat_conversations SET deleted_at=NULL,revision=revision+1 WHERE id=$1",
        [row.id],
      );
      return this.snapshot(
        sql,
        await this.access(sql, actor, key, workspace.id),
        actor,
      );
    });
  }
  private async turnContext(sql: Sql, actor: Actor, workspace: string, input: ChatContextInput, chatId: string | null, retry: number | null) {
    const current = await chatCanvasContext(this.p,sql,actor,workspace,input);
    const context = retry && chatId ? await retryChatContext(sql,chatId,retry) : current;
    const linked = !context.official_openai && !context.director_stage && chatId && await one(sql,
      "SELECT 1 FROM canvas_chat_links l JOIN documents d ON d.id=l.project_id WHERE l.conversation_id=$1 AND d.workspace_id=$2 AND d.body ? 'creativeTool' LIMIT 1",
      [chatId,workspace]);
    return current.official_openai || linked ? {...context,official_openai:true} : context;
  }
  async quote(actor: Actor, value: unknown, selected?: string) {
    const body = parseBody(value, chatQuoteFields, true);
    return this.p.db.transaction(async (sql) => {
      const policy = await one(
        sql,
        "SELECT price_revision FROM studio_policy FOR SHARE",
      );
      const workspace = await this.identity.activeWorkspace(
        sql,
        actor,
        selected,
      );
      const chat = body.cid
        ? await this.access(sql, actor, body.cid, workspace.id, { lock: true })
        : null;
      requireValue(!body.retry || chat, 409, "请先选择重试的对话");
      requireValue(
        (await new StudioCatalog(this.p.db).effective(sql, workspace.id))[
          body.model
        ],
        403,
        "当前空间未开放该模型",
      );
      const route = await resolvePublishedRoute(sql, body.model);
      requireValue(route, 409, "当前模型不使用 Token 报价");
      const wallet = await one(
        sql,
        "SELECT balance,held FROM wallets WHERE workspace_id=$1",
        [workspace.id],
      );
      requireValue(wallet, 404, "积分账户不存在");
      const context = await this.turnContext(sql,actor,workspace.id,body.context,chat?.id ?? null,body.retry);
      if (context.official_openai) requireValue(await officialNativeRoute(sql,this.p,route),409,"此工具需要 OpenAI 官方对话线路");
      const prepared = await prepareNativeChat(
        this.p,
        sql,
        actor,
        workspace.id,
        chat?.id ?? null,
        { text: body.text, retry: body.retry },
        context,
        route,
        { balance: wallet.balance, held: wallet.held },
        policy.price_revision,
      );
      return prepared.quote;
    });
  }
  async replySource(
    actor: Actor,
    message: string,
    selected?: string,
    project?: string,
  ) {
    requireValue(
      /^[1-9]\d{0,15}$/.test(message) && Number.isSafeInteger(Number(message)),
      404,
      "内容不存在或无权访问",
    );
    return this.p.db.transaction(async (sql) => {
      await sql.query(
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      const workspace = await this.identity.activeWorkspace(
        sql,
        actor,
        selected,
      );
      if (project !== undefined) {
        const row = await one(
          sql,
          `SELECT c.id,c.public_id,m.content,m.state,t.public_id AS turn,
          author.public_id AS actor_number,charge.turn_id IS NOT NULL AS has_charge,charge.project_id,d.id AS canvas_id,
          model_access_legacy_chat_project(COALESCE(NULLIF(u.context,''),'{}')) AS context_project
          FROM chat_messages m JOIN chat_conversations c ON c.id=m.conversation_id
          JOIN documents d ON d.public_id=$3 AND d.workspace_id=c.workspace_id AND d.kind='canvas' AND NOT d.deleted
          LEFT JOIN chat_turns t ON t.assistant_message=m.id
          LEFT JOIN chat_messages u ON u.id=COALESCE(t.user_message,m.reply_to) AND u.conversation_id=c.id AND u.role='user'
          JOIN users author ON author.id=COALESCE(t.owner_id,u.author_id)
          LEFT JOIN chat_charges charge ON charge.turn_id=t.id
          WHERE m.public_id=$1 AND c.workspace_id=$2 AND author.id=$4
            AND m.role='assistant' AND m.state<>'running'
            AND (charge.turn_id IS NULL OR (charge.workspace_id=c.workspace_id AND charge.owner_id=author.id))`,
          [message, workspace.id, project, actor.id],
        );
        requireValue(row, 404, "内容不存在或无权访问");
        await this.access(sql, actor, row.public_id, workspace.id);
        // A recorded charge with unknown ownership stays unassigned. Only an
        // archive without a charge can establish ownership from the message alone.
        const contextMatches = row.context_project === project;
        requireValue(
          row.has_charge
            ? row.project_id === row.canvas_id &&
              (contextMatches || row.context_project === "")
            : contextMatches,
          404,
          "内容不存在或无权访问",
        );
        const bill = row.turn
          ? (await readChatBills(sql, row.id, Number(message))).bills[0]
          : null;
        return {
          cid: row.public_id,
          message: Number(message),
          content: chatText(row.content),
          state: row.state,
          turn: row.turn,
          actor: Number(row.actor_number),
          workspace: Number(workspace.public_id),
          project,
          bill: bill ?? null,
        };
      }
      const row = await one(
        sql,
        `SELECT c.public_id,m.content FROM chat_messages m
        JOIN chat_conversations c ON c.id=m.conversation_id
        WHERE m.public_id=$1 AND m.role='assistant' AND m.state='complete' AND c.workspace_id=$2`,
        [message, workspace.id],
      );
      requireValue(row, 404, "内容不存在或无权访问");
      await this.access(sql, actor, row.public_id, workspace.id);
      return {
        cid: row.public_id,
        message: Number(message),
        content: chatText(row.content),
      };
    });
  }
  async bills(actor: Actor, key: string, selected?: string) {
    return this.p.db.transaction(async (sql) => {
      await sql.query(
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      const workspace = await this.identity.activeWorkspace(
        sql,
        actor,
        selected,
      );
      const chat = await this.access(sql, actor, key, workspace.id);
      return readChatBills(sql, chat.id);
    });
  }
  async send(
    actor: Actor,
    key: string,
    value: unknown,
    selected?: string,
    trial?: { transaction: Sql; route: FrozenModelRoute },
  ) {
    const body = parseChatSend(value);
    if (trial) {
      this.p.admin(actor);
      requireValue(
        trial.route.catalogId === body.model,
        409,
        "试用模型与线路不符",
      );
    }
    const requestHash = hash(
      JSON.stringify([
        body.model,
        body.retry,
        pythonStrip(body.text),
        body.context,
      ]),
    );
    const admit = async (sql: Sql) => {
      // Policy -> admission -> conversation -> canvas -> wallet. Match canvas generation's
      // catalog/financial lock order; global admission serializes only new turns.
      const global = await one(
        sql,
        "SELECT price_revision FROM studio_policy FOR SHARE",
      );
      await sql.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        "chat-admission",
      ]);
      const workspace = await this.identity.activeWorkspace(
          sql,
          actor,
          selected,
        ),
        chat = await this.access(sql, actor, key, workspace.id, { lock: true });
      const previous = await one(
        sql,
        "SELECT t.*,m.content FROM chat_turns t JOIN chat_messages m ON m.id=t.user_message WHERE t.uid=$1",
        [body.uid],
      );
      if (previous) {
        requireValue(
          previous.owner_id === actor.id &&
            previous.conversation_id === chat.id &&
            previous.model === body.model &&
            (!previous.native_snapshot ||
              JSON.parse(previous.native_snapshot).requestHash ===
                requestHash) &&
            (body.retry ||
              chatText(previous.content) === pythonStrip(body.text)),
          409,
          "发送标识已使用",
        );
        const snapshot = await this.snapshot(sql, chat, actor);
        return { ...snapshot, accepted_turn: previous.public_id };
      }
      requireValue(
        chat.revision === body.expected_revision,
        409,
        "其他成员已更新这段对话，已为你载入最新内容，请再次发送",
      );
      const model = (await this.models(sql)).find((m) => m.id === body.model);
      requireValue(model, 400, "未知对话模型");
      await sql.query("SELECT id FROM workspaces WHERE id=$1 FOR SHARE", [
        workspace.id,
      ]);
      requireValue(
        (await new StudioCatalog(this.p.db).effective(sql, workspace.id))[
          body.model
        ],
        403,
        "当前空间未开放该模型，请选择其他模型",
      );
      const route =
        trial?.route ?? (await resolvePublishedRoute(sql, body.model));
      const connection = route
        ? undefined
        : [...(await new ChatProviders(this.p).read(sql, true)).values()].find(
            (c) => c.provider.models.includes(body.model),
          );
      if (!route) {
        requireValue(connection, 503, "原对话模型尚未完整启用");
        requireValue(
          connection.configured && connection.row?.enabled !== false,
          409,
          "这个对话服务尚未配置",
        );
      }
      requireValue(
        !(await one(
          sql,
          "SELECT id FROM chat_turns WHERE conversation_id=$1 AND state='running'",
          [chat.id],
        )),
        409,
        "这段对话正在回复，请等待完成",
      );
      requireValue(
        Number(
          (
            await one(
              sql,
              "SELECT count(*) FROM chat_turns WHERE owner_id=$1 AND state='running'",
              [actor.id],
            )
          ).count,
        ) < 3,
        429,
        "最多同时进行 3 段对话",
      );
      requireValue(
        Number(
          (
            await one(
              sql,
              "SELECT count(*) FROM chat_turns WHERE state='running'",
            )
          ).count,
        ) < 20,
        429,
        "对话服务繁忙，请稍后重试",
      );
      requireValue(
        Number(
          (
            await one(
              sql,
              "SELECT count(*) FROM chat_messages WHERE conversation_id=$1",
              [chat.id],
            )
          ).count,
        ) < 1000,
        409,
        "这段对话已很长，请新建对话",
      );
      const stamp = this.clock();
      const context = await this.turnContext(sql,actor,workspace.id,body.context,chat?.id ?? null,body.retry);
      const wallet = await one(
        sql,
        "SELECT * FROM wallets WHERE workspace_id=$1 FOR UPDATE",
        [workspace.id],
      );
      requireValue(wallet, 404, "积分账户不存在");
      if (context.official_openai) requireValue(route ? await officialNativeRoute(sql,this.p,route) : officialChatPlugin(connection),
        409,"此工具需要 OpenAI 官方对话线路");
      const native = route
        ? await prepareNativeChat(
            this.p,
            sql,
            actor,
            workspace.id,
            chat.id,
            body,
            context,
            route,
            { balance: wallet.balance, held: wallet.held },
            global.price_revision,
          )
        : null;
      if (native) {
        const q = native.quote;
        requireValue(
          q.price_revision === body.price_revision &&
            q.route_revision === body.route_revision &&
            q.quote_context === body.quote_context &&
            q.max_charge === body.max_charge &&
            q.max_output_tokens === body.max_output_tokens,
          409,
          "本次对话报价已更新，请确认后重新发送",
        );
      }
      let userMessage: string;
      let assistantContext = "{}";
      if (body.retry) {
        const last = await retryTarget(sql, chat.id, body.retry);
        userMessage = last.reply_to;
        const actions = native?.retryActions ?? await canvasRetryActions(sql, chat.id, userMessage);
        if (actions.length) assistantContext = JSON.stringify({
          canvas_actions: actions,
          inherited_canvas_actions: actions.length,
        });
        await sql.query(
          "UPDATE chat_messages SET superseded=true WHERE id=$1",
          [last.id],
        );
      } else {
        const text = pythonStrip(body.text);
        requireValue(text, 400, "请输入消息");
        userMessage = (
          await one(
            sql,
            "INSERT INTO chat_messages(conversation_id,role,author_id,content,state,created,context) VALUES($1,'user',$2,$3,'complete',$4,$5) RETURNING id",
            [
              chat.id,
              actor.id,
              chatBytes(text),
              stamp,
              chatJson(context, false),
            ],
          )
        ).id;
      }
      const assistantMessage = (
        await one(
          sql,
          "INSERT INTO chat_messages(conversation_id,role,state,model,created,reply_to,context) VALUES($1,'assistant','running',$2,$3,$4,$5) RETURNING id",
          [chat.id, body.model, stamp, userMessage, assistantContext],
        )
      ).id;
      const common = [
        body.uid,
        chat.id,
        actor.id,
        userMessage,
        assistantMessage,
        body.model,
        stamp,
      ];
      const turn = native
        ? await one(
            sql,
            `INSERT INTO chat_turns(uid,conversation_id,owner_id,user_message,assistant_message,model,state,created,updated,route_revision_id,price_revision_id,native_snapshot,connection_id)
        VALUES($1,$2,$3,$4,$5,$6,'running',$7,$7,$8,$9,$10,$11) RETURNING *`,
            [
              ...common,
              native.quote.route_revision,
              native.quote.price_revision,
              JSON.stringify({ ...native.snapshot, requestHash }),
              route!.connectionId,
            ],
          )
        : await one(
            sql,
            `INSERT INTO chat_turns(uid,conversation_id,owner_id,user_message,assistant_message,model,state,created,updated,plugin_id,plugin_version,config_snapshot,connection_id)
        VALUES($1,$2,$3,$4,$5,$6,'running',$7,$7,$8,$9,$10,$11) RETURNING *`,
            [
              ...common,
              connection!.plugin.manifest.id,
              connection!.plugin.manifest.version,
              this.p.vault.seal(connection!.config),
              connection!.row?.id ?? null,
            ],
          );
      let amount: string, priceKey: string;
      if (native) {
        for (const tool of native.tools.values())
          if (!tool.builtin)
            await sql.query(
              "INSERT INTO chat_turn_tools(turn_id,plugin_id,package_version,tool_id) VALUES($1,$2,$3,$4)",
              [turn.id, tool.plugin, tool.version, tool.declaration.id],
            );
        await snapshotTurnSkills(sql, turn.id, native.skills);
        amount = native.quote.max_charge;
        priceKey = body.model + "|token";
      } else {
        if (connection!.plugin.manifest.chat?.sandbox?.tools)
          await freezeChatTools(sql, turn.id, actor.role);
        priceKey = body.model + "|reply";
        const price = await one(
          sql,
          "SELECT amount FROM studio_prices WHERE key=$1",
          [priceKey],
        );
        requireValue(price?.amount != null, 409, "这个对话模型尚未定价");
        requireValue(
          global.price_revision === body.price_revision,
          409,
          "价格已更新，请确认后重新发送",
        );
        amount = String(price.amount);
      }
      const project = native
        ? native.snapshot.project
        : await detectBoundCanvasProject(sql, turn.id);
      await checkAndRecordBudget(sql, {
        workspaceId: workspace.id,
        projectId: project,
        amount,
      });
      const held = await one(
        sql,
        "UPDATE wallets SET held=held+$2 WHERE workspace_id=$1 AND balance-held >= $2 RETURNING workspace_id",
        [workspace.id, amount],
      );
      requireValue(held, 409, `当前空间积分不足，需要 ${amount} 积分`);
      await sql.query(
        "INSERT INTO chat_charges(turn_id,workspace_id,owner_id,amount,price_key,price_revision,state,created) VALUES($1,$2,$3,$4,$5,$6,'held',$7)",
        [
          turn.id,
          workspace.id,
          actor.id,
          amount,
          priceKey,
          global.price_revision,
          Math.floor(stamp),
        ],
      );
      if (
        project &&
        (await one(sql, "SELECT to_regclass('chat_turn_bills') AS ok")).ok
      )
        await sql.query(
          "UPDATE chat_charges SET project_id=(SELECT id FROM documents WHERE public_id=$2) WHERE turn_id=$1",
          [turn.id, project],
        );
      await this.ledger(
        sql,
        turn,
        workspace.id,
        amount,
        "reserve",
        model.descriptor.label + " 对话",
        stamp,
      );
      await sql.query(
        "INSERT INTO chat_outbox(turn_id,available_at) VALUES($1,$2)",
        [turn.id, stamp],
      );
      const title =
        chat.custom_title || chatText(chat.title) !== "新对话" || body.retry
          ? chat.title
          : chatBytes(
              [
                ...pythonStrip(body.text).replace(
                  new RegExp("[" + pythonWhitespace + "]+", "g"),
                  " ",
                ),
              ]
                .slice(0, 32)
                .join(""),
            );
      await sql.query(
        "UPDATE chat_conversations SET title=$2,model=$3,updated=$4,revision=revision+1 WHERE id=$1",
        [chat.id, title, body.model, stamp],
      );
      const snapshot = await this.snapshot(
        sql,
        await this.access(sql, actor, key, workspace.id),
        actor,
      );
      return { ...snapshot, accepted_turn: turn.public_id };
    };
    return trial ? admit(trial.transaction) : this.p.db.transaction(admit);
  }
  private async ledger(
    sql: Sql,
    turn: any,
    workspace: string,
    amount: string | number,
    action: "reserve" | "spend" | "refund",
    note: string,
    stamp: number,
  ) {
    await sql.query(
      `INSERT INTO ledger(id,workspace_id,chat_turn_id,original_chat_turn,actor_id,key,action,amount,balance_snapshot,held_snapshot,note,created_at)
      SELECT $1,$2,$3,$4,$5,$6,$7,$8,balance,held,$9,to_timestamp($10) FROM wallets WHERE workspace_id=$2`,
      [
        randomUUID(),
        workspace,
        turn.id,
        turn.public_id,
        turn.owner_id,
        "chat:" + turn.id + ":" + (action === "reserve" ? "reserve" : "settle"),
        action,
        amount,
        note,
        Math.floor(stamp),
      ],
    );
  }
  /** All terminal paths share this transaction. Optional lease guards reject stale workers. */
  async finishOn(sql: Sql, id: string, value: ChatFinish, lease?: string) {
    let turn = await one(sql, "SELECT * FROM chat_turns WHERE id=$1", [id]);
    if (!turn) return false;
    await sql.query(
      "SELECT id FROM chat_conversations WHERE id=$1 FOR UPDATE",
      [turn.conversation_id],
    );
    turn = await one(sql, "SELECT * FROM chat_turns WHERE id=$1 FOR UPDATE", [
      id,
    ]);
    const stamp = this.clock();
    if (
      turn.state !== "running" ||
      (lease !== undefined &&
        (turn.lease_token !== lease || turn.lease_until <= stamp))
    )
      return false;
    if (value.text !== undefined)
      await sql.query("UPDATE chat_messages SET content=$2 WHERE id=$1", [
        turn.assistant_message,
        chatBytes(value.text),
      ]);
    await sql.query("UPDATE chat_messages SET state=$2 WHERE id=$1", [
      turn.assistant_message,
      value.state,
    ]);
    await sql.query(
      "UPDATE chat_turns SET state=$2,finished=$3,updated=$3,error=$4,usage=$5,finish_reason=$6,lease_token=NULL,lease_until=NULL WHERE id=$1",
      [
        id,
        value.state,
        stamp,
        chatBytes(value.error ?? ""),
        chatJson(value.usage ?? {}),
        chatBytes(value.reason ?? ""),
      ],
    );
    await sql.query(
      "UPDATE chat_conversations SET updated=$2,revision=revision+1 WHERE id=$1",
      [turn.conversation_id, stamp],
    );
    const charge = await one(
      sql,
      "SELECT * FROM chat_charges WHERE turn_id=$1 FOR UPDATE",
      [id],
    );
    if (charge?.state === "held") {
      const success = value.state === "complete",
        amount = String(charge.amount);
      let charged = success ? amount : "0";
      if (turn.native_snapshot) {
        const snapshot: NativeChatSnapshot = JSON.parse(turn.native_snapshot);
        const bill = chatBill(
          snapshot.route.price,
          value.calls?.length ? value.calls : success ? [null] : [],
          amount,
          value.state,
        );
        await sql.query(
          "INSERT INTO chat_turn_bills(turn_id,bill) VALUES($1,$2)",
          [id, JSON.stringify(bill)],
        );
        charged = bill.charged;
      }
      await sql.query(
        "UPDATE wallets SET balance=balance-$2,held=held-$3 WHERE workspace_id=$1",
        [charge.workspace_id, charged, amount],
      );
      await sql.query("UPDATE chat_charges SET state=$2 WHERE turn_id=$1", [
        id,
        success ? "spent" : "refunded",
      ]);
      await this.ledger(
        sql,
        turn,
        charge.workspace_id,
        success ? charged : amount,
        success ? "spend" : "refund",
        "AI 对话",
        stamp,
      );
    }
    await sql.query("DELETE FROM chat_outbox WHERE turn_id=$1", [id]);
    return true;
  }
  async finish(id: string, value: ChatFinish, lease?: string) {
    return this.p.db.transaction((sql) => this.finishOn(sql, id, value, lease));
  }
  async stop(actor: Actor, key: string, selected?: string) {
    return this.p.db.transaction(async (sql) => {
      const workspace = await this.identity.activeWorkspace(
          sql,
          actor,
          selected,
        ),
        row = await this.access(sql, actor, key, workspace.id, { lock: true });
      const active = await one(
        sql,
        "SELECT id FROM chat_turns WHERE conversation_id=$1 AND state='running'",
        [row.id],
      );
      if (active) await this.finishOn(sql, active.id, { state: "stopped" });
      return this.snapshot(
        sql,
        await this.access(sql, actor, key, workspace.id),
        actor,
      );
    });
  }
}
