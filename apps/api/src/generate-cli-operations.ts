import "reflect-metadata";
import { readFile, writeFile } from "node:fs/promises";
import { listRegisteredOriginalRoutes } from "./original.js";
import { TOKEN_REST_ALLOWLIST } from "@fumiao/original-api/tokens.js";

const retired = new Set([
  "DELETE /api/asset-packs/:key",
  "POST /api/asset-packs",
  "POST /api/asset-packs/:key/lock",
  "POST /api/asset-packs/:key/turnaround",
  "POST /api/asset-packs/:key/unlock",
  "POST /api/canvases/:key/proposals",
  "POST /api/canvases/:key/proposals/:pid/apply",
  "POST /api/canvases/:key/proposals/:pid/reject",
  "POST /api/invites",
  "POST /api/invites/:i/revoke",
  "PUT /api/asset-packs/:key",
  "PUT /api/asset-packs/:key/scope",
]);
const nativeCommands = new Set(["POST /api/login", "POST /api/logout"]);
const scopeByRoute = new Map(
  TOKEN_REST_ALLOWLIST.map((rule) => [
    `${rule.method} ${rule.template}`,
    rule.scope,
  ]),
);
const operations = Object.fromEntries(
  listRegisteredOriginalRoutes()
    .filter(({ template }) =>
      /^\/(api(?:\/|$)|media\/|avatars\/|connect\/|health$)/.test(template),
    )
    .map(({ method, template }) => `${method} ${template}`)
    .filter((key) => !retired.has(key) && !nativeCommands.has(key))
    .sort()
    .map((key) => [
      key,
      key.endsWith(" /api/mcp") ? "mcp:use" : (scopeByRoute.get(key) ?? null),
    ]),
);
const file = new URL("../../cli/operations.json", import.meta.url);
const content = JSON.stringify(operations, null, 2) + "\n";
if (process.argv.includes("--check")) {
  if ((await readFile(file, "utf8")) !== content) {
    throw new Error("Studio CLI 命令目录需要更新。运行 pnpm cli:generate");
  }
} else {
  await writeFile(file, content);
}
