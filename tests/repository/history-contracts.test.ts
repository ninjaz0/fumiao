import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(new URL("../../scripts/check-history-contracts.mjs", import.meta.url));

type Fixture = { cwd: string; write(name: string, value: string): void };

function comparison(t: TestContext, change: (fixture: Fixture) => void) {
  const cwd = mkdtempSync(join(tmpdir(), "fumiao-history-contracts-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "--quiet");
  const commit = () => {
    git("add", "--all");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
      "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "test fixture");
    return git("rev-parse", "HEAD");
  };
  mkdirSync(join(cwd, "baseline/production/static"), { recursive: true });
  mkdirSync(join(cwd, "migrations"));
  const write = (name: string, value: string) => writeFileSync(join(cwd, name), value);
  write("baseline/production/static/studio.css", "body {}");
  write("baseline/production/manifest.json", '{"name":"original"}');
  write("migrations/001_start.sql", "SELECT 1;");
  write("migrations/003_tail.sql", "SELECT 3;");
  const base = commit();
  change({ cwd, write });
  const head = commit();
  return spawnSync(process.execPath, [checker, base, head], { cwd, encoding: "utf8" });
}

test("accepts new tail migrations and unrelated edits", (t) => {
  const result = comparison(t, ({ write }) => {
    write("migrations/004_next.sql", "SELECT 4;");
    write("baseline/README.md", "Notes");
  });
  assert.equal(result.status, 0, result.stderr);
});

test("rejects changing a pinned asset together with its manifest", (t) => {
  const result = comparison(t, ({ write }) => {
    write("baseline/production/static/studio.css", "body { color: red; }");
    write("baseline/production/manifest.json", '{"name":"updated"}');
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /pinned production baseline.*baseline\/production\/manifest\.json/);
  assert.match(result.stderr, /pinned production baseline.*baseline\/production\/static\/studio\.css/);
});

test("rejects editing the byte content of an applied migration", (t) => {
  const result = comparison(t, ({ write }) => write("migrations/001_start.sql", "SELECT 2;"));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /existing migration.*migrations\/001_start\.sql/);
});

test("rejects renaming an applied migration", (t) => {
  const result = comparison(t, ({ cwd }) => renameSync(
    join(cwd, "migrations/001_start.sql"), join(cwd, "migrations/004_renamed.sql"),
  ));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /existing migration.*migrations\/001_start\.sql/);
});

test("rejects inserting a migration before the last applied filename", (t) => {
  const result = comparison(t, ({ write }) => write("migrations/002_inserted.sql", "SELECT 2;"));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /migrations\/002_inserted\.sql.*migrations\/003_tail\.sql/);
});
