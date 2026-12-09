// node --import tsx verification/invariants/wallet-sql.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { creditUnits, formatCredits } from "@fumiao/plugin-sdk/credit-amount.js";

const source = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const settle = (b, h, q, c) => [b-c,h-q];
const definitions = [
  {name:"hold",path:"accept.ts", pattern:/SET held=held\+/, arity:2,
    amounts:h => Array.from({length:8}, (_,q) => [q,h]),
    expected:(b,h,q) => b-h >= q ? [b,h+q] : null},
  {name:"executor-release",path:"executor.ts", pattern:/SET held = held -/, arity:2,
    amounts:h => Array.from({length:8}, (_,q) => [q,h]),
    expected:(b,h,q) => h >= q ? [b,h-q] : null},
  {name:"moderation-release",path:"moderation-rewrite.ts", pattern:/SET held = held -/, arity:2,
    amounts:h => Array.from({length:8}, (_,q) => [q,h]),
    expected:(b,h,q) => h >= q ? [b,h-q] : null},
  {name:"adjustment",path:"platform.ts", pattern:/SET balance=balance\+/, arity:2,
    amounts:() => Array.from({length:15}, (_,q) => [q-7,0]),
    expected:(b,h,q) => b+q >= h ? [b+q,h] : null},
  {name:"settle",path:"platform.ts", pattern:/SET held=held-/, arity:3,
    amounts:h => Array.from({length:h+1}, (_,q) => Array.from({length:q+1}, (_,c) => [q,c])).flat(),
    expected:settle},
];

const ddl = source("migrations/001_platform.sql");
const wallets = /^CREATE TABLE wallets[^\n]+;$/m.exec(ddl)?.[0];
assert(wallets, "Cannot identify wallets DDL");
assert(wallets.includes(" REFERENCES workspaces"), "Revisit fixture parent");
const precise = source("migrations/056_credit_precision.sql")
  .match(/^ALTER TABLE wallets\s[^;]+;/m)?.[0];
assert(precise, "Cannot identify wallet precision migration");
const db = new PGlite();
const id = "00000000-0000-0000-0000-000000000001";
const counters = {};
try {
  await db.exec("CREATE TABLE workspaces(id uuid PRIMARY KEY);\n" + wallets + "\n" + precise);
  await db.query("INSERT INTO workspaces VALUES ($1)", [id]);
  await db.query("INSERT INTO wallets(workspace_id) VALUES($1)", [id]);
  for (const {name,path,pattern,arity,amounts,expected} of definitions) {
    const hits = Array.from(source("packages/platform/src/" + path)
      .matchAll(/"(UPDATE wallets SET [^"]+ RETURNING balance,\s*held)"/g), hit => hit[1])
      .filter(sql => pattern.test(sql));
    assert.equal(hits.length, 1, name);
    const sql = hits[0];
    let states = 0, accepted = 0;
    // Use actual trillionth units, not merely integral credits.
    for (let b=0; b<=6; b++) for (let h=0; h<=b; h++) {
      for (const [q,c] of amounts(h)) {
        await db.query("UPDATE wallets SET balance=$2, held=$3 WHERE workspace_id=$1",
          [id,formatCredits(BigInt(b)),formatCredits(BigInt(h))]);
        const params = [id,formatCredits(BigInt(q))];
        if (arity === 3) params.push(formatCredits(BigInt(c)));
        const result = await db.query(sql, params);
        const target = expected(b,h,q,c);
        const found = result.rows.map(row => [creditUnits(row.balance), creditUnits(row.held)]);
        assert.deepEqual(found, target === null ? [] : [target.map(BigInt)],
          JSON.stringify({name,b,h,q,c}));
        states++;
        if (target !== null) accepted++;
      }
    }
    counters[name] = {states, accepted, guardRejected:states-accepted};
  }
  // Demonstrate that successful single-row algebra does not make the raw
  // statement sufficient without its reservation precondition.
  await db.query("UPDATE wallets SET balance=0, held=0 WHERE workspace_id=$1", [id]);
  const sql = /"(UPDATE wallets SET held=held-\$2,balance=balance-\$3[^"]+)"/
    .exec(source("packages/platform/src/platform.ts"))?.[1];
  assert(sql);
  await assert.rejects(db.query(sql, [id,formatCredits(1n),formatCredits(0n)]), {code:"23514"});
} finally { await db.close(); }
console.log(JSON.stringify({counters,reservationPreconditionViolationSqlstate:"23514"}, null, 2));
