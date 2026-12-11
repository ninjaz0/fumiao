import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import sharp from "sharp";
import {
  generateDerivative,
  materializeDerivativeFromSource,
  type DerivativeRow,
} from "../../packages/platform/src/derivatives.js";
import type { Platform } from "@fumiao/platform/platform.js";

const winner: DerivativeRow = {
  asset_id: "synthetic",
  variant: "thumb",
  state: "ready",
  object_key: "winner",
  mime: "image/webp",
  width: 16,
  height: 16,
  size: 100,
};

type Failure = "none" | "collision" | "database" | "put" | "encode" | "abort";
function harness(mode: "inline" | "worker", failure: Failure, bytes: Buffer) {
  const events: string[] = [];
  const stored = new Set<string>();
  let inserted = false;
  const p = {
    db: {
      async query(query: string, values: unknown[]) {
        if (query.includes("to_regclass")) return { rows: [{ ok: true }] };
        if (query.startsWith("SELECT id, object_key, mime, state FROM assets"))
          return { rows: [{ object_key: "source", mime: "image/png" }] };
        if (query.startsWith("SELECT * FROM asset_derivatives"))
          return { rows: inserted && failure === "collision" ? [winner] : [] };
        if (query.startsWith("INSERT INTO asset_derivatives")) {
          inserted = true;
          events.push("upsert");
          if (failure === "database")
            throw new Error("synthetic database failure");
          if (failure === "collision") return { rows: [] };
          return { rows: [{ ...winner, object_key: values[2] }] };
        }
        if (query.includes("SET object_key = 'pend-'")) {
          events.push("inline-release");
          return { rows: [] };
        }
        if (query.includes("SET state='failed'")) {
          events.push("worker-fail");
          return { rows: [] };
        }
        throw new Error("Unexpected fixture SQL: " + query);
      },
    },
    storage: {
      async stream() {
        return Readable.from([bytes]);
      },
      async put(key: string, buffer: Buffer, mime: string) {
        events.push("put");
        assert.equal(mime, "image/webp");
        assert.ok(buffer.length);
        if (failure === "put") throw new Error("synthetic put failure");
        stored.add(key);
      },
      async remove(key: string) {
        events.push("remove");
        assert.equal(stored.delete(key), true);
      },
    },
  } as unknown as Platform;

  return {
    events,
    stored,
    run: () =>
      mode === "inline"
        ? materializeDerivativeFromSource(
            p,
            "synthetic",
            "image/png",
            { bytes },
            failure === "abort" ? AbortSignal.abort() : undefined,
          )
        : generateDerivative(p, "synthetic", "thumb"),
  };
}

test("derivative persistence retains one object on success and none on failure or lost races", async (t) => {
  for (const [width, height] of [
    [16, 16],
    [501, 350],
    [289, 602],
  ]) {
    const good = await sharp({
      create: { width, height, channels: 3, background: "#223344" },
    })
      .png()
      .toBuffer();
    for (const mode of ["inline", "worker"] as const) {
      for (const failure of [
        "none",
        "collision",
        "database",
        "put",
        "encode",
        "abort",
      ] as const) {
        if (mode === "worker" && failure === "abort") continue;
        await t.test(`${mode}/${failure}/${width}x${height}`, async () => {
          const fixture = harness(
            mode,
            failure,
            failure === "encode" ? Buffer.from("bad bytes") : good,
          );
          const stateFailure =
            mode === "inline" ? "inline-release" : "worker-fail";
          const row = await fixture.run();
          switch (failure) {
            case "none":
              assert.ok(row && /^deriv-[0-9a-f]{32}$/.test(row.object_key));
              assert.deepEqual([...fixture.stored], [row.object_key]);
              assert.deepEqual(fixture.events, ["put", "upsert"]);
              return;
            case "collision":
              assert.deepEqual(row, winner);
              assert.deepEqual(fixture.events, ["put", "upsert", "remove"]);
              break;
            case "database":
              assert.equal(row, null);
              assert.deepEqual(fixture.events, [
                "put",
                "upsert",
                "remove",
                stateFailure,
              ]);
              break;
            case "put":
              assert.equal(row, null);
              assert.deepEqual(fixture.events, ["put", stateFailure]);
              break;
            default:
              assert.equal(row, null);
              assert.deepEqual(fixture.events, [stateFailure]);
          }
          assert.equal(fixture.stored.size, 0);
        });
      }
    }
  }
});
