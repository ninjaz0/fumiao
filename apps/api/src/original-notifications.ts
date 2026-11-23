import {
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import type {
  NotificationPage,
  PluginNotification,
} from "@fumiao/plugin-sdk/notifications.js";
import { OriginalIdentity } from "@fumiao/original-api/identity.js";
import { pathId, queryId } from "@fumiao/original-api/validation.js";
import { requireValue } from "@fumiao/platform/security.js";
import { originalSessionToken } from "./original-request.js";

@Controller("api/notifications")
export class OriginalNotificationsController {
  constructor(
    @Inject(OriginalIdentity) private readonly identity: OriginalIdentity,
  ) {}
  @Get()
  async list(@Req() req: Request): Promise<NotificationPage> {
    const user = await this.identity.actor(originalSessionToken(req));
    const before = queryId(
      new URL(req.originalUrl, "http://localhost").searchParams.get("before") ??
        undefined,
      "before",
    );
    return this.identity.p.db.transaction(async (sql) => {
      const space = await this.identity.activeWorkspace(
        sql,
        user,
        req.get("X-Workspace-Id"),
      );
      const { rows } = await sql.query<PluginNotification>(
        `SELECT id::float8 AS id,plugin_id AS plugin,plugin_label AS source,title,message,
        created_at AS created,read_at IS NOT NULL AS read FROM studio_plugin_notifications
        WHERE workspace_id=$1 AND recipient_id=$2 AND ($3::bigint IS NULL OR id<$3)
        ORDER BY studio_plugin_notifications.id DESC LIMIT 31`,
        [space.id, user.id, before ?? null],
      );
      const items = rows.slice(0, 30);
      return {
        items,
        next: rows.length > items.length ? items[items.length - 1].id : null,
      };
    });
  }
  @Post(":id/read")
  @HttpCode(200)
  async markRead(@Req() req: Request, @Param("id") key: string) {
    const user = await this.identity.actor(originalSessionToken(req));
    const id = pathId(key, "id");
    return this.identity.p.db.transaction(async (sql) => {
      const space = await this.identity.activeWorkspace(
        sql,
        user,
        req.get("X-Workspace-Id"),
      );
      const result = await sql.query(
        "UPDATE studio_plugin_notifications SET read_at=coalesce(read_at,clock_timestamp()) WHERE id=$1 AND workspace_id=$2 AND recipient_id=$3 RETURNING id",
        [id, space.id, user.id],
      );
      requireValue(result.rows.length, 404, "通知不存在");
      return { ok: true };
    });
  }
}
