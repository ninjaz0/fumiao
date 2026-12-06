import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import { mediaCommand } from "@fumiao/media-runtime/references.js";
import { OriginalApiTokens } from "@fumiao/original-api/tokens.js";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasesFixture } from "../helpers/canvases.js";

test("timeline follows layer placement and authenticates private source media", async (t) => {
  const fixture = await canvasesFixture();
  const app = await createOriginalApp(fixture.p);
  const work = await mkdtemp(join(tmpdir(), "timeline-proof-"));
  t.after(async () => {
    await app.close();
    await fixture.cleanup();
    await rm(work, { recursive: true, force: true });
  });
  await app.listen(0, "127.0.0.1");
  const url = (await app.getUrl()) + "/api/assets/timeline/render";
  async function image(background: string) {
    const data = await sharp({
      create: { width: 64, height: 32, channels: 3, background },
    })
      .png()
      .toBuffer();
    const row = await fixture.p.upload(
      fixture.admin,
      fixture.workspace.id,
      data,
      "image/png",
    );
    const {
      rows: [asset],
    } = await fixture.db.query("SELECT public_id FROM assets WHERE id=$1", [
      row.id,
    ]);
    return String(asset.public_id);
  }
  const red = await image("red");
  const blue = await image("blue");
  const tokens = new OriginalApiTokens(fixture.p);
  const token = await tokens.create(
    fixture.admin,
    { name: "Timeline", scopes: ["asset:read"] },
    String(fixture.workspace.public_id),
  );
  const body = {
    width: 64,
    height: 32,
    clips: [
      { asset: red, kind: "image", duration: 1 },
      { asset: blue, kind: "image", at: 0.5, duration: 0.5, track: 1 },
    ],
  };
  const send = (authorized: boolean, payload: unknown = body) =>
    fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(authorized ? { Authorization: "Bearer " + token.token } : {}),
      },
      body: JSON.stringify(payload),
    });
  assert.equal((await send(false)).status, 401);
  assert.equal((await send(true, { ...body, width: 9999 })).status, 400);
  const response = await send(true);
  assert.equal(
    response.status,
    200,
    response.ok ? undefined : await response.text(),
  );
  assert.equal(response.headers.get("Content-Type"), "video/mp4");
  const path = join(work, "timeline.mp4");
  await writeFile(path, Buffer.from(await response.arrayBuffer()));
  const info = JSON.parse(
    await mediaCommand(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_type,width,height",
        "-of",
        "json",
        path,
      ],
      10000,
      AbortSignal.timeout(10000),
    ),
  );
  assert.deepEqual(info.streams, [
    { codec_type: "video", width: 64, height: 32 },
    { codec_type: "audio" },
  ]);
  for (const [time, color] of [
    ["0.25", 0],
    ["0.75", 2],
  ] as const) {
    const frame = join(work, `frame-${time}.png`);
    await mediaCommand(
      "ffmpeg",
      ["-v", "error", "-ss", time, "-i", path, "-frames:v", "1", frame],
      10000,
      AbortSignal.timeout(10000),
    );
    const pixels = await sharp(frame).raw().toBuffer();
    assert.ok(
      pixels[color] > 230,
      `expected channel ${color} at ${time}; got ${pixels.subarray(0, 3)}`,
    );
  }
});
