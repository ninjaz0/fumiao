// node --import tsx verification/invariants/replay.mjs [--require-universal]
// Uses installed workspace dependencies and a fresh, in-memory PostgreSQL (PGlite).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { creditUnits, formatCredits } from "@fumiao/plugin-sdk/credit-amount.js";
import { tokenCost } from "@fumiao/platform/credit-amount.js";
import { mediaCharge } from "@fumiao/platform/model-access/media-billing.js";
import { compareQueueIds, scheduleSlots } from "@fumiao/platform/queue-math.js";

const unit = 10n ** 12n;
let roundtrips = 0, rates = 0, charges = 0;
for (const sign of [-1n, 1n])
  for (const major of [0n, 1n, 17n, 10n**19n-1n, 10n**38n])
    for (const minor of [0n, 1n, 9n, 10n, 99n, 100n, unit/2n, unit-1n]) {
      const u = sign*(major*unit+minor);
      const formatted = formatCredits(u);
      assert.equal(creditUnits(formatted), u);
      assert.match(formatted, /^-?(?:0|[1-9]\d*)(?:\.\d{0,11}[1-9])?$/);
      assert.notEqual(formatted, "-0");
      roundtrips++;
    }
for (const t of [0n, 1n, 3n, 10n**20n])
  for (const q of [0n, 1n, 123n, 1000000n, 12345678n, 10n**36n]) {
    assert.equal(tokenCost(t, formatCredits(q * 1000000n)), t*q);
    rates++;
  }
for (const meter of ["images", "milliseconds"])
  for (const count of [0, 1, 999, 1000, 1001, Number.MAX_SAFE_INTEGER])
    for (const rate of [0n, 1n, unit/7n, unit+1n])
      for (const held of [0n, 1n, unit, unit*1000n]) {
        const bill = mediaCharge(formatCredits(rate), {[meter]: count}, formatCredits(held));
        const paid = creditUnits(bill.charged), waived = creditUnits(bill.waived);
        const total = rate * BigInt(count) / (meter === "images" ? 1n : 1000n);
        assert.equal(paid, total < held ? total : held);
        assert.equal(paid + waived, total);
        assert(waived >= 0n);
        charges++;
      }
console.log(JSON.stringify({boundaryChecks: {roundtrips,rates,charges}}));

const witnesses = [];
if (compareQueueIds(2,10)<0 && compareQueueIds(10,"11")<0 && compareQueueIds("11",2)<0)
  witnesses.push({claim:"mixed queue comparator is transitive", cycle:[2,10,"11",2]});
const waiting = [2,"2"].map(id => ({id,node:null,kind:"image",model:"demo",status:"queued",input:{}}));
const plans = scheduleSlots({waiting,slots:[],eligible:()=>false,mode:()=>"demo",
  unavailable:job=>typeof job.id, predict:()=>{throw Error("No slots");}});
if (Object.keys(plans).length < waiting.length)
  witnesses.push({claim:"distinct QueueId values always receive distinct result keys",ids:[2,"2"],keys:Object.keys(plans)});

const ddl = readFileSync(new URL("../../migrations/056_credit_precision.sql", import.meta.url),"utf8");
const pgType = /ALTER balance TYPE (numeric\(\d+,\d+\))/.exec(ddl)?.[1];
assert(pgType, "Cannot identify wallet balance type; revisit probe.");
const db = new PGlite();
try {
  const largest = formatCredits(10n**31n-1n);
  const fits = await db.query("SELECT $1::"+pgType+"::text AS amount",[largest]);
  assert.equal(fits.rows[0].amount,largest);
  const beyond = "10000000000000000000";
  assert.equal(formatCredits(creditUnits(beyond)),beyond);
  try { await db.query("SELECT $1::"+pgType,[beyond]); }
  catch (e) {
    if (e.code !== "22003") throw e;
    witnesses.push({claim:"every syntactically valid SDK decimal fits wallet storage", input:beyond,type:pgType,sqlstate:e.code});
  }
} finally { await db.close(); }

console.log(JSON.stringify({counterexamples:witnesses}, null, 2));
// Opt in to red when evaluating these explicitly stronger universal claims.
// Default diagnostic does not require the counterexamples to stay broken.
if (process.argv.includes("--require-universal") && witnesses.length) process.exitCode=1;
