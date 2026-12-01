import assert from "node:assert/strict";
import test from "node:test";
import { defaultPosterSeconds } from "@fumiao/plugin-sdk/canvas-poster.js";

test("poster generation chooses an explicit duration that the GIF download can deliver", () => {
  assert.equal(
    defaultPosterSeconds({ type: "integer", default: 8, enum: [4, 8] }),
    8,
  );
  assert.equal(
    defaultPosterSeconds({ type: "integer", default: 30, enum: [30, 8] }),
    8,
  );
  assert.equal(
    defaultPosterSeconds({ type: "integer", default: -1, enum: [-1, 5] }),
    5,
  );
  assert.equal(
    defaultPosterSeconds({
      type: "integer",
      default: 25,
      minimum: 4,
      maximum: 30,
    }),
    15,
  );
  assert.equal(
    defaultPosterSeconds({ type: "integer", minimum: 8, maximum: 12 }),
    8,
  );
  assert.equal(defaultPosterSeconds(undefined, 6), 6);
  assert.equal(defaultPosterSeconds(undefined, 30), undefined);
  assert.equal(
    defaultPosterSeconds({ type: "integer", enum: [-1, 20, 30] }),
    undefined,
  );
  assert.equal(
    defaultPosterSeconds({ type: "integer", minimum: 18, maximum: 25 }),
    undefined,
  );
});
