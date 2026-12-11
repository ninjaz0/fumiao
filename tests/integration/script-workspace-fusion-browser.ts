import {verifyCanvasCutout} from "./canvas-cutout-path.js";
import assert from "node:assert/strict";
import {verifyCanvasClip} from "./canvas-clip-path.js";
import {verifyAssistantUndoDuringCollaboration, verifyCanvasCollaboration} from "./canvas-collaboration-path.js";
import {verifyCanvasSelection} from "./canvas-selection-path.js";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { chromium, expect, type Browser } from "@playwright/test";
import { newNode, type Job, type Project } from "../../apps/web/canvas-editor/types.js";

const externalOrigin = process.env.STUDIO_TEST_ORIGIN;
const externalUser = process.env.STUDIO_TEST_USER ?? "admin";
const externalPasswordFile = process.env.STUDIO_TEST_PASSWORD_FILE;

let harness: ChildProcess | undefined;
let exited: Promise<unknown[]> | undefined;
let browser: Browser | undefined;

try {
  let origin: string;
  let name: string;
  let password: string;

  if (externalOrigin && externalPasswordFile) {
    origin = externalOrigin.replace(/\/+$/, "");
    name = externalUser;
    password = (await readFile(externalPasswordFile, "utf8")).trim();
  } else {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "tests/integration/smoke-studio-nest.ts", "--serve", "--canvas-assistant"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    harness = child;
    exited = once(child, "exit");
    [, origin, name, password] = await new Promise<RegExpMatchArray>(
      (resolve, reject) => {
        let output = "";
        const cleanup = () => {
          clearTimeout(timer);
          child.stdout?.off("data", read);
          child.stderr?.off("data", read);
          child.off("error", failed);
          child.off("exit", earlyExit);
        };
        const failed = (error: Error) => {
          cleanup();
          reject(error);
        };
        const earlyExit = (code: number | null) =>
          failed(
            new Error(
              `Studio harness exited (${code}): ${output.replace(/^Synthetic login .*$/gm, "Synthetic login [redacted]")}`,
            ),
          );
        const timer = setTimeout(
          () => failed(new Error("Studio harness startup timed out")),
          180_000,
        );
        const read = (chunk: Buffer) => {
          output = (output + chunk.toString()).slice(-16000);
          const ready = output.match(
            /Isolated Studio (http:\/\/[^\s]+)\/studio\r?\nSynthetic login (\S+) \/ (\S+)\r?\n/,
          );
          if (!ready) return;
          cleanup();
          resolve(ready);
        };
        child.stdout?.on("data", read);
        child.stderr?.on("data", read);
        child.once("error", failed);
        child.once("exit", earlyExit);
      },
    );
  }

  browser = await chromium.launch();
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 1360, height: 860 },
    colorScheme: "light",
  });

  try {
    const loginRes = await context.request.post("/api/login", {
      data: { name, password },
    });
    assert.equal(loginRes.status(), 200);
    const { workspace_id: workspace } = await (
      await context.request.get("/api/state")
    ).json();
    const headers = { Origin: origin, "X-Workspace-Id": String(workspace) };
    const runTag = Date.now().toString(36);
    const fileAName = `${runTag}_01_EP01.md`;
    const fileBName = `${runTag}_02_EP02.md`;
    const heroBefore = `林默_${runTag}`;
    const heroAfter = `沈默_${runTag}`;
    const canvasBTitle = `副画布_${runTag}`;

    // Create primary and secondary canvases in the same workspace
    const createdA = await context.request.post("/api/canvases", {
      headers,
      data: { title: `主画布_${runTag}` },
    });
    assert.equal(createdA.status(), 200);
    const canvasA: Project = await createdA.json();

    // Seed canvasA with a text node containing heroBefore so post-replace re-search can verify current-canvas node freshness
    const putA = await context.request.put(
      `/api/canvases/${canvasA.id}/document`,
      {
        headers,
        data: {
          title: canvasA.title,
          expected_revision: canvasA.revision,
          document: {
            schemaVersion: 1,
            nodes: [
              {
                ...newNode("text", 120, 80, 1),
                id: "main-shop-text-1",
                title: "钟表铺门口场记",
                text: `${heroBefore}站在钟表铺门口冒雨驻足`,
              },
            ],
            edges: [],
            shots: [],
          },
        },
      },
    );
    assert.equal(putA.status(), 200, await putA.text());

    const createdB = await context.request.post("/api/canvases", {
      headers,
      data: { title: canvasBTitle },
    });
    assert.equal(createdB.status(), 200);
    const canvasB: Project = await createdB.json();

    const putB = await context.request.put(
      `/api/canvases/${canvasB.id}/document`,
      {
        headers,
        data: {
          title: canvasB.title,
          expected_revision: canvasB.revision,
          document: {
            schemaVersion: 1,
            nodes: [
              {
                ...newNode("text", 120, 120, 1),
                id: "roof-text-1",
                title: "天台场记",
                text: `${heroBefore}在天台等候黎明`,
              },
            ],
            edges: [],
            shots: [],
          },
        },
      },
    );
    assert.equal(putB.status(), 200, await putB.text());

    // Create two script documents
    const scriptARes = await context.request.post("/api/workspace/scripts", {
      headers,
      data: {
        path: fileAName,
        entry_type: "file",
        doc_kind: "script",
        canvas_id: canvasA.id,
        body_md: [
          "# EP01 午夜钟声",
          "",
          "### S01 钟表铺 夜 内",
          "",
          `△${heroBefore}推门走进钟表铺环顾四周。`,
          `△${heroBefore}低头凝视柜台上的黄铜怀表。`,
          `${heroBefore}：怀表停在了午夜十二点。`,
        ].join("\n"),
      },
    });
    assert.equal(scriptARes.status(), 200, await scriptARes.text());
    const docA = await scriptARes.json();

    const scriptBRes = await context.request.post("/api/workspace/scripts", {
      headers,
      data: {
        path: fileBName,
        entry_type: "file",
        doc_kind: "script",
        canvas_id: canvasA.id,
        body_md: `# EP02 雨巷\n\n### S01 雨巷 夜 外\n\n△${heroBefore}撑伞走过青石板路。`,
      },
    });
    assert.equal(scriptBRes.status(), 200, await scriptBRes.text());
    const docB = await scriptBRes.json();

    // Create a directory + child script to verify open child session alignment on directory rename
    const folderOrigName = `第1季_${runTag}`;
    const folderRenamedName = `第一季精修_${runTag}`;
    const childFileName = `${runTag}_EP03_支线.md`;
    const dirRes = await context.request.post("/api/workspace/scripts", {
      headers,
      data: {
        path: folderOrigName,
        entry_type: "directory",
      },
    });
    assert.equal(dirRes.status(), 200, await dirRes.text());
    const childScriptRes = await context.request.post("/api/workspace/scripts", {
      headers,
      data: {
        path: `${folderOrigName}/${childFileName}`,
        entry_type: "file",
        doc_kind: "script",
        canvas_id: canvasA.id,
        body_md: `# EP03 支线\n\n### S01 档案室 夜 内\n\n△翻阅旧卷宗。`,
      },
    });
    assert.equal(childScriptRes.status(), 200, await childScriptRes.text());
    const childDoc = await childScriptRes.json();

    const page = await context.newPage();
    let failDocBSave = false;
    await page.route(`**/api/workspace/scripts/${docB.id}`, async (route) => {
      if (route.request().method() === "PUT" && failDocBSave) {
        await route.fulfill({
          status: 503,
          json: { detail: "模拟网络中断，保留草稿" },
        });
        return;
      }
      await route.continue();
    });

    let releaseSlowSearch: (() => void) | null = null;
    await page.route("**/api/workspace/scripts/search", async (route) => {
      const postBody = route.request().postDataJSON?.() as
        | { query?: string }
        | undefined;
      if (postBody?.query === heroBefore && !releaseSlowSearch) {
        await new Promise<void>((resolve) => {
          releaseSlowSearch = resolve;
        });
      }
      await route.continue();
    });

    const editPath = `/canvas/${canvasA.id}?workspace=${workspace}`;
    const mainScriptEntry = page.getByRole("treeitem").filter({ hasText: fileAName });
    const selectedScriptTab = page.locator(".fm-doc-pane").getByRole("tab", { selected: true });
    const mainScriptPane = page.locator(".fm-doc-pane").filter({
      has: page.getByRole("tab", { selected: true }).filter({ hasText: fileAName }),
    });
    const syncMainScript = mainScriptPane.getByRole("button", { name: "同步分镜到画布", exact: true });
    await page.goto(editPath);

    // 1. Narrow viewport (<= 760px) layout check: switcher does not overlap header or document workspace
    await page.setViewportSize({ width: 720, height: 780 });
    await page.getByRole("tab", { name: "文档" }).click();
    await expect(page.getByText(fileAName).first()).toBeVisible();
    await mainScriptEntry.dblclick();
    const headerBox = await page.locator(".canvas-header").boundingBox();
    const switcherBox = await page.locator(".fm-surface-switcher").boundingBox();
    const docWsBox = await page.locator(".fm-doc-workspace").boundingBox();
    assert.ok(headerBox && switcherBox && docWsBox);
    assert.ok(
      switcherBox.y >= headerBox.y + headerBox.height - 2,
      `switcher (${switcherBox.y}) must sit below header (${headerBox.y + headerBox.height}) at <=760px`,
    );
    assert.ok(
      docWsBox.y >= switcherBox.y + switcherBox.height - 2,
      `doc workspace (${docWsBox.y}) must sit below switcher (${switcherBox.y + switcherBox.height}) at <=760px`,
    );

    // 1a. Mobile 375x812 check: 2-row wrapped header vs switcher/doc, touch directory row buttons without hover, bottom .viewport-dock vs .fm-agent-orb, and floating assistant bounds
    await page.setViewportSize({ width: 375, height: 812 });
    await page.waitForTimeout(120);
    const header375 = await page.locator(".canvas-header").boundingBox();
    const switcher375 = await page.locator(".fm-surface-switcher").boundingBox();
    const docWs375 = await page.locator(".fm-doc-workspace").boundingBox();
    assert.ok(header375 && switcher375 && docWs375);
    assert.ok(
      switcher375.y >= header375.y + header375.height - 2,
      `375px switcher (${switcher375.y}) must sit below wrapped header (${header375.y + header375.height})`,
    );
    assert.ok(
      docWs375.y >= switcher375.y + switcher375.height - 2,
      `375px doc workspace (${docWs375.y}) must sit below switcher (${switcher375.y + switcher375.height})`,
    );
    // Directory row action buttons must be visible at 375px without pointer hover
    const folderRowMobile = page
      .getByRole("treeitem")
      .filter({ hasText: folderOrigName })
      .first();
    await expect(
      folderRowMobile.getByRole("button", { name: `重命名 ${folderOrigName}` }),
    ).toBeVisible();

    // Switch to Canvas surface at 375x812 and check .fm-agent-orb does not overlap .viewport-dock
    await page.getByRole("tab", { name: "画布" }).click();
    const orbBox375 = await page.locator(".fm-agent-orb").boundingBox();
    const dockBox375 = await page.locator(".viewport-dock").boundingBox();
    assert.ok(orbBox375 && dockBox375);
    const orbIntersectsDock =
      orbBox375.x < dockBox375.x + dockBox375.width &&
      orbBox375.x + orbBox375.width > dockBox375.x &&
      orbBox375.y < dockBox375.y + dockBox375.height &&
      orbBox375.y + orbBox375.height > dockBox375.y;
    assert.equal(
      orbIntersectsDock,
      false,
      `375px .fm-agent-orb (${JSON.stringify(orbBox375)}) must not overlap .viewport-dock (${JSON.stringify(dockBox375)})`,
    );

    const launcher = page.getByRole("button", {name:"AI 创作助手", exact:true});
    await expect(launcher).toHaveCount(1);
    await expect(page.locator(".global-tools").getByRole("button", {name:/创作助手|提案箱/})).toHaveCount(0);
    await launcher.click();
    const agentPanel = page.locator(".fm-floating-agent");
    // The assistant settles in when it opens; measure its resting box.
    await agentPanel.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
    const initial = await agentPanel.boundingBox();
    assert.ok(initial && initial.x >= 0 && initial.x + initial.width <= 375 && initial.y + initial.height <= 812);
    await expect(agentPanel.getByRole("tab")).toHaveCount(0);
    await agentPanel.getByRole("button", {name:"移动 AI 创作助手"}).press("ArrowUp");
    await agentPanel.getByRole("button", {name:"调整助手窗口大小"}).press("ArrowLeft");
    await agentPanel.getByRole("button", {name:"调整助手窗口大小"}).press("ArrowUp");
    const adjusted = await agentPanel.boundingBox();
    assert.ok(adjusted && adjusted.y < initial.y && adjusted.height < initial.height && adjusted.width < initial.width);
    const assistantDraft = agentPanel.getByRole("textbox", {name:"发送消息"});
    await assistantDraft.fill("工作中的分镜");
    await assistantDraft.press("End");
    await assistantDraft.pressSequentially("@");
    await expect(agentPanel.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(agentPanel.getByRole("listbox")).toBeHidden();
    await expect(assistantDraft).toBeFocused();
    const historyToggle = agentPanel.getByRole("button", {name:"对话历史", exact:true});
    await historyToggle.click();
    await expect(agentPanel.getByRole("button", {name:"关闭对话历史"})).toBeFocused();
    await page.locator(".canvas-workspace").focus();
    await page.keyboard.press("Escape");
    await expect(historyToggle).toBeFocused();
    await page.locator(".canvas-workspace").focus();
    await page.keyboard.press("Escape");
    await expect(launcher).toBeFocused();
    await launcher.click();
    await expect(assistantDraft).toHaveValue("工作中的分镜@");
    await assistantDraft.fill("");
    await page.keyboard.press("Escape");
    await expect(launcher).toBeFocused();

    await page.getByRole("tab", { name: "文档", exact: true }).click();
    await page.setViewportSize({ width: 1360, height: 860 });

    // 1b. Two-user directory rename concurrency check:
    // User A opens clean child script at r1 -> Collaborator B saves r2 -> User A renames parent folder (child becomes r3).
    // User A's clean session MUST refresh to B's r2 body so A's next edit (r4) preserves B's r2 instead of overwriting it!
    await page.getByRole("treeitem").filter({ hasText: childFileName }).dblclick();
    await expect(
      page.getByRole("tab", { selected: true }).filter({ hasText: childFileName }),
    ).toBeVisible();
    await page.getByRole("button", { name: "原文", exact: true }).click();
    const sourceEditor = page.getByRole("textbox", {
      name: "剧本文档原文编辑器",
    });
    await expect(sourceEditor).toHaveValue(/△翻阅旧卷宗。/);

    // Collaborator B commits r2 on childDoc before User A renames the parent folder
    const collabPutR2 = await context.request.put(
      `/api/workspace/scripts/${childDoc.id}`,
      {
        headers,
        data: {
          expected_revision: childDoc.revision,
          body_md: `# EP03 支线\n\n### S01 档案室 夜 内\n\n△翻阅旧卷宗。\n△协作者B在目录改名前提交的r2正文。`,
        },
      },
    );
    assert.equal(collabPutR2.status(), 200, await collabPutR2.text());
    const childR2 = await collabPutR2.json();
    assert.equal(childR2.revision, 2);

    const folderRow = page
      .getByRole("treeitem")
      .filter({ hasText: folderOrigName })
      .first();
    await folderRow.hover();
    await folderRow
      .getByRole("button", { name: `重命名 ${folderOrigName}` })
      .click();
    const renameInput = page.locator(".fm-tree-rename-input");
    await expect(renameInput).toBeVisible();
    await renameInput.fill(folderRenamedName);
    await renameInput.press("Enter");
    await expect(
      page.getByRole("treeitem").filter({ hasText: folderRenamedName }).first(),
    ).toBeVisible();

    // Clean session in User A's browser must refresh to Collaborator B's r2 body at r3!
    await expect(sourceEditor).toHaveValue(/协作者B在目录改名前提交的r2正文/, {
      timeout: 5000,
    });
    const refreshedChildVal = await sourceEditor.inputValue();
    await sourceEditor.fill(
      `${refreshedChildVal}\n△用户A在目录改名后继续追加的r4正文。`,
    );
    await expect(page.getByText(/✓ 已保存/).first()).toBeVisible({
      timeout: 5000,
    });
    const childAfterDirRename = await (
      await context.request.get(`/api/workspace/scripts/${childDoc.id}`, {
        headers,
      })
    ).json();
    assert.equal(childAfterDirRename.revision, 4);
    assert.equal(
      childAfterDirRename.path,
      `${folderRenamedName}/${childFileName}`,
    );
    assert.match(childAfterDirRename.body_md, /协作者B在目录改名前提交的r2正文/);
    assert.match(childAfterDirRename.body_md, /用户A在目录改名后继续追加的r4正文/);

    // 2. Make an unsaved local draft in fileBName, then batch-replace heroBefore -> heroAfter across workspace
    failDocBSave = true;
    await page.getByRole("treeitem").filter({ hasText: fileBName }).dblclick();
    await expect(
      page.getByRole("tab", { selected: true }).filter({ hasText: fileBName }),
    ).toBeVisible();
    await page.getByRole("button", { name: "原文", exact: true }).click();
    const imagePicker = page.getByRole("button", { name: "插入资产图片" });
    await imagePicker.click();
    await page.getByRole("button", { name: "关闭图片选择" }).press("Escape");
    await expect(imagePicker).toBeFocused();
    await imagePicker.click();
    await page.getByRole("button", { name: "页内查找" }).click();
    await expect(imagePicker).toHaveAttribute("aria-expanded", "false");
    await page.getByRole("button", { name: "关闭页内查找" }).click();
    const docBUnsavedDraft = `# EP02 雨巷\n\n### S01 雨巷 夜 外\n\n△${heroBefore}撑伞走过青石板路。\n△本地未保存草稿绝不能被替换清空！`;
    await sourceEditor.fill(docBUnsavedDraft);
    await expect(page.getByText("保存失败（本地草稿已保留）")).toBeVisible({
      timeout: 5000,
    });

    await page.getByRole("button", { name: "工作区全文搜索与替换" }).click();
    const searchDialog = page.getByRole("dialog", {
      name: "工作区全文搜索与替换",
    });
    await expect(searchDialog).toBeVisible();

    const queryInput = searchDialog.getByRole("textbox", {
      name: "查找文本",
    });
    await expect(queryInput).toBeFocused();
    await queryInput.press("Escape");
    const searchButton = page.getByRole("button", { name: "工作区全文搜索与替换" });
    await expect(searchButton).toBeFocused();
    await expect(sourceEditor).toHaveValue(docBUnsavedDraft);
    await searchButton.click();
    const replaceInput = searchDialog.getByRole("textbox", {
      name: "替换文本",
    });
    await replaceInput.fill(heroAfter);

    // 2a. Slow in-flight search invalidation: start searching heroBefore (held in flight), switch query to "不存在的词_xyz", then release slow search
    await queryInput.fill(heroBefore);
    await searchDialog.getByRole("button", { name: "搜索", exact: true }).click();
    await expect
      .poll(() => Boolean(releaseSlowSearch), { timeout: 5000 })
      .toBe(true);
    await queryInput.fill(`不存在的词_${runTag}`);
    releaseSlowSearch!();
    await page.waitForTimeout(250);
    await expect(
      searchDialog.getByRole("button", { name: /预览替换/ }),
    ).toBeDisabled();
    await expect(searchDialog.getByText(fileAName)).toHaveCount(0);

    // Now run normal search for heroBefore
    await queryInput.fill(heroBefore);
    await searchDialog.getByRole("button", { name: "搜索", exact: true }).click();

    // Cross-canvas hit and script hit appear; dirty fileBName is protected
    await expect(searchDialog.getByText(fileAName)).toBeVisible();
    await expect(searchDialog.getByText(new RegExp(canvasBTitle))).toBeVisible();
    await expect(searchDialog.getByText(/有未保存草稿，已保护跳过/)).toBeVisible();

    await searchDialog.getByRole("button", { name: /预览替换/ }).click();
    await expect(
      searchDialog.getByRole("button", { name: /确认替换已选/ }),
    ).toBeVisible();

    // Changing query invalidates stale preview immediately so confirm button disappears
    await queryInput.fill("怀表");
    await expect(
      searchDialog.getByRole("button", { name: /确认替换已选/ }),
    ).toHaveCount(0);

    // Re-search heroBefore, preview, and confirm replace
    await queryInput.fill(heroBefore);
    await searchDialog.getByRole("button", { name: "搜索", exact: true }).click();
    await expect(searchDialog.getByText(fileAName)).toBeVisible();
    await expect(searchDialog.getByText(/钟表铺门口场记/)).toBeVisible();
    await searchDialog.getByRole("button", { name: /预览替换/ }).click();
    await searchDialog.getByRole("button", { name: /确认替换已选/ }).click();
    await expect(searchDialog.getByText(/已完成替换/)).toBeVisible();
    // Current-canvas node (钟表铺门口场记), script fileAName, and cross-canvas node must NOT reappear with stale text or checked state!
    await expect(searchDialog.getByText(/钟表铺门口场记/)).toHaveCount(0);
    await expect(searchDialog.getByText(fileAName)).toHaveCount(0);
    await expect(searchDialog.getByText(new RegExp(canvasBTitle))).toHaveCount(0);
    await expect(
      searchDialog.getByRole("button", { name: /预览替换/ }),
    ).toBeDisabled();
    await searchDialog.getByRole("button", { name: "关闭全文搜索" }).click();

    // Verify fileBName unsaved draft was NOT overwritten!
    await expect(sourceEditor).toHaveValue(docBUnsavedDraft);

    // Unblock Doc B save and retry saving cleanly
    failDocBSave = false;
    await page.getByRole("button", { name: "重试保存" }).click();
    await expect(page.getByText(/✓ 已保存/)).toBeVisible();

    // Verify cross-canvas node text on canvasB was updated on server
    const canvasBAfter: Project = await (
      await context.request.get(`/api/canvases/${canvasB.id}`, { headers })
    ).json();
    assert.equal(
      canvasBAfter.document.nodes[0]?.text,
      `${heroAfter}在天台等候黎明`,
    );

    // Verify fileAName got updated to heroAfter
    await page.getByRole("tab").filter({ hasText: fileAName }).click();
    await page.getByRole("button", { name: "原文", exact: true }).click();
    await expect(sourceEditor).toHaveValue(
      new RegExp(`△${heroAfter}推门走进钟表铺环顾四周。`),
    );

    // 3. Sync 01_EP01.md to Canvas (including delayed/failed initial /runs protection!) & test "查看源剧本" in both Rich mode and Source mode
    await page.getByRole("button", { name: "富文本", exact: true }).click();
    await syncMainScript.click();
    const syncDialog = page.getByRole("dialog", {
      name: "从剧本拆解并同步至画布",
    });
    await expect(syncDialog).toContainText(fileAName);
    // First sync in grid_preview mode so grid_preview nodes exist on canvasA with media_id=null & active_job=null
    await syncDialog.getByLabel("生成链路").selectOption("grid_preview");
    await syncDialog.getByRole("button", { name: "同步并查看画布" }).click();
    await expect(syncDialog).toHaveCount(0);
    await expect(page.locator(".canvas-header")).toContainText("已保存", {
      timeout: 5000,
    });
    const canvasWithGrids: Project = await (
      await context.request.get(`/api/canvases/${canvasA.id}`, { headers })
    ).json();
    const firstGridNode = canvasWithGrids.document.nodes.find(
      (n) => n.extra_params?.script_role === "grid_preview",
    );
    assert.ok(firstGridNode, "expected grid_preview node after grid sync");

    await expect(page.getByRole("button", { name: /用于本集制作|更新本集分镜|在导演台查看/ })).toHaveCount(0);

    // 3a-1. Pre-existing in-flight initial /runs held open until AFTER user triggers pending sync submit:
    // ensureFreshRuns must await and consume that in-flight /runs response directly without racing React 19 state commit!
    let runsInterceptMode: "hold_in_flight" | "fail_503" | "passthrough" =
      "hold_in_flight";
    let releaseHeldRuns: (() => void) | null = null;
    await page.route(`**/api/canvases/${canvasA.id}/runs`, async (route) => {
      if (runsInterceptMode === "hold_in_flight") {
        await new Promise<void>((resolve) => {
          releaseHeldRuns = resolve;
        });
        await route.fulfill({
          status: 200,
          json: {
            runs: [
              {
                id: 990001,
                canvas_node: firstGridNode.id,
                owner: 1,
                kind: "image",
                status: "done",
                result: "a".repeat(32),
                note: "",
                prompt: firstGridNode.prompt,
                refs: [],
                width: 1024,
                height: 1024,
                created: Math.floor(Date.now() / 1000),
                seconds: 0,
                quality: 0,
                ratio: "9:16",
                image_quality: "medium",
                model: "gpt-image-2.6-sunburst",
              },
            ],
          },
        });
        return;
      }
      if (runsInterceptMode === "fail_503") {
        await route.fulfill({
          status: 503,
          json: { detail: "模拟任务历史加载失败" },
        });
        return;
      }
      await route.continue();
    });

    await page.goto(editPath);
    await expect
      .poll(() => Boolean(releaseHeldRuns), { timeout: 5000 })
      .toBe(true);
    await page.getByRole("tab", { name: "文档" }).click();
    // Wait for the initial document to open before selecting the fixture's main script.
    await expect(selectedScriptTab).toBeVisible();
    await mainScriptEntry.click();
    await syncMainScript.click();
    await expect(syncDialog).toContainText(fileAName);
    await syncDialog.getByLabel("生成链路").selectOption("omni_ref");
    // Click submit WHILE initial /runs request is STILL held in flight, and release it only
    // once the submission is really waiting on it (the button reads 正在同步… and is disabled).
    const clickSubmitPromise = syncDialog
      .getByRole("button", { name: "同步并查看画布" })
      .click();
    await expect(syncDialog.getByRole("button", { name: "正在同步…" })).toBeDisabled();
    runsInterceptMode = "passthrough";
    releaseHeldRuns!();
    await clickSubmitPromise;
    await expect(syncDialog).toHaveCount(0);
    await expect(page.locator(".canvas-header")).toContainText("已保存", {
      timeout: 5000,
    });
    const afterDelayedRunsSync: Project = await (
      await context.request.get(`/api/canvases/${canvasA.id}`, { headers })
    ).json();
    assert.ok(
      afterDelayedRunsSync.document.nodes.some((n) => n.id === firstGridNode.id),
      "grid_preview node with completed job in pre-existing in-flight /runs must be preserved",
    );

    // 3a-2. Failed /runs (503): reopen canvas when /runs fails completely (runs=[], runsKnown=false);
    // syncing in omni_ref mode must conservatively preserve ALL remaining grid_preview nodes & their edges!
    const remainingGridNode = afterDelayedRunsSync.document.nodes.find(
      (n) =>
        n.extra_params?.script_role === "grid_preview" &&
        n.id !== firstGridNode.id,
    );
    // Re-sync in grid_preview first so S01-02 also has an empty grid_preview node with edges, then test 503 failure
    runsInterceptMode = "passthrough";
    await page.getByRole("tab", { name: "文档" }).click();
    await syncMainScript.click();
    await syncDialog.getByLabel("生成链路").selectOption("grid_preview");
    await syncDialog.getByRole("button", { name: "同步并查看画布" }).click();
    await expect(syncDialog).toHaveCount(0);
    await expect(page.locator(".canvas-header")).toContainText("已保存", {
      timeout: 5000,
    });
    const beforeFail503: Project = await (
      await context.request.get(`/api/canvases/${canvasA.id}`, { headers })
    ).json();
    const s02Grid = beforeFail503.document.nodes.find(
      (n) =>
        n.extra_params?.script_role === "grid_preview" &&
        n.extra_params?.script_doc_id === docA.id &&
        n.extra_params?.script_anchor === "S01-02",
    );
    assert.ok(s02Grid, "expected S01-02 grid node before 503 test");
    void remainingGridNode;

    runsInterceptMode = "fail_503";
    await page.goto(editPath);
    await page.getByRole("tab", { name: "文档" }).click();
    await expect(selectedScriptTab).toBeVisible();
    await mainScriptEntry.click();
    await syncMainScript.click();
    await expect(syncDialog).toContainText(fileAName);
    await syncDialog.getByLabel("生成链路").selectOption("omni_ref");
    await syncDialog.getByRole("button", { name: "同步并查看画布" }).click();
    await expect(syncDialog).toHaveCount(0);
    await expect(page.locator(".canvas-header")).toContainText("已保存", {
      timeout: 5000,
    });
    const afterFail503Sync: Project = await (
      await context.request.get(`/api/canvases/${canvasA.id}`, { headers })
    ).json();
    assert.ok(
      afterFail503Sync.document.nodes.some((n) => n.id === s02Grid.id),
      "grid_preview node must be preserved when /runs fails with 503 (runsKnown=false)",
    );
    assert.ok(
      afterFail503Sync.document.edges.some(
        (e) => e.source === s02Grid.id || e.target === s02Grid.id,
      ),
      "grid_preview edges must be preserved when /runs fails with 503 (runsKnown=false)",
    );
    runsInterceptMode = "passthrough";

    // Clear multi-selection, select second shot video node (S01-02), and click "查看源剧本"
    const secondShot = afterFail503Sync.document.nodes.find((node) =>
      node.type === "video" && node.extra_params?.script_doc_id === docA.id &&
      node.extra_params?.script_anchor === "S01-02",
    );
    assert.ok(secondShot, "expected the main script's S01-02 video node");
    const secondShotNode = page
      .getByRole("group", { name: /^视频节点 S01-02/ })
      .and(page.locator(`[data-id="${secondShot.id}"]`));
    await expect(secondShotNode).toBeVisible();
    await page.locator(".react-flow__pane").click({ position: { x: 24, y: 90 } });
    await secondShotNode.click();
    await page.getByRole("button", { name: "查看源剧本" }).click();

    // Rich mode highlights the S01-02 action beat
    const highlightedBeat = mainScriptPane.locator(
      '[data-shot-anchor="S01-02"].fm-rich-jump-highlight',
    );
    await expect(highlightedBeat).toBeVisible();

    // Switch to Source mode, open S01-02 video node in right split, jump again, and ensure typing does NOT reset cursor
    await page.getByRole("button", { name: "原文", exact: true }).click();
    const videoNodeTreeRow = page
      .locator(".fm-node-tree-row")
      .filter({ hasText: "S01-02" })
      .filter({ hasNotText: "剧本提示词" })
      .first();
    await videoNodeTreeRow.scrollIntoViewIfNeeded();
    await videoNodeTreeRow.hover();
    await videoNodeTreeRow
      .getByRole("button", { name: /向右分屏打开节点/ })
      .click();
    await page
      .getByRole("button", { name: /查看源剧本.*S01-02/ })
      .click();
    await expect(sourceEditor).toBeFocused();

    // Move cursor to end of textarea and type; selectionStart must stay at the end instead of resetting
    const lenBefore = (await sourceEditor.inputValue()).length;
    await sourceEditor.evaluate((el: HTMLTextAreaElement) => {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
    await page.keyboard.type("\n△补充结尾镜头。");
    const cursorAfter = await sourceEditor.evaluate(
      (el: HTMLTextAreaElement) => ({
        pos: el.selectionStart,
        len: el.value.length,
      }),
    );
    assert.ok(cursorAfter.len > lenBefore);
    assert.equal(
      cursorAfter.pos,
      cursorAfter.len,
      "typing after 查看源剧本 must not reset cursor position",
    );

    // Wait for auto-save of 01_EP01.md AND canvasA flush before testing the script conflict
    await expect(page.getByText(/✓ 已保存/).first()).toBeVisible({
      timeout: 5000,
    });
    await page.getByRole("tab", { name: "画布" }).click();
    await expect(page.locator(".canvas-header")).toContainText("已保存", {
      timeout: 5000,
    });

    await expect(page.getByRole("tab", { name: "导演台", exact: true })).toHaveCount(0);

    await page.getByRole("tab", { name: "文档" }).click();
    await page.getByRole("treeitem").filter({ hasText: fileAName }).dblclick();
    await page.getByRole("button", { name: "原文", exact: true }).click();

    // 4. Advance server revision of 01_EP01.md to create a 409 conflict, test Cmd+S & guarded leave + draft restore
    const latestDocA = await (
      await context.request.get(`/api/workspace/scripts/${docA.id}`, { headers })
    ).json();
    const remoteUpdate = await context.request.put(`/api/workspace/scripts/${docA.id}`, {
      headers,
      data: {
        expected_revision: latestDocA.revision,
        body_md: latestDocA.body_md + "\n\n> 协作者远端备注",
      },
    });
    assert.equal(remoteUpdate.status(), 200);

    const conflictMarker = "△本地冲突草稿_跨页面保留验证";
    await sourceEditor.fill(`${latestDocA.body_md}\n${conflictMarker}`);
    await sourceEditor.press(
      process.platform === "darwin" ? "Meta+s" : "Control+s",
    );
    await expect(page.getByText("版本冲突（本地草稿已保留）").first()).toBeVisible();
    await expect(page.getByText("剧本文档已保存")).toHaveCount(0);

    // Attempting to create/duplicate/leave canvas must open the guarded leave dialog due to conflicted script
    const leaveDialog = page.getByRole("dialog", {
      name: "保存失败，仍要离开？",
    });

    // 4a. "新建画布" and "复制画布" must NOT bypass script draft protection, and "下载本地副本" must bundle unsaved_scripts!
    await page.getByRole("button", { name: "项目菜单", exact: true }).click();
    await page.getByRole("button", { name: "新建画布", exact: true }).click();
    await expect(leaveDialog).toBeVisible();
    await expect(
      leaveDialog.getByRole("button", { name: "重试保存", exact: true }),
    ).toBeDisabled();
    const [backupDownload] = await Promise.all([
      page.waitForEvent("download"),
      leaveDialog
        .getByRole("button", { name: "下载本地副本", exact: true })
        .click(),
    ]);
    const backupFilePath = await backupDownload.path();
    assert.ok(backupFilePath, "expected downloaded local backup path");
    const backupJson = JSON.parse(await readFile(backupFilePath, "utf8")) as {
      title: string;
      document: { nodes: unknown[] };
      unsaved_scripts?: Array<{
        id: string;
        path: string;
        status: string;
        saved_body_md: string;
        draft_body_md: string;
      }>;
    };
    assert.equal(backupJson.title, canvasA.title);
    assert.ok(Array.isArray(backupJson.document?.nodes));
    const exportedDocA = backupJson.unsaved_scripts?.find(
      (s) => s.id === String(docA.id),
    );
    assert.ok(exportedDocA, "unsaved_scripts must include conflicted docA");
    assert.equal(exportedDocA.path, fileAName);
    assert.equal(exportedDocA.status, "conflict");
    assert.match(exportedDocA.draft_body_md, new RegExp(conflictMarker));
    await leaveDialog.getByRole("button", { name: "取消", exact: true }).click();
    await expect(leaveDialog).toHaveCount(0);

    await page.getByRole("button", { name: "项目菜单", exact: true }).click();
    await page.getByRole("button", { name: "复制画布", exact: true }).click();
    await expect(leaveDialog).toBeVisible();
    await leaveDialog.getByRole("button", { name: "取消", exact: true }).click();
    await expect(leaveDialog).toHaveCount(0);

    await page.getByRole("button", { name: "所有画布", exact: true }).click();
    await expect(leaveDialog).toBeVisible();
    await leaveDialog.getByRole("button", { name: "仍要离开", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/canvas?workspace=${workspace}`);

    // Re-open the canvas (1st reopen) and switch to Document Workspace: local conflict draft must be preserved!
    await page.goto(editPath);
    await page.getByRole("tab", { name: "文档" }).click();
    await page.getByRole("treeitem").filter({ hasText: fileAName }).click();
    await page.getByRole("button", { name: "原文", exact: true }).click();
    await expect(sourceEditor).toHaveValue(new RegExp(conflictMarker));
    await expect(page.getByText("版本冲突（本地草稿已保留）").first()).toBeVisible();

    // Close/leave and re-open a 2nd time: conflict status MUST remain "conflict" (never turning dirty or auto-saving over collaborator body!)
    await page.getByRole("button", { name: "所有画布", exact: true }).click();
    await expect(leaveDialog).toBeVisible();
    await leaveDialog.getByRole("button", { name: "仍要离开", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/canvas?workspace=${workspace}`);

    await page.goto(editPath);
    await page.getByRole("tab", { name: "文档" }).click();
    await page.getByRole("treeitem").filter({ hasText: fileAName }).click();
    await page.getByRole("button", { name: "原文", exact: true }).click();
    await expect(sourceEditor).toHaveValue(new RegExp(conflictMarker));
    await expect(page.getByText("版本冲突（本地草稿已保留）").first()).toBeVisible();
    // Wait past the 700ms auto-save debounce and verify collaborator's body on server was NEVER overwritten
    await page.waitForTimeout(1100);
    await expect(page.getByText("版本冲突（本地草稿已保留）").first()).toBeVisible();
    const serverDocAfter2Reopens = await (
      await context.request.get(`/api/workspace/scripts/${docA.id}`, { headers })
    ).json();
    assert.match(serverDocAfter2Reopens.body_md, /> 协作者远端备注/);
    assert.doesNotMatch(serverDocAfter2Reopens.body_md, new RegExp(conflictMarker));
    await page.getByRole("button", { name: "读取服务器最新版" }).click();
    await expect(sourceEditor).toHaveValue(serverDocAfter2Reopens.body_md);

    // 7. PR #223 Round 4 Items 5 & 6:
    //    - Item 5: 375x812 with single generatable node selected (data-composer-open="true"):
    //      .insert-toolbar clears .fm-surface-switcher AND .node-composer; both "添加文本" and .fm-surface-switcher tabs are genuinely clickable!
    //    - Item 6: .multi-toolbar across 375x812, 1080x800, and 1440x900:
    //      clears .canvas-header, .fm-surface-switcher; both "预检并批量生成" and "建工作流组" are genuinely clickable!
    const createLayoutRes = await context.request.post("/api/canvases", {
      headers,
      data: { title: `布局多选验收_${runTag}` },
    });
    assert.equal(createLayoutRes.status(), 200, await createLayoutRes.text());
    const canvasLayout = await createLayoutRes.json();
    const putLayoutRes = await context.request.put(
      `/api/canvases/${canvasLayout.id}/document`,
      {
        headers,
        data: {
          title: canvasLayout.title,
          expected_revision: canvasLayout.revision,
          document: {
            schemaVersion: 1,
            nodes: [
              {
                ...newNode("video", 62, 245, 1),
                id: "layout-vid-1",
                title: "分镜视频 1",
                width: 160,
                height: 100,
                prompt: "雨夜霓虹街道",
              },
              {
                ...newNode("image", 62, 365, 1),
                id: "layout-img-1",
                title: "参考画面 1",
                width: 160,
                height: 100,
                prompt: "青石板特写",
              },
            ],
            edges: [],
            shots: ["layout-vid-1"],
          },
        },
      },
    );
    assert.equal(putLayoutRes.status(), 200, await putLayoutRes.text());

    const rectsOverlap = (
      a: { x: number; y: number; width: number; height: number },
      b: { x: number; y: number; width: number; height: number },
    ) =>
      a.x < b.x + b.width - 1 &&
      a.x + a.width > b.x + 1 &&
      a.y < b.y + b.height - 1 &&
      a.y + a.height > b.y + 1;

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/canvas/${canvasLayout.id}?workspace=${workspace}`);
    await expect(page.getByRole("tab", { name: "画布", exact: true })).toHaveAttribute("aria-selected", "true");
    const vidLocator = page.locator('.react-flow__node[data-id="layout-vid-1"]');
    await expect(vidLocator).toBeVisible();

    // --- Item 5: Select single generatable video node at 375x812 -> data-composer-open="true" ---
    await vidLocator.click();
    await expect(page.locator(".canvas-workspace")).toHaveAttribute(
      "data-composer-open",
      "true",
    );
    await expect(page.locator(".node-composer")).toBeVisible();
    await page.waitForTimeout(80);

    const hdItem5 = await page.locator(".canvas-header").boundingBox();
    const swItem5 = await page.locator(".fm-surface-switcher").boundingBox();
    const insItem5 = await page.locator(".insert-toolbar").boundingBox();
    const selItem5 = await page.locator(".selection-toolbar").boundingBox();
    const compItem5 = await page.locator(".node-composer").boundingBox();
    assert.ok(hdItem5 && swItem5 && insItem5 && selItem5 && compItem5);
    assert.equal(
      rectsOverlap(insItem5, swItem5),
      false,
      `375x812 composer-open: .insert-toolbar (${JSON.stringify(insItem5)}) must NOT overlap .fm-surface-switcher (${JSON.stringify(swItem5)})`,
    );
    assert.ok(
      insItem5.y >= swItem5.y + swItem5.height - 1,
      `375x812 composer-open: .insert-toolbar top (${insItem5.y}) must sit below .fm-surface-switcher (${swItem5.y + swItem5.height})`,
    );
    assert.ok(
      insItem5.y + insItem5.height <= compItem5.y + 1,
      `375x812 composer-open: .insert-toolbar bottom (${insItem5.y + insItem5.height}) must stay above .node-composer (${compItem5.y})`,
    );
    assert.ok(
      selItem5.y >= swItem5.y + swItem5.height - 1,
      `375x812 composer-open: .selection-toolbar top (${selItem5.y}) must sit below .fm-surface-switcher (${swItem5.y + swItem5.height})`,
    );

    // Genuinely click .fm-surface-switcher tabs while composer is open at 375x812
    await page
      .locator(".fm-surface-switcher")
      .getByRole("tab", { name: "文档", exact: true })
      .click();
    await expect(page.locator(".fm-doc-workspace")).toBeVisible();
    await page
      .locator(".fm-surface-switcher")
      .getByRole("tab", { name: "画布", exact: true })
      .click();
    await expect(page.locator(".node-composer")).toBeVisible();

    // Genuinely click "添加文本" inside .insert-toolbar while composer is open at 375x812
    await expect(page.locator(".content-node.kind-text")).toHaveCount(0);
    await page
      .locator(".insert-toolbar")
      .getByRole("button", { name: "添加文本", exact: true })
      .click();
    await expect(page.locator(".content-node.kind-text")).toHaveCount(1);

    // --- Item 6: Multi-select .multi-toolbar across 375x812, 1080x800, and 1440x900 ---
    const verifyMultiToolbarAtViewport = async (
      label: string,
      vw: number,
      vh: number,

    ) => {
      await page.setViewportSize({ width: vw, height: vh });
      await page.waitForTimeout(80);
      const multiBar = page.getByRole("toolbar", { name: "多选批量操作" });
      if (!(await multiBar.isVisible())) {
        await page.keyboard.press("Escape");
        await page.locator(".canvas-workspace").focus();
        await page.keyboard.press("Control+a");
      }
      await expect(multiBar).toBeVisible();
      await expect(multiBar.getByLabel("已选 3 个节点")).toHaveText("3 节点");
      await expect(multiBar.getByRole("button", { name: /镜头列表/ })).toHaveCount(0);

      const hd = await page.locator(".canvas-header").boundingBox();
      const sw = await page.locator(".fm-surface-switcher").boundingBox();
      const mb = await multiBar.boundingBox();
      assert.ok(hd && sw && mb);
      assert.ok(
        mb.x >= 0 && mb.x + mb.width <= vw + 1,
        `${label}: .multi-toolbar must stay within viewport [0..${vw}]: ${JSON.stringify(mb)}`,
      );
      assert.ok(
        mb.y >= hd.y + hd.height - 1,
        `${label}: .multi-toolbar top (${mb.y}) must sit below .canvas-header (${hd.y + hd.height})`,
      );
      assert.equal(
        rectsOverlap(mb, sw),
        false,
        `${label}: .multi-toolbar (${JSON.stringify(mb)}) must NOT overlap .fm-surface-switcher (${JSON.stringify(sw)})`,
      );
      await multiBar.getByRole("button", {name:"更多选区操作"}).click();
      // Genuinely click "预检并批量生成" -> opens PrecheckCostModal -> close modal
      await multiBar
        .getByRole("button", { name: "预检并批量生成", exact: true })
        .click();
      const precheckDialog = page
        .locator("dialog[open]")
        .filter({ hasText: "多选批量预检" });
      await expect(precheckDialog).toBeVisible();
      await precheckDialog
        .getByRole("button", { name: "取消", exact: true })
        .click();
      await expect(precheckDialog).toHaveCount(0);
    };

    await verifyMultiToolbarAtViewport("375x812", 375, 812);
    await verifyMultiToolbarAtViewport("1080x800", 1080, 800);
    await verifyMultiToolbarAtViewport("1440x900", 1440, 900);
    await launcher.click();
    await expect(agentPanel.locator(".fm-chat-composer").getByText("已选 3 个节点", { exact: true })).toBeVisible();
    await agentPanel.getByRole("button", { name: "收起 AI 创作助手" }).click();
    const multiBarFinal = page.getByRole("toolbar", { name: "多选批量操作" });
    await multiBarFinal.getByRole("button", {name:"编组",exact:true}).click();
    await multiBarFinal
      .getByRole("button", { name: "建工作流组", exact: true })
      .click();
    await expect(page.locator(".fm-group-node")).toHaveCount(1);

    await page.getByRole("button", { name: "项目菜单", exact: true }).click();
    await page.getByRole("button", { name: "新建画布", exact: true }).click();
    await page.waitForURL((url) => /^\/canvas\/[^/]+$/.test(url.pathname) && url.pathname !== "/canvas/" + canvasLayout.id);
    const newCanvasId = new URL(page.url()).pathname.split("/").pop();
    await page.getByRole("tab", { name: "文档", exact: true }).click();
    // Let the workspace finish opening its first script before selecting file B.
    const syncScript = page.getByRole("button", { name: "同步分镜到画布", exact: true });
    await expect(syncScript).toBeVisible();
    await page.getByRole("treeitem").filter({ hasText: fileBName }).dblclick();
    await expect(page.getByRole("tab", { selected: true }).filter({ hasText: fileBName })).toBeVisible();
    await syncScript.click();
    await expect(syncDialog).toContainText(fileBName);
    await syncDialog.getByRole("button", { name: "同步并查看画布" }).click();
    await expect(page.getByRole("tab", { name: "画布", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect.poll(async () => {
      const response = await context.request.get(`/api/canvases/${newCanvasId}`, { headers });
      const saved: Project = await response.json();
      return saved.document.nodes.some((node) => node.type === "video" && node.extra_params?.script_doc_id === docB.id);
    }).toBe(true);

    if (!externalOrigin) {
      let releaseConfig!: () => void;
      const configReady = new Promise<void>(resolve => { releaseConfig = resolve; });
      await page.route("**/api/chat/config", async route => {
        await configReady;
        await route.continue();
      }, { times: 1 });
      await launcher.click();
      const input = agentPanel.getByRole("textbox", { name: "发送消息" });
      await expect(agentPanel.locator(".fm-floating-agent-head").getByRole("button", { name: "新对话" })).toBeVisible();
      try {
        await input.fill("请参考@" + fileAName);
        await expect(agentPanel.getByRole("option", { name: new RegExp(fileAName) })).toBeVisible();
      } finally {
        releaseConfig();
      }
      await expect(agentPanel.getByRole("button", { name: /^对话模型：/ })).toBeVisible();
      await expect(input).toBeFocused();
      await input.press("Enter");
      await expect(input).toHaveValue("请参考@" + fileAName + " ");
      await page.reload();
      await launcher.click();
      await expect(input).toHaveValue("请参考@" + fileAName + " ");
      await input.press("End");
      await input.pressSequentially("给当前画布加一个灯塔镜头并生成视频");
      const accepted = page.waitForRequest(req => req.method() === "POST" && /\/api\/chats\/[^/]+\/messages$/.test(req.url()));
      await agentPanel
        .getByRole("button", { name: "发送", exact: true })
        .click();
      assert.ok((await accepted).postDataJSON().context.script_ids.includes(docA.id));
      await expect(
        page.getByRole("textbox", { name: "节点名称 新灯塔镜头", exact: true }),
      ).toHaveCount(1, { timeout: 20000 });
      const job = agentPanel.getByRole("button", {
        name: /^生成视频 · .* 积分$/,
      });
      await expect(job).toBeEnabled({ timeout: 20000 });
      const canvasUrl = `/api/canvases/${newCanvasId}`;
      const readCanvas = async (): Promise<Project> =>
        (await context.request.get(canvasUrl, { headers })).json();
      const originalClip = execFileSync("ffmpeg", [
        "-v", "error", "-f", "lavfi", "-i", "color=red:s=64x36:r=12:d=1",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "frag_keyframe+empty_moov",
        "-f", "mp4", "pipe:1",
      ], { timeout: 10000 });
      const uploaded = await context.request.post("/api/assets?kind=video", {
        headers: { ...headers, "Content-Type": "video/mp4", "X-File-Name": "old-lighthouse.mp4" },
        data: originalClip,
      });
      assert.equal(uploaded.status(), 200, await uploaded.text());
      const imported = (await uploaded.json()).id;
      const canvas = await readCanvas();
      const lighthouse = canvas.document.nodes.find(({ title }) => title === "新灯塔镜头")!;
      const savedImport = await context.request.put(canvasUrl + "/document", {
        headers,
        data: {
          title: canvas.title,
          expected_revision: canvas.revision,
          document: {
            ...canvas.document,
            nodes: canvas.document.nodes.map((node) =>
              node.id === lighthouse.id ? { ...node, media_id: imported, use_media: true } : node,
            ),
            shots: [lighthouse.id],
          },
        },
      });
      assert.equal(savedImport.status(), 200, await savedImport.text());
      await page.reload();
      const playLighthouse = page.getByRole("button", { name: "播放 新灯塔镜头", exact: true });
      const canvasPreview = page.getByRole("dialog", { name: "新灯塔镜头", exact: true });
      await playLighthouse.click();
      await expect(canvasPreview.locator("video")).toHaveAttribute("src", "/media/" + imported);
      await canvasPreview.getByRole("button", { name: "关闭", exact: true }).click();
      await launcher.click();
      await agentPanel.getByRole("button", { name: "重新报价", exact: true }).click();
      await expect(job).toBeEnabled();
      await job.click();
      await expect(
        agentPanel.getByText(/新灯塔镜头 · (已提交视频任务|视频已生成) #/),
      ).toBeVisible();
      const runs = async (): Promise<Job[]> => {
        const response = await context.request.get(
          `/api/canvases/${newCanvasId}/runs`,
          { headers },
        );
        return (await response.json()).runs;
      };
      await expect
        .poll(
          async () =>
            (await runs()).find((run) => run.status === "done")?.result,
          { timeout: 30000 },
        )
        .toBeTruthy();
      const video = (await runs()).find((run) => run.status === "done")!;
      await expect(agentPanel.locator(".fm-chat-bill")).toHaveCount(0);
      assert.notEqual(video.result, imported);
      const media = await context.request.get("/media/" + video.result, {
        headers: { ...headers, range: "bytes=0-15" },
      });
      expect(media.status()).toBe(206);
      expect((await media.body()).subarray(4, 8).toString()).toBe("ftyp");
      const preview = agentPanel.getByLabel("新灯塔镜头的视频");
      await expect(preview).toHaveAttribute(
        "src",
        "/media/" + video.result + "?delivery=direct",
        {
          timeout: 20000,
        },
      );
      await agentPanel.getByRole("button", { name: "收起 AI 创作助手" }).click();
      await playLighthouse.click();
      await expect(canvasPreview.locator("video")).toHaveAttribute("src", "/media/" + video.result);
      await canvasPreview.getByRole("button", { name: "关闭", exact: true }).click();
      const ticket = await context.request.post(canvasUrl + "/shots/download", {
        headers, data: { expected_revision: (await readCanvas()).revision },
      });
      assert.equal(ticket.status(), 200, await ticket.text());
      const archive = await context.request.get((await ticket.json()).url, { headers });
      assert.equal(archive.status(), 200);
      const generatedClip = await context.request.get("/media/" + video.result, { headers });
      assert.equal(generatedClip.status(), 200);
      const zip = await archive.body();
      assert.ok(zip.includes(await generatedClip.body()));
      assert.ok(!zip.includes(originalClip));
      await page.reload();
      await launcher.click();
      await expect(
        agentPanel.getByText(/新灯塔镜头 · (已提交视频任务|视频已生成) #/),
      ).toBeVisible();
      await expect(preview).toHaveAttribute(
        "src",
        "/media/" + video.result + "?delivery=direct",
      );
      await preview.evaluate(async (video: HTMLVideoElement) => {
        video.muted = true;
        await video.play();
      });
      await expect.poll(() => preview.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0);
      await expect(
        agentPanel.getByRole("button", { name: /^生成视频 · / }),
      ).toHaveCount(0);

      const title = page.getByRole("textbox", { name: "画布名称" });
      const previousTitle = await title.inputValue();
      const rename = async () => {
        await input.fill("把画布改名为海岸片场");
        await agentPanel
          .getByRole("button", { name: "发送", exact: true })
          .click();
      };
      await rename();
      await expect(title).toHaveValue("海岸片场", { timeout: 20000 });
      await page.locator(".canvas-workspace").focus();
      await page.keyboard.press("Control+z");
      await expect(title).toHaveValue(previousTitle);
      await page.keyboard.press("Control+Shift+z");
      await expect(title).toHaveValue("海岸片场");
      await expect(page.locator(".save-state")).toHaveText("已保存");

      // Hold the incoming assistant revision while the artist types a local change.
      await title.fill("海岸片场 · 初稿");
      await title.blur();
      await expect.poll(async()=> {
        const response=await context.request.get(`/api/canvases/${newCanvasId}`,{headers});
        return (await response.json()).title;
      }).toBe("海岸片场 · 初稿");
      await expect(page.locator(".save-state")).toHaveText("已保存");
      const projectUrl = `/api/canvases/${newCanvasId}`;
      const pollingUrl = "**" + projectUrl + "/changes?*";
      await page.route(pollingUrl, async (route) => {
        const since = new URL(route.request().url()).searchParams.get("since");
        await route.fulfill({ json: { revision: Number(since) } });
      });
      let releaseRevision!: () => void;
      const pendingRevision = new Promise<void>((resolve) => { releaseRevision = resolve; });
      let readRevision = false;
      await page.route("**" + projectUrl, async (route) => {
        const response = await route.fetch();
        if (!readRevision && response.ok() && (await response.json()).title === "海岸片场") {
          readRevision = true;
          await pendingRevision;
        }
        await route.fulfill({ response });
      });
      try {
        await rename();
        await expect.poll(() => readRevision, { timeout: 20000 }).toBe(true);
        await title.fill("正在编辑的海岸片场");
        releaseRevision();
        await expect(page.locator(".save-state")).toHaveText("保存冲突");
      } finally {
        releaseRevision();
        await page.unroute(pollingUrl);
      }
      await expect(title).toHaveValue("正在编辑的海岸片场");
      await page.unroute("**" + projectUrl);
      await page.reload();
      await expect(title).toHaveValue("正在编辑的海岸片场");
      await expect(page.locator(".save-state")).toHaveText("保存冲突");
      const server = await context.request.get(projectUrl, { headers });
      expect((await server.json()).title).toBe("海岸片场");
      console.log(
        "PASS canvas assistant: repriced an imported clip, replaced it in the canvas and shot archive after Veo generation, restored the chat preview, and retained a concurrent local draft",
      );
      await verifyAssistantUndoDuringCollaboration(context, page, origin, workspace);
    }
    await verifyCanvasSelection(context,page,origin,workspace);
    await verifyCanvasClip(context,page,origin,workspace);
    await verifyCanvasCutout(context,page,origin,workspace);
    await verifyCanvasCollaboration(context,page,origin,workspace);
    console.log(
      "PASS script-workspace-fusion-browser: <=760px layout, directory-rename child alignment, slow-search invalidation, draft-safe search/replace, rich+source jump, 2x close/reopen conflict retention, and document sync to a new canvas verified",
    );
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.close();
  } finally {
    await context.close();
  }
} finally {
  await browser?.close();
  if (harness && exited) {
    harness.kill("SIGTERM");
    await exited;
  }
}
