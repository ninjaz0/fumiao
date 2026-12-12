import assert from "node:assert/strict";
import test from "node:test";
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";

test("declared sibling modules resolve by package name and reject relative imports", async () => {
  const lint = new ESLint({
    overrideConfig: [
      tseslint.configs.disableTypeChecked,
      { rules: { "import-x/no-unresolved": "error" } },
    ],
  });
  const filePath = "packages/original-api/src/jobs.ts";
  for (const module of ["db", "catalog"]) {
    const paths = [
      `@fumiao/platform/${module}.js`,
      `../../platform/src/${module}.js`,
      "./request.js",
      "./missing-sibling-fixture.js",
    ];
    for (const statement of [
      (p: string) => `import "${p}"`,
      (p: string) => `export * from "${p}"`,
      (p: string) => `void import("${p}")`,
    ]) {
      const source = paths.map(statement).join("\n");
      const [result] = await lint.lintText(source, { filePath });
      assert.deepEqual(
        result.messages.map(({ line, ruleId, messageId }) => [line, ruleId, messageId]),
        [[2, "workspace/imports", "relative"], [4, "import-x/no-unresolved", "unresolved"]],
        source,
      );
    }
  }
});

test("workspace boundaries cover type imports, re-exports and lazy frozen adapters", async () => {
  // The paths select the real workspace rules. Parse each in-memory snippet
  // directly so CI's type-aware parser cannot substitute the file on disk.
  const lint = new ESLint({
    overrideConfig: tseslint.configs.disableTypeChecked,
  });
  const cases = [
    [
      "packages/image-import/src/index.ts",
      'type A = import("@fumiao/platform/platform.js").Actor',
      true,
    ],
    [
      "apps/web/studio/api.ts",
      'export * from "@fumiao/original-api/identity.js"',
      true,
    ],
    [
      "apps/web/studio/api.ts",
      'export * from "@fumiao/original-api/asset-limits"',
      false,
    ],
    [
      "packages/platform/src/plugins.ts",
      'void import("@fumiao/plugin-flow/legacy-releases.js")',
      false,
    ],
    [
      "packages/platform/src/plugins.ts",
      'import "@fumiao/plugin-flow/legacy-releases.js"',
      true,
    ],
    [
      "packages/platform/src/plugins.ts",
      'void import("@fumiao/plugin-flow/index.js")',
      true,
    ],
    [
      "packages/platform/src/catalog.ts",
      'void import("@fumiao/plugin-flow/legacy-releases.js")',
      true,
    ],
    [
      "packages/image-import/src/index.ts",
      'type P = import("../../platform/src/platform.js").Platform',
      true,
    ],
    [
      "packages/image-import/src/index.ts",
      'void require("../../platform/src/db.js")',
      true,
    ],
    [
      "packages/image-import/src/index.ts",
      'export * from "../../platform/src/db.js"',
      true,
    ],
    [
      "packages/image-import/src/index.ts",
      "void import(`../../platform/src/db.js`)",
      true,
    ],
    [
      "packages/image-import/src/index.ts",
      'type P = import("./provider.js").ProviderImageInfo',
      false,
    ],
    [
      "plugins/chat/src/index.ts",
      'type P = import("@fumiao/image-import/limits.js").P',
      true,
    ],
  ] as const;
  for (const [filePath, source, forbidden] of cases) {
    const [result] = await lint.lintText(source, { filePath });
    assert.equal(result.fatalErrorCount, 0, filePath);
    assert.equal(
      result.messages.some((m) => m.ruleId === "workspace/imports"),
      forbidden,
      filePath + " " + source,
    );
  }
});
