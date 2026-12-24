const test = require("node:test");
const assert = require("node:assert/strict");
const {
  TRANSACTION_TYPE_MEANINGS,
  STAT_DEFINITIONS,
  isReversal,
  volumeByType,
  escrowTotals,
} = require("../src/helpers/paymentStats");

test("every transaction type has a meaning, including the new ones", () => {
  for (const type of ["FUNDING", "WITHDRAWAL", "ESCROW_DEBIT", "ESCROW_CREDIT", "ESCROW_REFUND", "SUBSCRIPTION_PAYMENT", "ADMIN_CREDIT"]) {
    assert.ok(TRANSACTION_TYPE_MEANINGS[type], type);
  }
  assert.ok(STAT_DEFINITIONS.escrowHeld && STAT_DEFINITIONS.netRevenue);
});

test("reversal rows are recognised by reference suffix", () => {
  assert.equal(isReversal({ reference: "WD-123-REVERSAL" }), true);
  assert.equal(isReversal({ reference: "WD-123" }), false);
  assert.equal(isReversal({}), false);
});

test("volumeByType sums counts and completed amounts per type", () => {
  const out = volumeByType([
    { type: "FUNDING", status: "COMPLETED", _count: { _all: 2 }, _sum: { amount: "1500.50" } },
    { type: "FUNDING", status: "FAILED", _count: { _all: 1 }, _sum: { amount: 200 } },
    { type: "ESCROW_REFUND", status: "COMPLETED", _count: { _all: 1 }, _sum: { amount: 300 } },
  ]);
  assert.deepEqual(out.FUNDING, { count: 3, amount: 1700.5, completedCount: 2, completedAmount: 1500.5 });
  assert.deepEqual(out.ESCROW_REFUND, { count: 1, amount: 300, completedCount: 1, completedAmount: 300 });
  assert.deepEqual(out.ADMIN_CREDIT, { count: 0, amount: 0, completedCount: 0, completedAmount: 0 });
});

test("escrowTotals subtracts released and refunded from funded", () => {
  assert.deepEqual(escrowTotals({ _sum: { fundedAmount: 1000, releasedAmount: 400, refundedAmount: 100 } }), {
    totalFunded: 1000,
    totalReleased: 400,
    totalRefunded: 100,
    totalHeld: 500,
  });
  assert.equal(escrowTotals(null).totalHeld, 0);
});
