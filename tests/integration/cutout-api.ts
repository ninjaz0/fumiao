import assert from "node:assert/strict";
import test from "node:test";
import { OriginalApiTokens } from "@fumiao/original-api/tokens.js";
import sharp from "sharp";
import { createOriginalApp } from "../../apps/api/src/original.js";
import { canvasesFixture } from "../helpers/canvases.js";

const width = 420;
const height = 320;

test("Magic Touch produces complementary foreground and background PNGs from a private asset", async (t) => {
  const fixture = await canvasesFixture();
  const app = await createOriginalApp(fixture.p);
  t.after(async () => {
    await app.close();
    await fixture.cleanup();
  });
  await app.listen(0, "127.0.0.1");
  const mug = await sharp(
    Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <defs>
        <linearGradient id="paper"><stop stop-color="#eceddf"/><stop offset="1" stop-color="#b4c9bc"/></linearGradient>
        <linearGradient id="body"><stop stop-color="#993c34"/><stop offset=".3" stop-color="#e57c58"/><stop offset="1" stop-color="#ae4540"/></linearGradient>
      </defs>
      <rect width="420" height="320" fill="url(#paper)"/>
      <ellipse cx="218" cy="247" rx="88" ry="12" fill="#81908a"/>
      <ellipse cx="277" cy="171" rx="29" ry="32" stroke="#b44630" stroke-width="15" fill="none"/>
      <path d="M141 119h128q6 0 6 6v89q0 30-30 30h-80q-30 0-30-30v-89q0-6 6-6z" fill="url(#body)"/>
      <ellipse cx="205" cy="121" rx="70" ry="13" fill="#e6bfb4"/>
      <ellipse cx="205" cy="122" rx="62" ry="8" fill="#563428"/>
    </svg>`),
  )
    .png()
    .toBuffer();
  const uploaded = await fixture.p.upload(
    fixture.admin,
    fixture.workspace.id,
    mug,
    "image/png",
  );
  const {
    rows: [asset],
  } = await fixture.db.query("SELECT public_id FROM assets WHERE id=$1", [
    uploaded.id,
  ]);
  const url = `${await app.getUrl()}/api/assets/${asset.public_id}/cutout`;
  const workspace = String(fixture.workspace.public_id);
  const tokens = new OriginalApiTokens(fixture.p);
  const reader = await tokens.create(
    fixture.admin,
    { name: "Cutout read", scopes: ["asset:read"] },
    workspace,
  );
  const writer = await tokens.create(
    fixture.admin,
    { name: "Cutout write", scopes: ["asset:write"] },
    workspace,
  );
  const cookie = await fixture.identity.login(
    { name: "admin", password: "canvas-storage-fixture" },
    "cutout-fixture",
  );
  const point = { x: 0.48, y: 0.55 };
  const tokenHeaders = { Authorization: `Bearer ${reader.token}` };
  const send = (
    body: unknown,
    headers: Record<string, string> = tokenHeaders,
  ) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  async function png(body: unknown) {
    const response = await send(body);
    assert.equal(
      response.status,
      200,
      response.ok ? undefined : await response.text(),
    );
    assert.equal(response.headers.get("Content-Type"), "image/png");
    assert.match(response.headers.get("Cache-Control") || "", /no-store/);
    return Buffer.from(await response.arrayBuffer());
  }
  async function alpha(result: Buffer) {
    const { data, info } = await sharp(result)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.equal(info.width, width);
    assert.equal(info.height, height);
    assert.equal(info.channels, 4);
    return (x: number, y: number) => data[4 * (y * width + x) + 3];
  }
  const subject = await alpha(await png(point));
  const background = await alpha(await png({ ...point, output: "background" }));
  assert.ok(subject(202, 176) > 220);
  assert.ok(subject(20, 20) < 16);
  assert.equal(subject(202, 176) + background(202, 176), 255);
  assert.equal(subject(20, 20) + background(20, 20), 255);

  const refined = await alpha(
    await png({
      ...point,
      strokes: [
        { mode: "erase", radius: 5, points: [[point.x, point.y]] },
        {
          mode: "paint",
          radius: 5,
          points: [
            [0.03, 0.03],
            [0.07, 0.07],
          ],
        },
      ],
    }),
  );
  assert.equal(refined(202, 176), 0);
  assert.equal(refined(20, 20), 255);
  const mattePng = await png({
    output: "mask",
    strokes: [{ mode: "paint", radius: 5, points: [[0.5, 0.5]] }],
  });
  const mask = await sharp(mattePng).extractChannel(0).raw().toBuffer();
  assert.equal(mask[160 * width + 210], 255);
  assert.equal(mask[20 * width + 20], 0);
  async function saveMatte(workspaceId: string) {
    const row = await fixture.p.upload(
      fixture.admin,
      workspaceId,
      mattePng,
      "image/png",
    );
    return (
      await fixture.db.query("SELECT public_id FROM assets WHERE id=$1", [
        row.id,
      ])
    ).rows[0].public_id;
  }
  const matte = await saveMatte(fixture.workspace.id);
  const fromMatte = await alpha(
    await png({
      matte,
      strokes: [{ mode: "erase", radius: 2, points: [[0.5, 0.5]] }],
    }),
  );
  assert.equal(fromMatte(210, 160), 0);
  assert.equal(fromMatte(220, 160), 255);
  assert.equal(
    (await send({ matte: await saveMatte(fixture.team.id) })).status,
    403,
  );

  assert.equal((await send({ ...point, x: -1 })).status, 400);
  assert.equal((await send(point, {})).status, 401);
  assert.equal(
    (await send(point, { Authorization: `Bearer ${writer.token}` })).status,
    403,
  );
  assert.equal(
    (
      await send(point, {
        Cookie: `fm_session=${cookie}`,
        "X-Workspace-Id": String(fixture.team.public_id),
      })
    ).status,
    404,
  );
});
