import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { buffer } from "node:stream/consumers";
import test from "node:test";
import sharp from "sharp";
import { OriginalMedia } from "@fumiao/original-api/media.js";
import { one } from "@fumiao/platform/db.js";
import { DiskStorage } from "@fumiao/platform/storage.js";
import { canvasesFixture } from "../helpers/canvases.js";

test("finished image grid splits publish up to 49 private tiles with exact pixels and atomic batch capacity", async (t) => {
  const f = await canvasesFixture();
  t.after(f.cleanup);
  const space = await one(f.db, "SELECT * FROM workspaces WHERE kind='personal' AND owner_id=$1", [
    f.admin.id,
  ]);
  const width = 59,
    height = 53;
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      pixels[i] = x * 3;
      pixels[i + 1] = y * 4;
      pixels[i + 2] = x + y;
      pixels[i + 3] = 100 + ((2 * x + y) % 156);
    }
  }
  const png = await sharp(pixels, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
  const uploaded = await f.p.upload(f.admin, space.id, png, "image/png");
  const source = await one(f.db, "SELECT public_id, object_key FROM assets WHERE id=$1", [uploaded.id]);
  const canvas = await f.canvases.create(f.admin, { title: "单图切分" }, String(space.public_id));
  const node = { id: "source", type: "image", x: 0, y: 0, media_id: source.public_id, use_media: true };
  const saved = await f.canvases.save(f.admin, canvas.id, {
    title: canvas.title,
    expected_revision: canvas.revision,
    document: { nodes: [node], edges: [] },
  });
  const split = (rows: number, cols: number) =>
    f.canvases.gridSplit(f.admin, canvas.id, node.id, { rows, cols, media_id: source.public_id });
  const media = new OriginalMedia(f.p);
  for (const [rows, cols] of [
    [7, 7],
    [7, 1],
    [1, 7],
    [1, 1],
  ]) {
    const { cells } = await split(rows, cols);
    assert.equal(cells.length, rows * cols);
    assert.equal(new Set(cells.map((c) => c.asset_id)).size, cells.length);
    assert.ok(cells.every((c) => c.asset_id !== source.public_id));
    const reconstructed = Buffer.alloc(pixels.length);
    const cellWidth = Math.floor(width / cols),
      cellHeight = Math.floor(height / rows);
    for (const [index, cell] of cells.entries()) {
      const left = cell.col * cellWidth,
        top = cell.row * cellHeight;
      assert.deepEqual([cell.row, cell.col], [Math.floor(index / cols), index % cols]);
      assert.equal(cell.width, cell.col === cols - 1 ? width - left : cellWidth);
      assert.equal(cell.height, cell.row === rows - 1 ? height - top : cellHeight);
      const asset = await media.resource(f.db, f.admin, cell.asset_id, space.id);
      assert.equal(asset.owner_id, f.admin.id);
      assert.equal(asset.workspace_id, space.id);
      assert.deepEqual(asset.metadata.grid_crop, {
        source: source.public_id,
        rows,
        cols,
        row: cell.row,
        col: cell.col,
      });
      const content = await buffer(await f.p.storage.stream(asset.object_key));
      const tile = await sharp(content).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      assert.deepEqual([tile.info.width, tile.info.height], [cell.width, cell.height]);
      for (let y = 0; y < cell.height; y++)
        tile.data.copy(
          reconstructed,
          ((top + y) * width + left) * 4,
          y * cell.width * 4,
          (y + 1) * cell.width * 4,
        );
    }
    assert.deepEqual(reconstructed, pixels);
    await assert.rejects(() => media.resource(f.db, f.member, cells[0].asset_id), { status: 404 });
    await assert.rejects(() => media.resource(f.db, f.admin, cells[0].asset_id, f.team.id), {
      status: 404,
    });
  }

  const smallest = await sharp({
    create: { width: 7, height: 6, channels: 4, background: "#803a9150" },
  })
    .png()
    .toBuffer();
  const smallUpload = await f.p.upload(f.admin, space.id, smallest, "image/png");
  const smallSource = await one(f.db, "SELECT public_id FROM assets WHERE id=$1", [smallUpload.id]);
  const smallNode = { ...node, id: "small", media_id: smallSource.public_id };
  await f.canvases.save(f.admin, canvas.id, {
    title: canvas.title,
    expected_revision: saved.revision,
    document: { nodes: [node, smallNode], edges: [] },
  });
  const smallSplit = (rows: number) =>
    f.canvases.gridSplit(f.admin, canvas.id, smallNode.id, {
      rows,
      cols: 7,
      media_id: smallSource.public_id,
    });
  const pixelsOnly = await smallSplit(6);
  assert.equal(pixelsOnly.cells.length, 42);
  assert.ok(pixelsOnly.cells.every((c) => c.width === 1 && c.height === 1));
  await assert.rejects(() => smallSplit(7), { status: 400 });
  await assert.rejects(
    () => f.canvases.gridCrop(f.admin, canvas.id, smallNode.id, { rows: 2, cols: 2, row: 0, col: 0 }),
    { status: 400 },
  );

  const before = await readdir(f.directory);
  const count = async () => Number((await one(f.db, "SELECT count(*) AS n FROM assets")).n);
  const baseline = await count();
  await assert.rejects(
    () =>
      f.canvases.gridSplit(f.member, canvas.id, node.id, {
        rows: 7,
        cols: 7,
        media_id: source.public_id,
      }),
    { status: 404 },
  );
  await assert.rejects(
    () =>
      f.canvases.gridSplit(f.admin, canvas.id, node.id, { rows: 7, cols: 7, media_id: "f".repeat(32) }),
    { status: 409 },
  );
  for (const [rows, cols] of [
    [8, 1],
    [1, 8],
    [0, 5],
    [1.5, 7],
  ])
    await assert.rejects(() => split(rows, cols), { status: 422 });
  await assert.rejects(
    () => f.canvases.gridCrop(f.admin, canvas.id, node.id, { rows: 7, cols: 7, row: 0, col: 0 }),
    { status: 422 },
  );

  const total = await one(
    f.db,
    `SELECT SUM(size)::int AS bytes, count(*)::int AS count
    FROM assets WHERE metadata->'grid_crop'->>'source'=$1
    AND metadata->'grid_crop'->>'rows'='7' AND metadata->'grid_crop'->>'cols'='7'`,
    [source.public_id],
  );
  assert.equal(total.count, 49);
  const thumbnails = await one(
    f.db,
    `SELECT count(*)::int AS count FROM asset_derivatives d
    JOIN assets a ON a.id=d.asset_id WHERE d.variant='thumb'
    AND a.metadata->'grid_crop'->>'source'=$1 AND a.metadata->'grid_crop'->>'rows'='7'
    AND a.metadata->'grid_crop'->>'cols'='7'`,
    [source.public_id],
  );
  assert.equal(thumbnails.count, 49);
  const capacityBefore = await one(f.db, "SELECT used,reserved FROM storage_capacity WHERE singleton");
  await f.db.query("UPDATE storage_capacity SET quota=used+reserved+$1 WHERE singleton", [
    total.bytes - 1,
  ]);
  await assert.rejects(() => split(7, 7), { status: 507 });
  assert.equal(await count(), baseline);
  assert.deepEqual(
    await one(f.db, "SELECT used,reserved FROM storage_capacity WHERE singleton"),
    capacityBefore,
  );
  assert.deepEqual((await readdir(f.directory)).sort(), before.sort());

  // Freed disk space already excludes stored tiles, while their asset rows are committed together.
  await f.db.query("UPDATE storage_capacity SET quota=used+reserved+$1 WHERE singleton", [total.bytes]);
  let diskRemaining = total.bytes;
  const storage = f.p.storage;
  assert.ok(storage instanceof DiskStorage);
  const put = storage.put.bind(storage);
  t.mock.method(storage, "availableBytes", async () => (1 << 30) + diskRemaining);
  t.mock.method(storage, "put", async (key: string, data: Uint8Array) => {
    await put(key, data);
    diskRemaining -= data.byteLength;
  });
  assert.equal((await split(7, 7)).cells.length, 49);
  assert.equal(diskRemaining, 0);
});

test("gallery split HTTP endpoint restricts private cells and charges quota for the complete batch", async (t) => {
  const { imageSettingsFixture } = await import("../helpers/image-settings.js");
  const f = await imageSettingsFixture();
  t.after(f.cleanup);
  const space = await one(f.db, "SELECT * FROM workspaces WHERE kind='personal' AND owner_id=$1", [
    f.admin.id,
  ]);
  const rgba = await sharp({ create: { width: 7, height: 7, channels: 4, background: "#703c81b3" } })
    .png()
    .toBuffer();
  const image = await f.p.upload(f.admin, space.id, rgba, "image/png");
  const { public_id: media_id } = await one(f.db, "SELECT public_id FROM assets WHERE id=$1", [
    image.id,
  ]);
  const created = await f.request("POST", "/api/canvases?workspace=" + space.public_id, {
    title: "私有宫格",
  });
  assert.equal(created.status, 200);
  const { id, revision, title } = created.body;
  const path = "/api/canvases/" + id;
  const saved = await f.request("PUT", path + "/document", {
    expected_revision: revision,
    title,
    document: {
      nodes: [{ id: "photo", type: "image", x: 0, y: 0, media_id, use_media: true }],
      edges: [],
    },
  });
  assert.equal(saved.status, 200);
  const endpoint = path + "/nodes/photo/grid-split";
  const input = { rows: 7, cols: 7, media_id };
  const split = await f.request("POST", endpoint, input);
  assert.equal(split.status, 200);
  assert.equal(split.body.cells.length, 49);
  const tileUrl = "/media/" + split.body.cells[48].asset_id;
  assert.equal((await f.request("GET", tileUrl)).contentType, "image/png");
  assert.equal((await f.request("GET", tileUrl, undefined, 1)).status, 404);
  assert.equal((await f.request("POST", endpoint, input, 1)).status, 404);
  await f.db.query("UPDATE storage_capacity SET quota=used+reserved WHERE singleton");
  assert.equal((await f.request("POST", endpoint, input)).status, 507);
});
