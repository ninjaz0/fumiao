import assert from "node:assert/strict";
import { chromium, type Page } from "@playwright/test";
import playwright from "@playwright/test/package.json" with { type: "json" };

const savedPrompt = "保留上一版的布光，重新拍摄产品侧面。";
const editedPrompt = savedPrompt + "使用暖色背景。";
const teamName = "产品摄影组";
const ids = [8, 7, 6, 5, 4, 3, 2, 1];
const results = ids.map((id) => "result-" + id);
const cards = ids.map((id, i) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><title>${results[i]}</title></svg>`;
  return `<div data-job="${id}"><img src="data:image/svg+xml,${encodeURIComponent(svg)}"></div>`;
});
const html = `<!doctype html><meta charset="utf-8">
  <aside class="side"><button class="workspace-switch" title="${teamName}"></button></aside>
  <main id="home-composer"><div class="composer">
    <div id="prompt" contenteditable="true">${savedPrompt}</div>
    <span class="composer-credit">最高 0.25</span><button data-act="submit">提交</button>
  </div></main><section id="recent-grid">${cards.join("")}</section>`;

interface Trace {
  editablePolls: number;
  readyPolls: number;
  armed: number;
  beforeInput: number;
  input: number;
  enabled?: number;
}

declare global {
  interface Window { calibration: Trace }
}

async function sample(page: Page, delayMs: number) {
  await page.goto("about:blank");
  await page.setContent(html);
  await page.evaluate(async (delayMs) => {
    await Promise.all(Array.from(document.images, (image) => image.decode()));
    const editor = document.querySelector<HTMLElement>("#prompt")!;
    const submit = document.querySelector<HTMLButtonElement>('[data-act="submit"]')!;
    submit.disabled = delayMs > 0;
    const trace: Trace = { editablePolls: 0, readyPolls: 0, armed: NaN, beforeInput: NaN, input: NaN };
    window.calibration = trace;
    editor.addEventListener(
      "beforeinput",
      (event) => {
        if (event.isTrusted) trace.beforeInput = performance.now();
      },
      { once: true },
    );
    editor.addEventListener(
      "input",
      (event) => {
        if (!event.isTrusted) return;
        trace.input = performance.now();
        if (delayMs) {
          setTimeout(() => {
            submit.disabled = false;
            trace.enabled = performance.now();
          }, delayMs);
        }
      },
      { once: true },
    );
    trace.armed = performance.now();
  }, delayMs);

  // Match the two predicates and the intervening action in 34069209's measure().
  const editable = await page.waitForFunction(
    ({ savedPrompt, teamName }) => {
      window.calibration.editablePolls++;
      const prompt = document.querySelector<HTMLElement>("#home-composer #prompt");
      return (
        prompt?.isContentEditable &&
        prompt.getClientRects().length > 0 &&
        prompt.innerText === savedPrompt &&
        document.querySelector(".side .workspace-switch")?.getAttribute("title") === teamName &&
        performance.now()
      );
    },
    { savedPrompt, teamName },
  );
  await page.locator("#prompt").fill(editedPrompt);
  const ready = await page.waitForFunction(
    ({ editedPrompt, ids, results }) => {
      window.calibration.readyPolls++;
      const prompt = document.querySelector<HTMLElement>("#prompt");
      const submit = document.querySelector<HTMLButtonElement>('.composer [data-act="submit"]');
      const cards = Array.from(document.querySelectorAll<HTMLElement>("#recent-grid [data-job]"));
      if (
        document.activeElement !== prompt ||
        prompt?.innerText !== editedPrompt ||
        document.querySelector("#home-composer .composer-credit")?.textContent !== "最高 0.25" ||
        !submit ||
        submit.disabled ||
        cards.length !== ids.length ||
        !cards.every((card, i) => {
          const image = card.querySelector("img");
          return (
            Number(card.dataset.job) === ids[i] &&
            card.getClientRects().length &&
            image?.complete &&
            image.naturalWidth > 0 &&
            image.currentSrc.includes(results[i])
          );
        })
      )
        return false;
      return performance.now();
    },
    { editedPrompt, ids, results },
  );

  const trace = await page.evaluate(() => window.calibration);
  const editableObserved = await editable.jsonValue();
  const readyObserved = await ready.jsonValue();
  const prerequisite = delayMs ? trace.enabled : trace.input;
  assert.ok(typeof editableObserved === "number" && typeof readyObserved === "number");
  assert.ok(prerequisite !== undefined);
  assert.equal(trace.editablePolls, 1);
  assert.ok(trace.armed <= editableObserved && editableObserved <= trace.beforeInput);
  assert.ok(
    trace.beforeInput <= trace.input &&
      trace.input <= prerequisite &&
      prerequisite <= readyObserved,
  );
  if (delayMs) assert.ok(prerequisite - trace.input >= delayMs - 1, "submit enabled early");
  else assert.equal(trace.readyPolls, 1);
  return {
    delayMs,
    ...trace,
    editableObserved,
    readyObserved,
    editableToReadyMs: readyObserved - editableObserved,
    editableToBeforeInputMs: trace.beforeInput - editableObserved,
    beforeInputToInputMs: trace.input - trace.beforeInput,
    inputToPrerequisiteMs: prerequisite - trace.input,
    prerequisiteToObservedMs: readyObserved - prerequisite,
  };
}

assert.equal(playwright.version, "1.65.1");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, offline: true });
  page.setDefaultTimeout(5000);
  const runs = [];
  for (let round = 0; round <= 9; round++) {
    for (const delay of round % 2 ? [0, 80] : [80, 0]) {
      const row = await sample(page, delay);
      if (round > 0) runs.push({ round, ...row });
    }
  }
  assert.ok(
    runs.some((r) => r.delayMs && r.readyPolls > 1),
    "delayed control never retried",
  );
  console.log(
    JSON.stringify(
      { playwright: playwright.version, chromium: browser.version(), node: process.version, runs },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
