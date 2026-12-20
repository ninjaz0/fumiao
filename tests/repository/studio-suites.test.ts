import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { studioExclusions, studioSuites } from "../../scripts/studio-suites.ts";
import { runStudioSuites } from "../../scripts/test-studio.ts";

test("a stalled Studio command reports its file and mode at the deadline", async () => {
  await assert.rejects(
    runStudioSuites(
      [
        {
          runner: [process.execPath, "-e", "setTimeout(() => {}, 5000)"],
          files: ["stalled.ts"],
          args: ["--routes"],
        },
      ],
      100,
    ),
    /tests\/integration\/stalled\.ts --routes timed out after 100 ms/,
  );
});

test("Studio stops at the first nonzero exit and preserves its status", async () => {
  const status = await runStudioSuites([
    { runner: [process.execPath, "-e", "process.exit(7)"], files: ["failure.ts"] },
    { runner: ["must-not-run"], files: ["next.ts"] },
  ]);
  assert.equal(status, 7);
});

test("every integration file is run by test:studio, imported by a suite, or explicitly excluded", async () => {
  const root = fileURLToPath(new URL("../integration/", import.meta.url));
  const files = new Set(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(root, join(entry.parentPath, entry.name))),
  );
  const entries = new Set(studioSuites.flatMap((suite) => suite.files));
  for (const file of entries) assert.ok(files.has(file), `Missing Studio suite: ${file}`);
  for (const [file, reason] of Object.entries(studioExclusions)) {
    assert.ok(reason.trim(), `Missing exclusion reason for ${file}`);
    assert.ok(files.has(file), `Stale Studio exclusion: ${file}`);
    assert.ok(!entries.has(file), `Suite is also excluded: ${file}`);
  }

  // Resolve transitive imports (including .js -> .ts) without running tests.
  // Stop at excluded suites so their helpers can't count as Studio coverage.
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: [...entries],
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    external: Object.keys(studioExclusions).map((file) => "./" + file),
    outdir: "out",
    write: false,
    metafile: true,
  });
  const unlisted = [...files].filter(
    (file) => !Object.hasOwn(metafile.inputs, file) && !Object.hasOwn(studioExclusions, file),
  );
  assert.deepEqual(unlisted, [], "Register unlisted integration files in scripts/studio-suites.ts");
});
