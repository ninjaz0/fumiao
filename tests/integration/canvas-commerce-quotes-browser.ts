import assert from "node:assert/strict";
import test from "node:test";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import sharp from "sharp";
import type { CommerceRequest } from "../../apps/web/canvas-editor/workbench/commerce.js";

test("商品套图按可用报价选择模型，切换参考时同步更换签价和单价", async (t) => {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(), loader: "tsx", contents: `
        import React from "react";
        import {createRoot} from "react-dom/client";
        import {CommerceEdit} from "./apps/web/canvas-editor/workbench/CommerceEdit";
        const models = [["preferred", "默认线路"], ["fallback", "备选线路"]];
        const forms = Object.fromEntries(models.map(([id]) => [id, {
          canvas: true, fields: {
            ratio: {type:"string", enum:["1:1"]},
            resolution: {type:"string", enum:[id === "preferred" ? "1K" : "2K"], default:id === "preferred" ? "1K" : "2K"}
          }, references: {min:1, max:2}, tiers: []
        }]));
        const studio = {model_forms:forms,ratios:["1:1"],workspace_id:19,
          credits:{available:100},pricing:{revision:7,published:models.map(([model]) => ({model,price:{kind:"image"}}))}};
        createRoot(document.getElementById("root")).render(<CommerceEdit tool="商品套图" media={"a".repeat(32)}
          models={models} studio={studio} assets={[{id:"b".repeat(32), title:"第二张商品图",kind:"image"}]}
          upload={async()=>{throw Error("unused")}} close={()=>{}} save={async order=>{window.accepted=order}}/>);
      `,
    },
    bundle: true, write: false, jsx: "automatic", loader: { ".css": "empty" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: "white" } }).png().toBuffer();
  let denied = false;
  const source = "a".repeat(32), extra = "b".repeat(32);
  let release!: () => void;
  const holdNewRefs = new Promise<void>(resolve => { release = resolve; });
  await page.route("http://commerce.test/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/quotes/batch") {
      const { items } = route.request().postDataJSON() as { items: { model: string; refs: string[] }[] };
      if (items.some(i => i.refs.length > 1)) await holdNewRefs;
      return route.fulfill({ json: { price_revision: 7, items: items.map(({ model, refs }) =>
        denied || (model === "preferred" && refs.length === 1)
          ? { model, allowed: false, priced: false, reason: "当前线路已停止接单" }
          : { model, allowed: true, priced: true, exact_credits: model === "fallback" ? "2.500000000001" : "3",
            route_revision: model + "-route", price_revision_id: model + "-price" },
      ) } });
    }
    if (path.startsWith("/media/")) return route.fulfill({ contentType: "image/png", body: png });
    return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
  });
  async function open() {
    await page.goto("http://commerce.test/");
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByLabel("商品描述").fill("商品外观");
  }
  const submit = page.getByRole("button", { name: "生成商品套图" });
  const status = page.getByRole("status");
  async function accepted() {
    const order = await page.evaluate(() => (window as Window & { accepted?: CommerceRequest }).accepted);
    assert.ok(order);
    return order;
  }
  await open();
  await page.getByRole("button", { name: "套图模板" }).click();
  await page.getByLabel("商品摄影", { exact: true }).check();
  await page.keyboard.press("Escape");
  await expect(status).toHaveText("✦ 5.000000000002");
  await submit.click();
  const fallback = await accepted();
  assert.deepEqual([fallback.model, fallback.params.resolution, fallback.refs, fallback.outputs.length],
    ["fallback", "2K", [source], 2]);
  assert.deepEqual(fallback.quote, { price_revision: 7, route_revision: "fallback-route",
    price_revision_id: "fallback-price", max_charge: "2.500000000001" });
  assert.equal(fallback.total, "5.000000000002");

  await page.getByRole("button", { name: "编辑商品参考" }).click();
  await page.getByRole("button", { name: "第二张商品图" }).click();
  await page.getByRole("button", { name: "完成选择" }).click();
  await expect(submit).toBeDisabled();
  release();
  await expect(status).toHaveText("✦ 6");
  await submit.click();
  const preferred = await accepted();
  assert.deepEqual([preferred.model, preferred.params.resolution, preferred.refs, preferred.quote],
    ["preferred", "1K", [source, extra], { price_revision: 7, route_revision: "preferred-route",
      price_revision_id: "preferred-price", max_charge: "3" }]);
  denied = true;
  await open();
  await expect(status).toHaveText("当前线路已停止接单");
  await expect(submit).toBeDisabled();
  await expect(page.getByRole("button", { name: "仅创建节点" })).toBeEnabled();
});

test("商品替换 4K 仅允许报价和接单协议都能表达的原生规格", async (t) => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
      import React from "react";
      import {createRoot} from "react-dom/client";
      import {useCommerceQuote} from "./apps/web/canvas-editor/workbench/commerce";
      const model = "private-replacement";
      const args = new URLSearchParams(location.search);
      const published = args.get("route") === "native";
      const input = args.get("input");
      const values = input === "size" ? ["1024x1024","4096x4096"] : ["1K",input];
      const field = input === "size" ? "size" : "resolution";
      const form = {fields:{[field]:{type:"string",enum:values,default:values[0]}}, references:{min:2,max:2},tiers:[]};
      const studio = {model_forms:{[model]:form}, ratios:["1:1"], workspace_id:1, credits:{available:20},
        pricing:{revision:8, items:[], published:published?[{model,price:{kind:"image"}}]:[]}};
      function App() {
        const quote = useCommerceQuote(studio, [[model,model]], {
          refs:["a".repeat(32),"b".repeat(32)],width:4096,height:4096,count:1,resolution:"4K",native4K:true
        });
        return <div role="status" data-draft={quote.canSaveDraft}>{quote.cost}</div>;
      }
      createRoot(document.getElementById("root")).render(<App/>);
    ` }, bundle:true,write:false,jsx:"automatic",loader:{".css":"empty"},define:{"process.env.NODE_ENV":'"production"'},
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const requests: Record<string, string | Record<string, string>>[] = [];
  await page.route("http://commerce.test/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/quotes/batch") {
      const { items } = route.request().postDataJSON();
      requests.push(...items);
      return route.fulfill({ json: { price_revision:8,items:items.map(() => ({
        allowed:true,priced:true,exact_credits:"4.75",route_revision:"route",price_revision_id:"price",
      })) } });
    }
    return path === "/app.js" ? route.fulfill({contentType:"text/javascript",body:bundle.outputFiles[0].text}) :
      route.fulfill({contentType:"text/html",body:'<div id="root"></div><script src="/app.js"></script>'});
  });
  for (const input of ["size","4k","4K"]) for (const route of ["legacy","native"]) {
    requests.length=0;
    await page.goto("http://commerce.test/?route="+route+"&input="+input);
    const status=page.getByRole("status");
    if (route==="legacy" && input!=="4K") {
      await expect(status).toContainText("不支持超清");
      await expect(status).toHaveAttribute("data-draft","false");
      assert.equal(requests.length,0);
    } else {
      await expect(status).toContainText("4.75");
      await expect(status).toHaveAttribute("data-draft","true");
      assert.equal(requests.length,1);
      const item=requests[0];
      if (route==="legacy") assert.equal(item.resolution,"4K");
      else {
        const native = item.params as Record<string,string>;
        assert.equal(input==="size"?native.size:native.resolution,input==="size"?"4096x4096":input);
      }
    }
  }
});
