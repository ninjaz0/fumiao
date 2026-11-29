import { build } from "esbuild";
import { chatStreaming } from "@fumiao/plugin-chat/stream.js";
const manifest = structuredClone(chatStreaming.manifest);
manifest.version = process.argv[2];
for (const p of manifest.chat.providers) delete p.credentialFallback;
const sol = structuredClone(manifest.models.find((m) => m.id === "gpt-4.1"));
sol.id = "gpt-6.2-sol";
sol.label = "GPT-6.2 Sol";
sol.studio.order = 7;
sol.studio.priceOrder = 52;
sol.studio.descriptor.label = "GPT-6.2 Sol · 高思考";
sol.studio.descriptor.default_agent = true;
delete sol.inputSchema.properties.temperature;
manifest.models.push(sol);
const official = manifest.chat.providers.find((p) => p.id === "openai");
official.models.push(sol.id);
official.responsesModels = [sol.id];
manifest.configSchema.properties.baseUrl.pattern = "^https://";
const origins = manifest.chat.providers.map(
  (p) => new URL(p.defaultConfig.baseUrl).origin,
);
const compiled = await build({
  entryPoints: ["plugins/compatible-chat/package/policy.js"],
  bundle: true,
  platform: "browser",
  format: "iife",
  globalName: "policy",
  target: "es2022",
  minify: true,
  write: false,
  legalComments: "none",
});
manifest.chat.sandbox = {
  tools: true,
  program:
    "(()=>{" + compiled.outputFiles[0].text + ";return policy.default})()",
  origins,
};
process.stdout.write(
  JSON.stringify({
    manifest,
    contributes: {
      version: 1,
      hostCapabilities: ["http", "secrets"],
      http: { origins },
    },
  }),
);
