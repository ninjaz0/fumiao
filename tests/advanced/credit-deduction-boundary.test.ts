import assert from "node:assert/strict";
import test from "node:test";
import {
  createCreditAdjustmentSession,
  evaluateCreditAdjustment,
} from "../../apps/web/studio/settings-credits-helpers.js";

test("deductions use the exact available balance across held-credit boundaries", () => {
  const workspace = 7;
  const dialog = createCreditAdjustmentSession(workspace);

  for (const amount of [1, 2, 17, 1_000_000, 999_999_999, 1_000_000_000]) {
    const total = String(amount + 1);
    const cases = [
      {
        available: `${amount - 1}.999999999999`,
        reserved: "1.000000000001",
        projected: "-0.000000000001",
        allowed: false,
      },
      {
        available: String(amount),
        reserved: "1",
        projected: "0",
        allowed: true,
      },
      {
        available: `${amount}.000000000001`,
        reserved: "0.999999999999",
        projected: "0.000000000001",
        allowed: true,
      },
    ];

    for (const { available, reserved, projected, allowed } of cases) {
      const account = {
        available: Number(available),
        balance: Number(total),
        reserved: Number(reserved),
        exact: { available, reserved, balance: total },
      };
      const rawAmount = String(amount);
      const label = `deduct ${rawAmount} with ${available} available`;
      const preview = evaluateCreditAdjustment(rawAmount, -1, account);
      assert.equal(preview.projected, projected, label);
      assert.equal(preview.overdrawn, !allowed, label);

      const submission = dialog.prepare({
        rawAmount,
        account,
        direction: -1,
        rawNote: "Synthetic credit correction",
      });
      assert.equal(submission.ok, allowed, label);
      if (submission.ok) {
        assert.equal(submission.payload.workspace, workspace, label);
        assert.equal(submission.payload.amount, -amount, label);
      }
    }
  }
});
