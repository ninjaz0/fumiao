import { dirname, relative, resolve, sep } from "node:path";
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
const root = fileURLToPath(new URL("../", import.meta.url));
const registryFile = resolve(root, "packages/platform/src/plugins.ts");
const namespace = "@fumiao/";
const packageName = (entry) => entry.split("/")[0];

export function workspacePolicy(path, manifest, libraries) {
  const allowed =
    layers[path] ??
    (path.startsWith("plugins/")
      ? media
      : path === "." || path.startsWith("apps/")
        ? libraries
        : undefined);
  if (!allowed)
    throw new Error(
      `Declare the layer for ${path} in scripts/workspace-boundaries.mjs`,
    );
  const historical = path === "packages/platform" ? historicalAdapters : [];
  const entries = [...allowed, ...historical];
  const targets = new Set(entries.map(packageName));
  const declared = new Set();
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
      if (!name.startsWith(namespace)) continue;
      const target = name.slice(namespace.length);
      declared.add(target);
      if (!targets.has(target))
        throw new Error(
          `${path}/package.json cannot depend on ${name} across its layer`,
        );
    }
  }
  return {
    directory: path,
    imports: entries.filter((entry) => declared.has(packageName(entry))),
  };
}

export const workspaceImportRule = {
  meta: {
    schema: [
      {
        type: "object",
        properties: {
          directory: { type: "string" },
          imports: { type: "array", items: { type: "string" } },
        },
        required: ["directory", "imports"],
        additionalProperties: false,
      },
    ],
    messages: {
      forbidden:
        "{{source}} is outside this workspace's declared dependency boundary.",
      relative:
        "Import {{source}} by its package name. Relative paths must stay inside this workspace.",
    },
  },
  create(context) {
    const { directory, imports } = context.options[0];
    const allowed = new Set(imports);
    const owner = resolve(root, directory);
    const importer = dirname(context.physicalFilename);
    const inRegistry = context.physicalFilename === registryFile;
    function check(source, lazy = false) {
      const value =
        source?.type === "TemplateLiteral" && source.expressions.length === 0
          ? source.quasis[0].value.cooked
          : source?.value;
      if (typeof value !== "string") return;
      if (/^\.\.?(?:\/|$)/.test(value)) {
        const path = relative(owner, resolve(importer, value));
        if (
          path === ".." ||
          path.startsWith(".." + sep) ||
          path.split(sep).includes("node_modules")
        )
          context.report({
            node: source,
            messageId: "relative",
            data: { source: value },
          });
        return;
      }
      if (!value.startsWith(namespace)) return;
      const entry = value.slice(namespace.length);
      if (allowed.has(packageName(entry))) return;
      if (
        allowed.has(entry) &&
        (!historicalAdapters.includes(entry) || (lazy && inRegistry))
      )
        return;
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
