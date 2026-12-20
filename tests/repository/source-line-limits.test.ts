import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../", import.meta.url);
const manifest = "tests/repository/source-line-limits.json";
const limits: Record<string, number> = JSON.parse(readFileSync(new URL(manifest, root), "utf8"));
const guide = "https://github.com/ninjaz0/fumiao/blob/main/docs/GOVERNANCE.md#大文件行数上限";
const maxUnusedLines = 5;

function lineCount(source: string) {
  const lines = source.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines.length;
}

test("line counts include blank lines and a final line without a newline", () => {
  assert.equal(lineCount(""), 0);
  assert.equal(lineCount("a\n\n"), 2);
  assert.equal(lineCount("a\r\nb\r\n"), 2);
  assert.equal(lineCount("a\nb"), 2);
});

test("the source line limit manifest is not empty", () => {
  assert.ok(Object.keys(limits).length > 0, `Missing line limits in ${manifest}`);
});

for (const [file, limit] of Object.entries(limits)) {
  test(`source line limit: ${file}`, (t) => {
    const path = new URL(file, root);
    assert.ok(Number.isSafeInteger(limit) && limit >= 0, `Invalid limit for ${file} in ${manifest}`);
    assert.ok(existsSync(path), `Missing source file: ${file}. Update ${manifest} after a rename.`);
    const actual = lineCount(readFileSync(path, "utf8"));
    const counts = `${file}: ${actual} lines (limit ${limit}).`;
    assert.ok(actual <= limit, `${counts} Split the file instead of raising the limit. ${guide}`);
    if (actual < limit) {
      const message = `${counts} Lower the limit to ${actual} in ${manifest}. ${guide}`;
      assert.ok(limit - actual <= maxUnusedLines, message);
      t.diagnostic(message);
    }
  });
}

const base = process.env.BASE_SHA;
if (base) {
  test("existing source files cannot lose or raise their line limits", (t) => {
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: root, encoding: "utf8" });
    if (!git("ls-tree", "--name-only", base, "--", manifest)) {
      t.diagnostic(`No previous limits to compare. ${base} predates ${manifest}.`);
      return;
    }
    const previous: Record<string, number> = JSON.parse(git("show", `${base}:${manifest}`));
    for (const [file, limit] of Object.entries(previous)) {
      if (!existsSync(new URL(file, root))) continue;
      assert.ok(Object.hasOwn(limits, file), `Restore the limit for ${file} in ${manifest}. ${guide}`);
      assert.ok(
        limits[file] <= limit,
        `${file}: split the file instead of raising the limit from ${limit} to ${limits[file]}. ${guide}`,
      );
    }
  });
}
