import { closestGeometry } from "@fumiao/web-compat/image-geometry.js";
import {
  creativeTools,
  type CreativeSession,
} from "@fumiao/web-compat/creative-tools.js";
import {
  hasModelAccess,
  hasStudioPackages,
  listedStudioCatalog,
} from "@fumiao/platform/studio-plugin-profile.js";
import {
  officialOpenAIBase,
  officialImagePlugin,
  officialSpeechPlugin,
  officialChatPlugin,
} from "@fumiao/platform/official-openai.js";
import { ChatProviders } from "@fumiao/platform/chat-providers.js";
import { StudioCatalog } from "@fumiao/platform/catalog.js";
import { requireValue } from "@fumiao/platform/security.js";
import type { Platform } from "@fumiao/platform/platform.js";
import type { Sql } from "@fumiao/platform/db.js";
import { resolvePublishedRoute } from "@fumiao/platform/model-access/published-routes.js";
import { imageReferenceLimits } from "@fumiao/platform/model-access/media-form.js";
import {
  creativeCanvasFields,
  parseCanvasDocument,
  type CanvasDocument,
} from "./canvas-draft.js";
import { parseBody } from "./validation.js";

export function parseCreativeCanvas(value: unknown) {
  const body = parseBody(value, creativeCanvasFields, true);
  const session: CreativeSession = {
    id: body.tool,
    ...(body.film && { film: body.film }),
  };
  requireValue(
    !body.film || body.film.end >= body.film.start,
    400,
    "视频时间范围无效",
  );
  // Use the raw document so saved defaults and optional fields are parsed only once.
  const document = parseCanvasDocument(
    (value as { document: unknown }).document,
  );
  requireValue(
    !document.director &&
      document.nodes.length <= (session.id === "video-generate" ? 52 : 16) &&
      document.edges.length <= 12 &&
      !document.nodes.some(
        (n) => n.active_job || n.extension || n.asset_packs?.length,
      ),
    400,
    "工具初始节点无效",
  );
  return {
    session,
    uid: String(body.uid),
    document,
    title: creativeTools[session.id].title,
  };
}

// Resolve the same selected services as admission. Only public catalog ids leave the server.
export async function creativeModelIds(
  p: Platform,
  sql: Sql,
  workspace: string,
  speech = false,
) {
  const effective = await new StudioCatalog(p.db).effective(sql, workspace);
  const listed = await listedStudioCatalog(sql);
  const legacy = await sql.query(
    `SELECT m.catalog_id,c.plugin_id,c.config FROM models m JOIN connections c ON c.id=m.connection_id
     JOIN ${listed} s ON s.id=m.catalog_id AND (s.plugin_id,s.plugin_version)=(c.plugin_id,c.plugin_version)
     LEFT JOIN model_permissions mp ON (mp.workspace_id,mp.model_id)=($1,m.id)
     WHERE c.enabled AND COALESCE(mp.enabled,true) AND (c.plugin_id='compatible-images' OR ($2 AND c.plugin_id='tts-commercial'))
     ${(await hasStudioPackages(sql)) ? "AND studio_service_selected(m.catalog_id,c.id)" : ""}`,
    [workspace, speech],
  );
  const voices = new Set<string>();
  const image = new Set<string>(),
    chat = new Set<string>();
  for (const r of legacy.rows) {
    if (
      speech &&
      effective[r.catalog_id] &&
      officialSpeechPlugin(r.plugin_id, r.catalog_id, p.vault.open(r.config))
    )
      voices.add(r.catalog_id);
    if (
      effective[r.catalog_id] &&
      officialImagePlugin(r.plugin_id, p.vault.open(r.config))
    )
      image.add(r.catalog_id);
  }
  const published = new Set<string>();
  if (await hasModelAccess(sql)) {
    const native = await sql.query(
      `SELECT r.catalog_id,r.purpose,r.protocol,cr.config,c.enabled,
      COALESCE(mp.enabled,true) AS permitted FROM model_access_publications pub
      JOIN model_access_route_revisions r ON r.id=pub.route_revision_id
      JOIN model_access_connection_revisions cr ON cr.id=r.connection_revision_id
      JOIN connections c ON c.id=r.connection_id AND NOT c.removed
      LEFT JOIN model_permissions mp ON (mp.workspace_id,mp.model_id)=($1,r.model_id)`,
      [workspace],
    );
    for (const r of native.rows) {
      published.add(r.catalog_id);
      image.delete(r.catalog_id);
      if (
        r.enabled &&
        r.permitted &&
        effective[r.catalog_id] &&
        ["openai-images", "openai-chat"].includes(r.protocol) &&
        officialOpenAIBase(p.vault.open(r.config).base_url, true)
      )
        (r.purpose === "image" ? image : chat).add(r.catalog_id);
    }
  }
  if (
    (
      await sql.query(
        `SELECT 1 FROM ${listed} WHERE plugin_id='compatible-chat' LIMIT 1`,
      )
    ).rows.length
  ) {
    for (const c of (await new ChatProviders(p).read(sql)).values()) {
      if (c.configured && c.row?.enabled !== false && officialChatPlugin(c))
        for (const id of c.provider.models)
          if (effective[id] && !published.has(id)) chat.add(id);
    }
  }
  return {
    image: [...image],
    chat: [...chat],
    ...(speech && { speech: [...voices] }),
  };
}

// Bind a runnable model when the draft is created so the UI and scoped CLI
// submit the same references, aspect and quote when reopening the canvas.
export async function configureCreativeOutput(
  p: Platform,
  sql: Sql,
  workspace: string,
  doc: CanvasDocument,
) {
  const output = doc.nodes.find(
    (n) => n.id === "tool-output" && n.type === "image" && !n.workbench,
  );
  if (!output) return;
  const refs = doc.edges.filter((edge) => edge.target === output.id).length;
  const speaker = doc.nodes.find((n) => n.id === "tool-speaker");
  const { image, speech } = await creativeModelIds(
    p,
    sql,
    workspace,
    !!speaker,
  );
  const line = speaker?.dialogue_lines?.[0];
  if (line && speech?.length && !speech.includes(line.model || ""))
    line.model = speech[0];
  const models = image.includes(output.params.model)
    ? [output.params.model, ...image.filter((id) => id !== output.params.model)]
    : image;
  for (const id of models) {
    const route = await resolvePublishedRoute(sql, id);
    const limits = route
      ? imageReferenceLimits(route.capabilities)
      : { min: 0, max: 8 };
    if (refs < limits.min || refs > limits.max) continue;
    output.params.model = id;
    if (route) {
      const ratio = output.params.ratio;
      const [w, h] = ratio.split(":").map(Number);
      const aspect = closestGeometry(
        route.capabilities.aspect_ratios,
        "ratio",
        w,
        h,
      );
      const size =
        !aspect &&
        closestGeometry(
          route.capabilities.sizes,
          "pixels",
          (1024 * w) / h,
          1024,
        )?.value;
      output.extra_params = {
        ...(size && { size }),
        ...(aspect && { aspect_ratio: aspect.value }),
        ...output.extra_params,
      };
    }
    return;
  }
}
