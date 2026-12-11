import assert from "node:assert/strict";
import test from "node:test";
import type { Sql } from "../../packages/platform/src/db.js";
import { checkStudio } from "../../packages/platform/src/studio-runtime.js";

test("Studio startup gives the current bootstrap command when there is no active administrator", async () => {
  const environment = {
    DATABASE_URL: "postgresql://synthetic.invalid/studio",
    REDIS_URL: "redis://synthetic.invalid/1",
    ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
    S3_BUCKET: "synthetic-studio",
  };
  const bootstrap = "Studio has no active administrator. Check DATABASE_URL, import the existing workspace, or run pnpm bootstrap for a new installation";
  const cases = [
    { source: undefined, imported: false, message: bootstrap },
    { source: "synthetic-import", imported: true, message: bootstrap },
    {
      source: "synthetic-import",
      imported: false,
      message: "Studio is missing the expected import 'synthetic-import'. Check DATABASE_URL and complete pnpm import:legacy before starting",
    },
  ];
  for (const { source, imported, message } of cases) {
    for (const original_workspace of [false, true]) {
      const row = { initialized: false, imported, original_workspace };
      const db = { query: async () => ({ rows: [row] }) } as Sql;
      await assert.rejects(
        checkStudio({ db }, { ...environment, STUDIO_LEGACY_SOURCE: source }),
        { message },
      );
    }
  }
});
