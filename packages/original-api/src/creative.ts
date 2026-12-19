import { readAgentExecutionPolicy } from "@fumiao/platform/agent-policy.js";
import {
  computeScopeSpend,
  type BudgetPolicyRow,
} from "@fumiao/platform/budgets.js";
import { StudioCatalog } from "@fumiao/platform/catalog.js";
import { creditUnits, formatCredits } from "@fumiao/platform/credit-amount.js";
import { one, type Sql } from "@fumiao/platform/db.js";
import { mediaModelForm } from "@fumiao/platform/model-access/media-form.js";
import { publishedRouteAccessSql } from "@fumiao/platform/model-access/published-routes.js";
import { requireValue } from "@fumiao/platform/security.js";
import type { ModelForm } from "@fumiao/plugin-sdk/model-form.js";
import { OriginalIdentity, type OriginalActor } from "./identity.js";

async function workspaceBudget(sql: Sql, id: string) {
  const caps = await sql.query<BudgetPolicyRow>(
    `SELECT period, cap_limit FROM budget_policies WHERE scope_type='workspace'
     AND scope_id=$1 AND enabled AND mode='cap' AND cap_limit>0 ORDER BY period`,
    [id],
  );
  let tightest = null;
  for (const cap of caps.rows) {
    const { exact } = await computeScopeSpend(sql, "workspace", id, cap.period);
    const limit = creditUnits(String(cap.cap_limit));
    const remaining = limit - creditUnits(exact.committed);
    if (!tightest || remaining < tightest.remaining)
      tightest = {
        remaining,
        budget: { limit: formatCredits(limit), used: exact.committed },
      };
  }
  return tightest?.budget ?? null;
}

async function wallet(sql: Sql, id: string) {
  const row = await one(
    sql,
    "SELECT balance::text, held::text FROM wallets WHERE workspace_id=$1",
    [id],
  );
  requireValue(row, 404, "工作区钱包不存在");
  const balance = creditUnits(row.balance);
  const held = creditUnits(row.held);
  const policy = await readAgentExecutionPolicy(sql, id);
  return {
    balance: formatCredits(balance),
    held: formatCredits(held),
    available: formatCredits(balance - held),
    currency_unit: "credits",
    policy,
    budget: policy === "auto_unlimited" ? null : await workspaceBudget(sql, id),
  };
}

function controls(kind: string, form: ModelForm, native: boolean) {
  const { min, max, counts, conditionalLimits } = form.references;
  const frames = form.frameRoles ?? {
    first:
      kind === "video" &&
      (native ? max > 0 : !!form.referenceModes?.includes("frames")),
    last: kind === "video" && !!form.referenceModes?.includes("frames"),
  };
  const modes = [
    ...(!min ? [kind === "image" ? "text_to_image" : "text_to_video"] : []),
    ...(kind === "image" && max ? ["image_to_image"] : []),
    ...(kind === "video" && max ? ["image_to_video"] : []),
    ...(frames.last ? ["first_last_frame"] : []),
  ];
  const kinds = max
    ? counts
      ? Object.keys(counts).filter((k) => counts[k as keyof typeof counts] > 0)
      : ["image"]
    : [];
  return {
    modes,
    frames,
    refs: {
      min,
      max,
      kinds,
      ...(conditionalLimits ? { conditional_limits: conditionalLimits } : {}),
    },
    params: Object.entries(form.fields).map(([key, f]) => ({
      key,
      type: f.type,
      label: f.title ?? key,
      options: f.enum ?? [],
      min: f.minimum ?? f.minLength ?? null,
      max: f.maximum ?? f.maxLength ?? null,
      default: f.default ?? null,
      required: form.required?.includes(key) ?? false,
      ...(f.visibleWhen ? { visible_when: f.visibleWhen } : {}),
      ...(f.disableWhen ? { disable_when: f.disableWhen } : {}),
    })),
    parameter_object: !!form.parameterObject,
    ...(form.combinations ? { combinations: form.combinations } : {}),
  };
}

export class Creative {
  constructor(readonly identity: OriginalIdentity) {}

  private async snapshot<T>(
    actor: OriginalActor,
    selected: string | undefined,
    read: (sql: Sql, id: string) => Promise<T>,
  ) {
    return this.identity.p.db.transaction(async (sql) => {
      await sql.query(
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY",
      );
      const workspace = await this.identity.activeWorkspace(
        sql,
        actor,
        selected,
      );
      return read(sql, workspace.id);
    });
  }

  wallet(actor: OriginalActor, selected?: string) {
    return this.snapshot(actor, selected, wallet);
  }

  capabilities(actor: OriginalActor, selected?: string) {
    return this.snapshot(actor, selected, async (sql, workspace) => {
      const catalog = new StudioCatalog(this.identity.p.db);
      const prices = await catalog.prices(sql);
      const rows = await sql.query(
        `SELECT c.id, c.descriptor->>'kind' AS kind, coalesce(c.display_label,c.descriptor->>'label') AS name,
           c.plugin_id, f.forms->c.id AS form, r.purpose, r.protocol, r.capabilities,
           p.route_revision_id, p.price_revision_id
         FROM studio_catalog c
         LEFT JOIN plugin_model_forms f ON (f.plugin_id,f.plugin_version)=(c.plugin_id,c.plugin_version)
         LEFT JOIN plugin_versions v ON (v.id,v.version)=(c.plugin_id,c.plugin_version)
         LEFT JOIN model_access_publications p ON p.catalog_id=c.id
         LEFT JOIN model_access_route_revisions r ON r.id=p.route_revision_id
         WHERE c.descriptor->>'kind' IN ('image','video') AND studio_model_allowed(c.id,$1)
         AND CASE WHEN c.plugin_id IS NULL THEN
           r.purpose IN ('image','video') AND ${publishedRouteAccessSql}
           AND EXISTS (SELECT 1 FROM connections s WHERE s.id=r.connection_id AND s.enabled AND NOT s.removed)
         ELSE studio_plugin_accepts(c.plugin_id) AND v.manifest ? 'originalSubmission' AND f.forms ? c.id
           AND (NOT coalesce((v.manifest->'originalState'->>'requiresImageEnabled')::boolean,false)
             OR (SELECT image_enabled FROM original_state_settings))
           AND 1=(SELECT count(*) FROM models m JOIN connections s ON s.id=m.connection_id
             LEFT JOIN model_permissions mp ON mp.model_id=m.id AND mp.workspace_id=$1
             WHERE m.catalog_id=c.id AND s.plugin_id=c.plugin_id AND s.plugin_version=c.plugin_version
               AND s.enabled AND NOT s.removed AND coalesce(mp.enabled,true) AND studio_service_selected(c.id,s.id))
         END ORDER BY c.position,c.id`,
        [workspace],
      );
      const models = [];
      for (const row of rows.rows) {
        const native = row.plugin_id === null;
        const form: ModelForm = native
          ? mediaModelForm({
              purpose: row.purpose,
              protocol: row.protocol,
              capabilities: row.capabilities,
            })
          : row.form;
        const price = prices.published?.find(
          (item) => item.model === row.id,
        )?.price;
        const tiers = prices.items
          .filter((t) => t.model === row.id)
          .map((t) => ({
            tier: t.tier,
            label: t.label,
            amount: t.amount === null ? null : String(t.amount),
            when: form.tiers.find((rule) => rule.tier === t.tier)?.when ?? {},
          }));
        if (!native && !tiers.some((t) => t.amount !== null)) continue;
        const pricing_hint =
          price && price.kind !== "chat"
            ? {
                unit: price.unit,
                per: price.kind === "image" ? "image" : "second",
                route_revision: row.route_revision_id,
                price_revision_id: row.price_revision_id,
              }
            : {
                tiers,
                ...(form.priceMultiplier
                  ? { multiplier: form.priceMultiplier }
                  : {}),
              };
        models.push({
          id: row.id,
          name: row.name,
          vendor: row.plugin_id ?? row.protocol,
          kind: row.kind,
          ...controls(row.kind, form, native),
          pricing_hint,
        });
      }
      return { price_revision: prices.revision, models };
    });
  }
}
