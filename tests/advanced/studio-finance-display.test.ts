import assert from "node:assert/strict";
import test from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRequire } from "node:module";
import {
  evaluateCreditAdjustment,
  evaluateRechargeYuan,
} from "../../apps/web/studio/settings-credits-helpers.js";
import type { StudioState } from "../../apps/web/studio/state.js";

Object.assign(globalThis, { React });
// The settings dialog imports styles that the web bundler normally handles.
createRequire(import.meta.url).extensions[".css"] = () => {};
const creditsModule = "../../apps/web/studio/SettingsCredits.tsx";
const { Credits, RechargeForm } = await import(creditsModule);
const adminModule = "../../apps/web/studio/SettingsCreditAdmin.tsx";
const { CreditAdmin } = await import(adminModule);
const noop = () => {};
const wallet = {
  available: 12000,
  reserved: 0.000000000001,
  exact: {
    available: "11999.999999999999",
    reserved: "0.000000000001",
    balance: "12000",
  },
};

const rechargeCases = [
  { min_yuan: 1, max_yuan: 1, initial: 1 },
  { min_yuan: 2, max_yuan: 9, initial: 9 },
  { min_yuan: 1, max_yuan: 10_000, initial: 10 },
  { min_yuan: 8, max_yuan: 13, initial: 10 },
  { min_yuan: 16, max_yuan: 32, initial: 16 },
  { min_yuan: 1_234, max_yuan: 2_345, initial: 1_234 },
];

test("Studio recharge accepts whole yuan at and within each configured interval", () => {
  const formattedYuan = new Intl.NumberFormat("en-US");
  for (const { min_yuan: min, max_yuan: max, initial } of rechargeCases) {
    const bounds = { min_yuan: min, max_yuan: max };
    for (const amount of new Set([min, initial, Math.floor((min + max) / 2), max])) {
      const witness = `${amount} yuan within ${min}–${max}`;
      assert.deepEqual(
        evaluateRechargeYuan(String(amount), bounds),
        { valid: true, amount, credits: 10 * amount, error: "" },
        witness,
      );
      for (const suffix of [".0", ".5"]) {
        assert.deepEqual(
          evaluateRechargeYuan(`${amount}${suffix}`, bounds),
          { valid: false, amount: null, credits: null, error: "充值金额仅支持整数元" },
          `${amount}${suffix}, ${witness}`,
        );
      }
    }
    for (const [amount, error] of [
      [min - 1, `单笔最低充值 ¥${formattedYuan.format(min)}`],
      [max + 1, `单笔最高充值 ¥${formattedYuan.format(max)}`],
    ]) {
      assert.deepEqual(
        evaluateRechargeYuan(String(amount), bounds),
        { valid: false, amount: null, credits: null, error },
        `${amount} yuan outside ${min}–${max}`,
      );
    }
  }
});

test("Studio recharge renders the configured range and the credits for its initial amount", () => {
  const state = {
    workspace_id: 23,
    workspaces: [
      { id: 23, name: "测试空间", kind: "personal", member_count: 1, revision: 1 },
    ],
  } satisfies Pick<StudioState, "workspace_id" | "workspaces">;
  const formattedYuan = new Intl.NumberFormat("en-US");
  const formattedCredits = new Intl.NumberFormat();
  for (const { min_yuan: min, max_yuan: max, initial } of rechargeCases) {
    const output = renderToStaticMarkup(
      createElement(RechargeForm, {
        config: {
          min_yuan: min,
          max_yuan: max,
          methods: [{ id: "synthetic", label: "测试付款" }],
          orders: [],
        },
        state,
        detail: noop,
      }),
    );
    const witness = `${min}–${max} yuan, initial ${initial}`;
    const input = output.match(/<input\b[^>]*\bname="yuan"[^>]*>/)?.[0];
    assert.ok(input, witness);
    for (const attribute of [
      'type="number"', `min="${min}"`, `max="${max}"`, 'step="1"', `value="${initial}"`,
    ]) {
      assert.ok(input.includes(` ${attribute}`), `${witness}, expected ${attribute}`);
    }
    assert.equal(
      output.match(/<p\b[^>]*id="recharge-yuan-hint"[^>]*>([^<]*)<\/p>/)?.[1],
      `单笔充值 ¥${formattedYuan.format(min)}–¥${formattedYuan.format(max)}，仅支持整数元`,
      witness,
    );
    assert.equal(
      output.match(/<strong\b[^>]*id="recharge-total"[^>]*>([^<]*)<\/strong>/)?.[1],
      formattedCredits.format(10 * initial),
      witness,
    );
  }
});

test("member credit settings preserve every decimal in the wallet and the ledger balance after a spend", () => {
  const state = {
    credits: wallet,
    workspace_id: 23,
    credit_history: [
      {
        id: 2,
        created: 5,
        action: "spend",
        amount: 1e-12,
        balance: 10000,
        exact: {
          amount: "0.000000000001",
          balance: "9999.999999999999",
          reserved: "0",
        },
      },
      { id: 1, created: 4, action: "adjust", amount: 10 },
    ],
  } as unknown as StudioState;
  const output = renderToStaticMarkup(
    createElement(Credits, {
      state,
      recharge: noop,
      history: noop,
      notify: noop,
    }),
  );
  for (const expected of [
    "11,999.999999999999",
    "0.000000000001",
    "−0.000000000001",
    "9,999.999999999999",
    "+10",
  ])
    assert.ok(output.includes(expected), expected);
});

test("administrative account totals add exact decimals and keep whole credits legible", () => {
  const accounts = [
    {
      workspace: 1,
      kind: "team" as const,
      name: "A",
      username: null,
      ...wallet,
    },
    {
      workspace: 2,
      kind: "team" as const,
      name: "B",
      username: null,
      available: 12,
      reserved: 0,
    },
  ];
  const output = renderToStaticMarkup(
    createElement(CreditAdmin, {
      accounts,
      dialogOpen: false,
      request: async () => ({}),
      refresh: async () => {},
      notify: noop,
      open: noop,
    }),
  );
  for (const expected of [
    "12,011.999999999999",
    "11,999.999999999999",
    "0.000000000001",
  ])
    assert.ok(output.includes(expected), expected);
  const overdraw = evaluateCreditAdjustment("12000", -1, wallet);
  assert.equal(overdraw.valid, false);
  assert.ok(overdraw.error.includes("11,999.999999999999"));
  assert.equal(overdraw.projected, "-0.000000000001");
  assert.equal(
    evaluateCreditAdjustment("1", 1, wallet).projected,
    "12000.999999999999",
  );
});

test("budget usage keeps a nearly exhausted cap distinct from its exact threshold and accepts legacy integers", async () => {
  const budgetModule = "../../apps/web/studio/SettingsBudgets.tsx";
  const { BudgetPolicyUsage } = await import(budgetModule);
  const policy = {
    id: "policy",
    scope_type: "workspace",
    scope_id: "23",
    period: "monthly",
    mode: "cap",
    enabled: true,
    spent: 100000,
    held: 0,
    total_committed: 100000,
    cap_limit: 100000,
    warn_limit: 0,
  };
  const output = renderToStaticMarkup(
    createElement(BudgetPolicyUsage, {
      policy: {
        ...policy,
        exact: {
          spent: "99999.999999999998",
          held: "0.000000000001",
          committed: "99999.999999999999",
          warn_limit: "0",
          cap_limit: "100000",
        },
      },
    }),
  );
  assert.match(output, /99,999\.999999999998/);
  assert.match(output, /0\.000000000001/);
  assert.match(output, /告警 0/);
  assert.match(
    output,
    /#10b981/,
    "no warning threshold and still below the cap",
  );
  const legacy = renderToStaticMarkup(
    createElement(BudgetPolicyUsage, { policy }),
  );
  assert.match(legacy, /100,000/);
  assert.match(legacy, /#ef4444/, "legacy amount exactly at the cap");
});
