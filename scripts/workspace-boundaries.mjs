import { fileURLToPath } from "node:url";

// Entries are workspace package names without @fumiao/, or one specific export.
const media = ["plugin-sdk", "image-import", "media-runtime"];
const layers = {
  "packages/plugin-sdk": [],
  "packages/web-compat": [],
  "packages/image-import": [],
  "packages/media-runtime": ["plugin-sdk", "image-import"],
  "packages/platform": media,
  "packages/original-api": [...media, "platform", "web-compat"],
  "apps/web": ["plugin-sdk", "web-compat", "original-api/asset-limits"],
};

// These exact releases can still own jobs or node registrations in an upgraded database.
const historicalAdapters = [
  ...["chat", "flow", "gpu", "images", "muse"].map(
    (id) => `plugin-${id}/legacy-releases.js`,
  ),
  "plugin-gpu/paired-agent.js",
];
const registryFile = fileURLToPath(
  new URL("../packages/platform/src/plugins.ts", import.meta.url),
);
const namespace = "@fumiao/";
const packageName = (entry) => entry.split("/")[0];

export function workspacePolicy(path, manifest, libraries) {
  const allowed =
    layers[path] ??
    (path.startsWith("plugins/")
      ? media
      : (path === "." || path.startsWith("apps/"))
        ? libraries
        : undefined);
  if (!allowed)
    throw new Error(
      `Declare the layer for ${path} in scripts/workspace-boundaries.mjs`,
    );
  const historical = path === "packages/platform" ? historicalAdapters : [];
  const targets = new Set([...allowed, ...historical].map(packageName));
  for (const group of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
  ]) {
    for (const [name, version] of Object.entries(manifest[group] ?? {})) {
      const expected = name.startsWith(namespace) ? "workspace:*" : "catalog:";
      if (version !== expected)
        throw new Error(
          `${path}/package.json must declare ${name} as ${expected} in ${group}`,
        );
      if (
        name.startsWith(namespace) &&
        !targets.has(name.slice(namespace.length))
      )
        throw new Error(
          `${path}/package.json cannot depend on ${name} across its layer`,
        );
    }
  }
  return allowed;
}

export const workspaceImportRule = {
  meta: {
    schema: [{ type: "array", items: { type: "string" } }],
    messages: {
      forbidden: "{{source}} crosses this workspace's dependency boundary.",
    },
  },
  create(context) {
    const allowed = new Set(context.options[0]);
    const inRegistry = context.physicalFilename === registryFile;
    function check(source, lazy = false) {
      const value =
        source?.type === "TemplateLiteral" && source.expressions.length === 0
          ? source.quasis[0].value.cooked
          : source?.value;
      if (typeof value !== "string" || !value.startsWith(namespace)) return;
      const entry = value.slice(namespace.length);
      if (allowed.has(packageName(entry)) || allowed.has(entry)) return;
      if (lazy && inRegistry && historicalAdapters.includes(entry)) return;
      context.report({
        node: source,
        messageId: "forbidden",
        data: { source: value },
      });
    }
    return {
      "ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, TSImportType":
        (node) => check(node.source),
      ImportExpression: (node) => check(node.source, true),
      "CallExpression[callee.name='require']": (node) =>
        check(node.arguments[0]),
      TSExternalModuleReference: (node) => check(node.expression),
    };
  },
};
