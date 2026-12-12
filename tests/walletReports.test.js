const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildDateRange,
  parseAmountQuery,
  buildTransactionHistoryWhere,
  watMonthKey,
  buildMonthWindow,
  buildEarningsSeries,
  sumUnreleasedAllocations,
  isReversalReference,
} = require("../src/helpers/walletReports");
const { transactionHistoryQuerySchema, earningsQuerySchema } = require("../src/schemas/payment.schema");

test("bare dates cover the whole WAT day; to is inclusive", () => {
  const range = buildDateRange("2026-12-01", "2026-12-09");
  assert.equal(range.gte.toISOString(), "2026-11-30T23:00:00.000Z");
  assert.equal(range.lt.toISOString(), "2026-12-09T23:00:00.000Z");
});

test("date-times are used as given", () => {
  const range = buildDateRange("2026-12-01T10:00:00Z", "2026-12-02T10:00:00Z");
  assert.equal(range.gte.toISOString(), "2026-12-01T10:00:00.000Z");
  assert.equal(range.lte.toISOString(), "2026-12-02T10:00:00.000Z");
});

test("amount search terms", () => {
  assert.equal(parseAmountQuery("5000"), 5000);
  assert.equal(parseAmountQuery("₦5,000.50"), 5000.5);
  assert.equal(parseAmountQuery("NGN 1,200"), 1200);
  assert.equal(parseAmountQuery("withdrawal"), null);
  assert.equal(parseAmountQuery("12abc"), null);
});

test("history where: user scope, filters, escaped search", () => {
  assert.deepEqual(buildTransactionHistoryWhere("u1"), { userId: "u1" });

  const where = buildTransactionHistoryWhere("u1", {
    types: ["WITHDRAWAL"],
    statuses: ["COMPLETED", "PENDING"],
    q: "50%_off",
  });
  assert.equal(where.userId, "u1");
  assert.deepEqual(where.type, { in: ["WITHDRAWAL"] });
  assert.deepEqual(where.status, { in: ["COMPLETED", "PENDING"] });
  assert.deepEqual(where.OR, [
    { description: { contains: "50\\%\\_off", mode: "insensitive" } },
    { reference: { contains: "50\\%\\_off", mode: "insensitive" } },
  ]);

  const byAmount = buildTransactionHistoryWhere("u1", { q: "2,500" });
  assert.deepEqual(byAmount.OR[2], { amount: 2500 });
});

test("months are bucketed in WAT", () => {
  // 23:30 UTC on Nov 30 is 00:30 on Dec 1 in Lagos.
  assert.equal(watMonthKey(new Date("2026-11-30T23:30:00Z")), "2026-12");
  assert.equal(watMonthKey(new Date("2026-11-30T22:59:59Z")), "2026-11");
});

test("month window spans years and starts at WAT midnight", () => {
  const { start, buckets } = buildMonthWindow(3, new Date("2027-01-15T12:00:00Z"));
  assert.deepEqual(
    buckets.map((b) => `${b.label} ${b.year} ${b.month}`),
    ["Nov 2026 2026-11", "Dec 2026 2026-12", "Jan 2027 2027-01"]
  );
  assert.equal(start.toISOString(), "2026-10-31T23:00:00.000Z");
});

test("earnings series: escrow credits earn, top-ups and refunds don't count", () => {
  const { buckets } = buildMonthWindow(2, new Date("2026-12-09T12:00:00Z"));
  const series = buildEarningsSeries(
    [
      { type: "ESCROW_CREDIT", amount: "1000.10", reference: "a", createdAt: new Date("2026-11-05T10:00:00Z") },
      { type: "ESCROW_CREDIT", amount: "0.20", reference: "b", createdAt: new Date("2026-11-30T23:30:00Z") }, // Dec in WAT
      { type: "WITHDRAWAL", amount: "500", reference: "PAYOUT-1", createdAt: new Date("2026-12-02T10:00:00Z") },
      { type: "WITHDRAWAL", amount: "500", reference: "PAYOUT-1-REVERSAL", createdAt: new Date("2026-12-02T11:00:00Z") },
      { type: "FUNDING", amount: "9999", reference: "c", createdAt: new Date("2026-12-03T10:00:00Z") },
      { type: "ESCROW_CREDIT", amount: "777", reference: "d", createdAt: new Date("2026-09-01T10:00:00Z") }, // outside
    ],
    buckets
  );
  assert.deepEqual(series, [
    { month: "2026-11", label: "Nov", year: 2026, earned: 1000.1, withdrawn: 0 },
    { month: "2026-12", label: "Dec", year: 2026, earned: 0.2, withdrawn: 500 },
  ]);
});

test("reversal references and unreleased escrow", () => {
  assert.equal(isReversalReference("PAYOUT-1-REVERSAL"), true);
  assert.equal(isReversalReference("PAYOUT-1"), false);
  assert.equal(
    sumUnreleasedAllocations([
      { totalAmount: "1000.10", releasedAmount: "500.05" },
      { totalAmount: "200", releasedAmount: "250" }, // over-released never goes negative
    ]),
    500.05
  );
});

test("query schemas", () => {
  const ok = transactionHistoryQuerySchema.safeParse({ type: "withdrawal,escrow_credit", status: "completed", limit: "50" });
  assert.equal(ok.success, true);
  assert.deepEqual(ok.data.type, ["WITHDRAWAL", "ESCROW_CREDIT"]);
  assert.deepEqual(ok.data.status, ["COMPLETED"]);
  assert.equal(ok.data.limit, 50);

  assert.deepEqual(transactionHistoryQuerySchema.safeParse({ type: "subscription_payment" }).data.type, ["SUBSCRIPTION_PAYMENT"]);
  assert.equal(transactionHistoryQuerySchema.safeParse({ type: "GIFT" }).success, false);
  assert.equal(transactionHistoryQuerySchema.safeParse({ limit: "101" }).success, false);
  assert.equal(transactionHistoryQuerySchema.safeParse({ from: "2026-12-02", to: "2026-12-01" }).success, false);
  assert.equal(transactionHistoryQuerySchema.safeParse({ from: "2026-12-01T12:00:00Z", to: "2026-12-01" }).success, true);

  assert.equal(earningsQuerySchema.safeParse({}).data.months, 6);
  assert.equal(earningsQuerySchema.safeParse({ months: "0" }).success, false);
  assert.equal(earningsQuerySchema.safeParse({ months: "1.5" }).success, false);
});
