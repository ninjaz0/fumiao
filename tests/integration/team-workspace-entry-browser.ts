import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium, expect, type Page } from "@playwright/test";
import { request, settings, setTab } from "./studio-settings-browser.js";

async function checkMemberSettings(page: Page, user: string) {
  await setTab(page, "team");
  const memberName = "archive-member";
  const memberLabel = "素材校对员";
  await page.getByRole("button", { name: "添加成员", exact: true }).click();
  const memberForm = page.getByRole("dialog", { name: "添加成员" });
  const username = memberForm.getByLabel("用户名");
  await username.fill(user);
  await memberForm.getByLabel("昵称").fill(memberLabel);
  await memberForm.getByLabel("初始密码").fill("synthetic-password");
  const add = memberForm.getByRole("button", { name: "添加", exact: true });
  const duplicate = await request(page, "/api/users", "POST", () => add.click());
  assert.ok(duplicate.status() >= 400);
  await expect(memberForm.getByRole("alert")).toHaveText(/已存在|已被使用/);
  await username.fill(memberName);
  assert.equal((await request(page, "/api/users", "POST", () => add.click())).status(), 200);
  await expect(memberForm).toBeHidden();

  const list = page.locator(".members-list");
  const header = list.locator(".members-head");
  const search = page.getByRole("searchbox", { name: "搜索成员" });
  const rows = list.locator(".member-row");
  for (const [width, height] of [[320, 568], [390, 844], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    for (const [query, name, role] of [
      [`  ${user.toUpperCase()}  `, user, "管理员"],
      [memberLabel, memberName, "成员"],
      [`  ${memberName.toUpperCase()}  `, memberName, "成员"],
    ]) {
      await search.fill(query);
      await expect(rows).toHaveCount(1);
      await expect(rows.getByText(name, { exact: true })).toBeVisible();
      await expect(rows.getByText(role, { exact: true }).filter({ visible: true })).toHaveCount(1);
    }
    for (const query of ["没有该成员", "missing-member"]) {
      await search.fill(query);
      await expect(rows).toHaveCount(0);
      const empty = list.getByText("没有匹配的成员");
      await expect(empty).toBeVisible();
      const [listBox, headBox] = await Promise.all([list.boundingBox(), header.boundingBox()]);
      assert.ok(listBox && headBox);
      assert.ok(headBox.x - listBox.x <= 1 && headBox.y - listBox.y <= 1, `Header inset at ${width}px`);
      assert.ok(
        await empty.evaluate((element) => {
          const text = document.createRange();
          text.selectNodeContents(element);
          return text.getBoundingClientRect().top - element.getBoundingClientRect().top >= 12;
        }),
        `Empty search message is spaced at ${width}px`,
      );
    }
    await search.clear();
    await expect(rows.getByText(memberLabel, { exact: true })).toBeVisible();
    const toggle = page.getByRole("button", { name: /^设置分类/ });
    const mobile = await toggle.isVisible();
    assert.equal(mobile, width < 500);
    if (mobile) await toggle.click();
    const organization = page.getByRole("region", { name: "组织", exact: true });
    const labelOffsets = await organization.getByRole("button").evaluateAll((buttons) =>
      buttons.map((button) => button.querySelector("span")!.getBoundingClientRect().left - button.getBoundingClientRect().left),
    );
    assert.equal(labelOffsets.length, 4);
    assert.ok(Math.max(...labelOffsets) - Math.min(...labelOffsets) <= 1, `Settings labels align at ${width}px`);
    if (mobile) await toggle.click();
  }
  console.log("Member errors stay in the form and roles, search results, and settings labels remain readable");
}

async function checkCreationForms(page: Page) {
  const posts: string[] = [];
  page.on("request", (pending) => {
    const path = new URL(pending.url()).pathname;
    if (pending.method() === "POST" && ["/api/workspaces", "/api/invite-codes"].includes(path))
      posts.push(path);
  });
  const blanks = ["", " ", "   ", "\u00a0", "\u3000"];
  await setTab(page, "workspaces");
  await page.getByRole("button", { name: "创建团队", exact: true }).click();
  const teamForm = page.getByRole("dialog", { name: "创建团队空间" });
  const teamName = teamForm.getByLabel("团队名称");
  const saveTeam = teamForm.getByRole("button", { name: "创建", exact: true });
  for (const blank of blanks) {
    await teamName.fill(blank);
    await saveTeam.click();
    await expect(teamForm.getByRole("alert")).toHaveText("请输入团队名称");
    await expect(teamName).toBeFocused();
  }
  await teamName.fill("  合格团队  ");
  const createdTeam = await request(page, "/api/workspaces", "POST", () => saveTeam.click());
  assert.equal(createdTeam.status(), 200);
  assert.equal(createdTeam.request().postDataJSON().name, "合格团队");
  await expect(teamForm).toBeHidden();
  await expect(page.locator(".workspace-row").getByText("合格团队", { exact: true })).toBeVisible();

  await setTab(page, "invites");
  const now = Math.floor(Date.now() / 60_000) * 60_000;
  await page.clock.setFixedTime(new Date(now));
  await page.locator(".ledger-invite-heading").getByRole("button", { name: "创建邀请码" }).click();
  const inviteForm = page.getByRole("dialog", { name: "创建邀请码" });
  const inviteName = inviteForm.getByRole("textbox", { name: "名称" });
  const saveInvite = inviteForm.getByRole("button", { name: "创建邀请码" });
  for (const blank of blanks) {
    await inviteName.fill(blank);
    await saveInvite.click();
    await expect(inviteForm.getByRole("alert")).toHaveText("请填写邀请码名称");
    await expect(inviteName).toBeFocused();
  }
  await inviteName.fill("  合格邀请码  ");
  await inviteForm.getByRole("radio", { name: "指定到期时间", exact: true }).check();
  const expiry = inviteForm.getByLabel("到期时间", { exact: true });
  const datetime = (offset: number) => new Date(now + offset * 60_000).toISOString().slice(0, 16);
  const preview = inviteForm.locator(".invite-form-preview");
  for (const offset of [-60, -1, 0]) {
    await expiry.fill(datetime(offset));
    await expect(preview).toContainText("已过期");
    await saveInvite.click();
    await expect(inviteForm.getByRole("alert")).toHaveText("到期时间需要晚于当前时间");
    await expect(expiry).toBeFocused();
  }
  for (const offset of [1, 60]) {
    await expiry.fill(datetime(offset));
    await expect(preview).toContainText(datetime(offset).replace("T", " "));
    await expect(preview).not.toContainText("已过期");
  }
  await inviteForm.getByRole("switch", { name: "赠送初始积分" }).check();
  const credits = inviteForm.getByRole("spinbutton", { name: /每人积分/ });
  for (const amount of [-1, 0, 1.5, 1_000_000_001]) {
    await credits.fill(String(amount));
    await expect(preview).toContainText("—");
    await expect(preview).not.toContainText("积分 / 人");
    await saveInvite.click();
    await expect(inviteForm.getByRole("alert")).toHaveText(/赠送积分需为正整数|赠送积分不能超过/);
    await expect(credits).toBeFocused();
  }
  for (const amount of [1_000_000_000, 1]) {
    await credits.fill(String(amount));
    await expect(preview).toContainText(`${amount.toLocaleString("en")} 积分 / 人`);
  }
  const createdInvite = await request(page, "/api/invite-codes", "POST", () => saveInvite.click());
  assert.equal(createdInvite.status(), 200);
  assert.deepEqual(createdInvite.request().postDataJSON(), {
    name: "合格邀请码", expires: now / 1000 + 3600, grant_credits: true, initial_credits: 1, team_id: null,
  });
  await expect(inviteForm).toBeHidden();
  await expect(page.getByRole("heading", { name: "合格邀请码", exact: true })).toBeVisible();
  assert.deepEqual(posts, ["/api/workspaces", "/api/invite-codes"]);
  console.log("Workspace and invitation forms reject blank names, expired dates and invalid credits before sending");
}

const harness = spawn(process.execPath, ["--import", "tsx", "tests/integration/smoke-studio-nest.ts", "--serve"], {
  stdio: ["ignore", "pipe", "pipe"],
});
const exited = once(harness, "exit");
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const [, origin, user, password] = await new Promise<RegExpMatchArray>((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("Studio harness startup timed out")), 180_000);
    const collect = (chunk: Buffer) => {
      output += chunk.toString();
      const login = output.match(/Isolated Studio (http:\/\/\S+)\/studio\r?\nSynthetic login (\S+) \/ (\S+)\r?\n/);
      if (login) {
        clearTimeout(timer);
        resolve(login);
      }
    };
    harness.stdout.on("data", collect);
    harness.stderr.on("data", collect);
    harness.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Studio harness exited: ${code}`));
    });
  });
  browser = await chromium.launch();
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 1280, height: 800 },
    timezoneId: "UTC",
  });
  const page = await context.newPage();
  await page.goto("/studio");
  await page.locator('[name="user"]').fill(user);
  await page.locator('[name="pw"]').fill(password);
  await page.locator('.auth-form [type="submit"]').click();
  await expect(page.locator(".shell")).toBeVisible();

  async function createTeam(name: string) {
    const response = await context.request.post("/api/workspaces", {
      headers: { Origin: origin },
      data: { name, members: [] },
    });
    assert.equal(response.status(), 200, await response.text());
    const { id } = await response.json();
    return { id, name };
  }

  const current = await createTeam("设计团队");
  const other = await createTeam("制作团队");
  await page.reload();
  const switchPath = (id: number) => `/api/workspaces/${id}/select`;
  await page.getByRole("button", { name: /^切换工作区/ }).click();
  const selected = await request(page, switchPath(current.id), "POST", () =>
    page.getByRole("option", { name: new RegExp(current.name) }).click(),
  );
  assert.equal(selected.status(), 200);
  await expect(page.getByRole("button", { name: `切换工作区，当前${current.name}` })).toBeVisible();

  await settings(page);
  await setTab(page, "workspaces");
  const heading = page.getByRole("heading", { name: "团队空间" });
  await expect(heading).toBeVisible();
  const row = (name: string) => page.locator(".workspace-row").filter({ hasText: name });
  await expect(row(current.name).getByText("当前空间", { exact: true })).toBeVisible();
  const currentEnter = row(current.name).getByRole("button", { name: "进入", exact: true });
  const otherEnter = row(other.name).getByRole("button", { name: "进入", exact: true });
  await expect(currentEnter).toBeVisible();
  await expect(otherEnter).toBeEnabled();

  if (process.env.TEAM_ENTRY_SCREENSHOT) {
    await page.mouse.move(5, 5);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.screenshot({ path: process.env.TEAM_ENTRY_SCREENSHOT, animations: "disabled" });
  }

  const switches: string[] = [];
  let navigations = 0;
  page.on("request", (pending) => {
    const path = new URL(pending.url()).pathname;
    if (pending.method() === "POST" && /^\/api\/workspaces\/\d+\/select$/.test(path))
      switches.push(path);
  });
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) navigations++;
  });
  const disabled = await currentEnter.isDisabled();
  await currentEnter.click({ force: true });
  await expect.poll(async () => ({
    disabled,
    switches,
    navigations,
    settingsVisible: await heading.isVisible(),
  }), { message: "Entering the current team must be disabled without a switch request or navigation" }).toEqual({
    disabled: true,
    switches: [],
    navigations: 0,
    settingsVisible: true,
  });
  console.log("Current team entry is disabled and keeps Settings open without a switch POST");

  const switched = await request(page, switchPath(other.id), "POST", () => otherEnter.click());
  assert.equal(switched.status(), 200);
  await expect(page).toHaveURL(`/studio?workspace=${other.id}`);
  await expect(page.getByRole("button", { name: `切换工作区，当前${other.name}` })).toBeVisible();
  assert.deepEqual(switches, [switchPath(other.id)]);
  console.log("Another team remains enterable and becomes the active workspace");

  await settings(page);
  await checkMemberSettings(page, user);
  await checkCreationForms(page);
} finally {
  await browser?.close();
  harness.kill("SIGTERM");
  await exited;
}
