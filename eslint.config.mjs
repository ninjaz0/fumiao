import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import importX, { createNodeResolver } from "eslint-plugin-import-x";
import tseslint from "typescript-eslint";
import { workspaceImportRule, workspacePolicy } from "./scripts/workspace-boundaries.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const workspaces = ["apps", "packages", "plugins"].flatMap((group) =>
  readdirSync(join(root, group))
    .map((name) => `${group}/${name}`)
    .filter((path) => existsSync(join(root, path, "package.json")))
    .map((path) => ({ path, manifest: JSON.parse(readFileSync(join(root, path, "package.json"), "utf8")) })),
);

// Workspace packages are imported by name. A relative path into another
// package bypasses its exports and its declared dependencies.
const relative = {
  regex: "^(\\.\\./)+(apps|packages|plugins)/",
  message: "Import workspace packages by name, e.g. @fumiao/platform/db.js.",
};
const libraries = workspaces.filter(({ path }) => !path.startsWith("apps/"))
  .map(({ manifest }) => manifest.name.slice("@fumiao/".length));

workspacePolicy(
  ".",
  JSON.parse(readFileSync(join(root, "package.json"), "utf8")),
  workspaces.map(({ manifest }) => manifest.name.slice("@fumiao/".length)),
);

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/.next/**",
      "**/build/**",
      "**/package/**",
      "baseline/**",
      ".runtime-advanced/**",
      "apps/web/next-env.d.ts",
    ],
  },
  {
    files: ["**/*.{ts,tsx,mjs}"],
    languageOptions: { parser: tseslint.parser },
    plugins: { workspace: { rules: { imports: workspaceImportRule } }, "import-x": importX, "@typescript-eslint": tseslint.plugin },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "no-restricted-imports": ["error", { patterns: [relative] }],
      "import-x/no-extraneous-dependencies": ["error", { packageDir: [root] }],
      "import-x/no-self-import": "error",
    },
  },
  // A dropped promise loses its error; in a worker that is a job stuck in
  // its queue. `void` marks the ones that report failures themselves.
  ...[
    ["apps/web/tsconfig.json", ["apps/web/**/*.{ts,tsx}"]],
    ["tsconfig.json", ["{apps/api,apps/worker,packages,plugins,scripts,tests}/**/*.ts"]],
  ].map(([project, files]) => ({
    files,
    languageOptions: { parserOptions: { project, tsconfigRootDir: root } },
    rules: {
      "@typescript-eslint/no-floating-promises": [
        "error",
        {
          allowForKnownSafeCalls: [
            { from: "package", package: "node:test", name: ["test", "it", "describe"] },
          ],
        },
      ],
      "@typescript-eslint/no-misused-promises": [
        "error",
        { checksVoidReturn: { attributes: false } },
      ],
      "@typescript-eslint/await-thenable": "error",
    },
  })),
  // Every workspace declares what it imports.
  ...workspaces.map(({ path, manifest }) => ({
    files: [`${path}/**/*.{ts,tsx,mjs}`],
    settings: {
      "import-x/extensions": [".ts", ".tsx", ".js", ".mjs"],
      "import-x/resolver-next": [createNodeResolver({
        extensions: [".ts", ".tsx", ".js", ".mjs", ".json"],
        extensionAlias: { ".js": [".js", ".ts", ".tsx"] },
      })],
    },
    rules: {
      "import-x/no-extraneous-dependencies": ["error", { packageDir: [join(root, path)] }],
      "workspace/imports": ["error", workspacePolicy(path, manifest, libraries)],
      "import-x/no-relative-packages": "error",
      "import-x/no-cycle": ["error", { ignoreExternal: true }],
    },
  })),
  // Tests reach into applications, which export nothing. Their mock HTTP
  // servers, like the example plugin servers, take async request handlers.
  { files: ["tests/**"], rules: { "no-restricted-imports": "off" } },
  {
    files: ["tests/**", "plugins/example-*/**"],
    rules: {
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: false }],
    },
  },
);
