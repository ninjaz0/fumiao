import { randomUUID } from "node:crypto";
import type { SubmitPluginGeneration } from "@fumiao/platform/plugin-jobs.js";
import type { Platform } from "@fumiao/platform/platform.js";
import { requireValue } from "@fumiao/platform/security.js";
import { OriginalGeneration } from "./generation.js";
import type { OriginalActor } from "./identity.js";

export function memberJobSubmission(p: Platform): SubmitPluginGeneration {
  const generation = new OriginalGeneration(p);
  return async (sql, actor, workspace, input) => {
    const {
      rows: [user],
    } = await sql.query<OriginalActor>(
      "SELECT * FROM users WHERE id=$1 AND active AND deleted_at IS NULL FOR SHARE",
      [actor],
    );
    requireValue(user, 403, "当前账号无法提交生成任务");
    const draft = await generation.parse(
      input.kind,
      { ...input.draft, uid: randomUUID() },
      sql,
    );
    return generation.submitOn(sql, user, draft, workspace);
  };
}
