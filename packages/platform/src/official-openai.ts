import { one, type Sql } from "./db.js";
import type { Platform } from "./platform.js";
import type { FrozenModelRoute } from "./model-access/publication.js";
import type { ChatConnection } from "./chat-providers.js";

// The historical image adapter appends v1 itself. Native routes use a versioned base.
export function officialOpenAIBase(base: unknown, versioned: boolean) {
  return (
    typeof base === "string" &&
    base.replace(/\/+$/, "") ===
      (versioned ? "https://api.openai.com/v1" : "https://api.openai.com")
  );
}
export function officialImagePlugin(
  plugin: unknown,
  config: Record<string, unknown>,
) {
  return (
    plugin === "compatible-images" && officialOpenAIBase(config.baseUrl, false)
  );
}
export function officialSpeechPlugin(
  plugin: unknown,
  model: unknown,
  config: Record<string, unknown>,
) {
  return (
    plugin === "tts-commercial" &&
    (model === "tts-1" || model === "gpt-4o-mini-tts") &&
    officialOpenAIBase(config.baseUrl, false)
  );
}
export function officialChatPlugin(c?: ChatConnection) {
  return (
    c?.plugin.manifest.id === "compatible-chat" &&
    c.provider.id === "openai" &&
    officialOpenAIBase(
      c.config.baseUrl || c.provider.defaultConfig.baseUrl,
      true,
    )
  );
}
export async function officialNativeRoute(
  sql: Sql,
  p: Platform,
  route: FrozenModelRoute,
) {
  if (route.protocol !== "openai-chat" && route.protocol !== "openai-images")
    return false;
  const row = await one(
    sql,
    "SELECT config FROM model_access_connection_revisions WHERE id=$1",
    [route.connectionRevisionId],
  );
  return !!row && officialOpenAIBase(p.vault.open(row.config).base_url, true);
}
