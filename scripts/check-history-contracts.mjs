import { execFileSync } from "node:child_process";

const production = "baseline/production/";
const migrationPath = /^migrations\/[^/]+\.sql$/;

function entries(ref) {
  const options = { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] };
  const commit = execFileSync("git", ["rev-parse", "--verify", "--end-of-options",
    `${ref}^{commit}`], options).trim();
  const tree = execFileSync("git", ["ls-tree", "--full-tree", "-rz", commit, "--",
    "baseline/production", "migrations"], options);
  return new Map(tree.split("\0").filter(Boolean).map((entry) => {
    const tab = entry.indexOf("\t");
    return [entry.slice(tab + 1), entry.slice(0, tab)];
  }));
}

function violations(base, head) {
  const problems = [];
  const paths = new Set([...base.keys(), ...head.keys()]);
  const lastMigration = [...base.keys()].filter((path) => migrationPath.test(path)).sort().at(-1);
  for (const path of paths) {
    if (base.get(path) === head.get(path)) continue;
    if (path.startsWith(production)) {
      problems.push(`Do not change the pinned production baseline: ${path}`);
    } else if (migrationPath.test(path)) {
      if (base.has(path)) {
        problems.push(`Do not change or remove an existing migration: ${path}. Add a follow-up migration instead.`);
      } else if (lastMigration && path < lastMigration) {
        problems.push(`New migration ${path} must sort after ${lastMigration}.`);
      }
    }
  }
  return problems;
}

const [base, head, ...extra] = process.argv.slice(2);
if (!base || !head || extra.length) {
  console.error("Usage: node scripts/check-history-contracts.mjs <base-commit> <head-commit>");
  process.exitCode = 2;
} else {
  try {
    const problems = violations(entries(base), entries(head));
    for (const problem of problems) console.error(problem);
    process.exitCode = problems.length ? 1 : 0;
  } catch (error) {
    console.error(`Cannot compare history contracts: ${error.message}`);
    process.exitCode = 2;
  }
}
