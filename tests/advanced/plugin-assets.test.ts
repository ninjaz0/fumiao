import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { databaseFixture } from "../helpers/database.js";
import { OriginalIdentity } from "@fumiao/original-api/identity.js";
import { packageContributions } from "@fumiao/plugin-sdk/contributions.js";
import type {
  AssetLink,
  AssetMetadata,
} from "@fumiao/plugin-sdk/asset-capability.js";
import { StudioPackages } from "@fumiao/platform/studio-packages.js";
import { PluginPages } from "@fumiao/platform/plugin-pages.js";
import { PluginMedia } from "@fumiao/platform/plugin-media.js";
import { PluginHost } from "@fumiao/platform/plugin-host.js";
import { signedPluginAsset } from "@fumiao/platform/plugin-assets.js";
import { one, type Sql } from "@fumiao/platform/db.js";

test("workspace assets validate media and permissions, replay page writes, and revoke issued download links", async (t) => {
  const f = await databaseFixture();
  t.after(f.cleanup);
  await f.p.registry.initializeStudio(f.db, false);
  const identity = new OriginalIdentity(f.p);
  const credentials = { name: "admin", password: randomUUID() };
  await identity.bootstrap({ ...credentials, nickname: "验收管理员" });
  const admin = await identity.actor(
    await identity.login(credentials, "assets"),
  );
  const other = { name: "member", password: randomUUID() };
  await identity.createMember(admin, other);
  const member = await identity.actor(
    await identity.login(other, "assets-member"),
  );
  const personal = await identity.activeWorkspace(f.db, admin);
  const memberSpace = await identity.activeWorkspace(f.db, member);
  const team = randomUUID();
  await f.db.query(
    "INSERT INTO workspaces(id,name,owner_id,kind) VALUES($1,'素材测试',$2,'team')",
    [team, admin.id],
  );
  await f.db.query("INSERT INTO members(workspace_id,user_id) VALUES($1,$2)", [
    team,
    member.id,
  ]);
  const pkg = JSON.parse(
    await readFile(
      "plugins/example-asset-delivery/example-asset-delivery.fmplugin.json",
      "utf8",
    ),
  );
  const page = pkg.contributes.pages[0];
  page.actions.push({ id: "abandon", kind: "program" });
  page.program = `({...(${page.program}), async action(id, payload, input, host) {
    if (id !== "abandon") return (${page.program}).action(id, payload, input, host);
    await host.assets.save({kind:"image",base64:payload.bytes});
    throw Error("cancelled");
  }})`;
  const packages = new StudioPackages(f.p);
  await packages.install(admin, pkg);
  await packages.change(admin, pkg.id, 1, "enable");
  const png = await sharp({
    create: { width: 16, height: 12, channels: 3, background: "#0088cc" },
  })
    .png()
    .toBuffer();
  const source = "data:image/png;base64," + png.toString("base64");
  const requests: string[] = [];
  const http = async (url: URL) => {
    requests.push(url.pathname);
    if (url.pathname === "/membership-change.png") {
      await f.db.query(
        "DELETE FROM members WHERE workspace_id=$1 AND user_id=$2",
        [team, member.id],
      );
    }
    return { status: 200, contentType: "application/octet-stream", body: png };
  };
  const pages = new PluginPages(f.p, http);
  const body = { requestId: randomUUID(), payload: { source } };
  const save = (request: typeof body, actor = admin) =>
    pages.action(
      actor,
      String(personal.public_id),
      pkg.id,
      "delivery",
      "save",
      request,
    );
  const [first, retry] = await Promise.all([save(body), save(body)]);
  assert.deepEqual(first, retry);
  assert.equal(first.notice, "参考图已保存到工作区");
  await assert.rejects(
    save({ ...body, payload: { source: "different" } }),
    /请求编号/,
  );
  await assert.rejects(save(body, member));
  const rows = (
    await f.db.query("SELECT * FROM assets WHERE workspace_id=$1", [
      personal.id,
    ])
  ).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].owner_id, admin.id);
  assert.equal(
    (await sharp(await f.p.storage.read(rows[0].object_key)).metadata()).width,
    16,
  );
  const id = rows[0].public_id;
  const grants = packageContributions(pkg);
  const session = new PluginMedia(f.p.storage, f.p.vault);
  const host = (
    sql: Sql,
    ws = personal.id,
    actor = admin.id,
    mode: "read" | "write" = "write",
  ) =>
    new PluginHost(
      sql,
      {
        pluginId: pkg.id,
        workspace: ws,
        mode,
        contributions: grants,
        scopes: ["workspace"],
      },
      http,
      { session, actor },
    );
  const signal = AbortSignal.timeout(60000);
  const metadata = (await host(f.db).call(
    "assets.metadata",
    [id],
    signal,
  )) as AssetMetadata;
  assert.deepEqual(metadata, {
    id,
    kind: "image",
    name: "交付参考图",
    width: 16,
    height: 12,
    mime: rows[0].mime,
    size: Number(rows[0].size),
    seconds: null,
  });
  await assert.rejects(
    host(f.db, memberSpace.id, member.id).call("assets.metadata", [id], signal),
    /无法访问/,
  );
  await assert.rejects(
    host(f.db, personal.id, member.id).call("assets.metadata", [id], signal),
    /未获准/,
  );
  await assert.rejects(
    host(f.db, personal.id, admin.id, "read").call(
      "assets.signedUrl",
      [id],
      signal,
    ),
    /未声明/,
  );
  await assert.rejects(
    host(f.db).call("assets.signedUrl", [id, { ttlSeconds: 301 }], signal),
    /参数无效/,
  );
  const remote = {
    kind: "image",
    url: "https://raw.githubusercontent.com/image.png",
  };
  await assert.rejects(
    host(f.db).call(
      "assets.save",
      [{ ...remote, url: "https://unapproved.example/private" }],
      signal,
    ),
  );
  assert.deepEqual(requests, []);
  const saved = (await f.db.transaction((sql) =>
    host(sql, team, member.id).call("assets.save", [remote], signal),
  )) as AssetMetadata;
  assert.equal(saved.width, 16);
  assert.deepEqual(requests, ["/image.png"]);
  // Even if COMMIT's reply was lost, an outcome check must retain committed data.
  await session.rollback(f.db);
  const ticket = (await host(f.db, team, member.id).call(
    "assets.signedUrl",
    [saved.id, { ttlSeconds: 60 }],
    signal,
  )) as AssetLink;
  const token = new URL(ticket.url).searchParams.get("ticket");
  const redeem = (key = saved.id, now?: number) =>
    signedPluginAsset(f.db, f.p.vault, key, token, now);
  const row = await redeem();
  assert.equal(
    (await sharp(await f.p.storage.read(row.object_key)).metadata()).height,
    12,
  );
  await assert.rejects(redeem(id), /已失效/);
  await assert.rejects(redeem(saved.id, ticket.expiresAt * 1000), /已失效/);
  if (process.env.TEST_DATABASE_URL) {
    await assert.rejects(
      f.db.transaction((sql) =>
        host(sql, team, member.id).call(
          "assets.save",
          [
            {
              ...remote,
              url: "https://raw.githubusercontent.com/membership-change.png",
            },
          ],
          signal,
        ),
      ),
      /未获准/,
    );
  } else {
    await f.db.query(
      "DELETE FROM members WHERE workspace_id=$1 AND user_id=$2",
      [team, member.id],
    );
  }
  await assert.rejects(redeem(), /已失效/);
  const sample = join(f.directory, "test-clip.mkv");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-nostdin",
    "-f",
    "lavfi",
    "-i",
    "color=size=96x64:rate=24:duration=2",
    "-f",
    "lavfi",
    "-i",
    "sine=duration=2",
    "-c:v",
    "libx264",
    "-threads",
    "1",
    "-c:a",
    "aac",
    sample,
  ]);
  const clip = await readFile(sample);
  await rm(sample);
  for (const kind of ["video", "audio"]) {
    const result = (await f.db.transaction((sql) =>
      host(sql).call(
        "assets.save",
        [{ kind, name: "样片", base64: clip.toString("base64") }],
        signal,
      ),
    )) as AssetMetadata;
    assert.equal(result.mime, kind === "video" ? "video/mp4" : "audio/wav");
    assert.equal(result.name, "样片");
    assert.equal(result.width, kind === "video" ? 96 : null);
    assert.ok(result.seconds !== null && Math.abs(result.seconds - 2) < 0.1);
    assert.ok(result.size > 0);
  }
  const initial = await readdir(f.directory);
  const count = async () =>
    Number((await one(f.db, "SELECT count(*) AS n FROM assets")).n);
  const before = await count();
  await assert.rejects(
    pages.action(
      admin,
      String(personal.public_id),
      pkg.id,
      "delivery",
      "abandon",
      { requestId: randomUUID(), payload: { bytes: png.toString("base64") } },
    ),
    /操作程序执行失败/,
  );
  await assert.rejects(
    f.db.transaction(async (sql) => {
      await host(sql).call(
        "assets.save",
        [{ kind: "image", base64: png.toString("base64") }],
        signal,
      );
      throw Error("cancelled action");
    }),
    /cancelled action/,
  );
  await session.rollback(f.db);
  await assert.rejects(
    save({
      requestId: randomUUID(),
      payload: { source: "data:image/png;base64,YWJj" },
    }),
  );
  await f.db.query(
    "UPDATE storage_capacity SET quota=used+reserved WHERE singleton",
  );
  await assert.rejects(save({ ...body, requestId: randomUUID() }));
  assert.equal(await count(), before);
  assert.deepEqual((await readdir(f.directory)).sort(), initial.sort());
  const ownerTicket = (await host(f.db).call(
    "assets.signedUrl",
    [id],
    signal,
  )) as AssetLink;
  const ownerToken = new URL(ownerTicket.url).searchParams.get("ticket");
  await signedPluginAsset(f.db, f.p.vault, id, ownerToken);
  await packages.change(admin, pkg.id, 2, "disable");
  await assert.rejects(
    signedPluginAsset(f.db, f.p.vault, id, ownerToken),
    /已失效/,
  );
  await packages.change(admin, pkg.id, 3, "enable");
  await assert.rejects(
    signedPluginAsset(f.db, f.p.vault, id, ownerToken),
    /已失效/,
  );
});
