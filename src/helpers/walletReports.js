/**
 * Filters and aggregation for the wallet's transaction history and earnings chart.
 * Pure (no Prisma client), so they can be unit tested.
 *
 * Dates are bucketed in Nigerian time (WAT, UTC+1). Nigeria doesn't observe
 * daylight saving, so a fixed offset is exact.
 */

const { containsInsensitive } = require("./likePattern");

const TRANSACTION_TYPES = ["FUNDING", "WITHDRAWAL", "ESCROW_CREDIT", "ESCROW_DEBIT"];
const TRANSACTION_STATUSES = ["PENDING", "COMPLETED", "FAILED", "REVERSED"];

const WAT_OFFSET_MS = 60 * 60 * 1000;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// A failed payout refunds the wallet with a COMPLETED "WITHDRAWAL" credit whose
// reference ends in -REVERSAL. It's a refund, not money withdrawn.
const REVERSAL_SUFFIX = "-REVERSAL";
const isReversalReference = (reference) => typeof reference === "string" && reference.endsWith(REVERSAL_SUFFIX);

/** Start of a WAT calendar day, as a UTC instant. Month/day may overflow (Date.UTC normalises). */
const watDayStart = (year, monthIndex, day) => new Date(Date.UTC(year, monthIndex, day) - WAT_OFFSET_MS);

/**
 * Date range for `from` / `to` query values. A bare date (YYYY-MM-DD) means that
 * whole day in WAT, so `to=2026-12-09` includes everything on the 9th.
 */
const buildDateRange = (from, to) => {
  const range = {};
  if (from) {
    const m = DATE_ONLY.exec(from);
    range.gte = m ? watDayStart(+m[1], +m[2] - 1, +m[3]) : new Date(from);
  }
  if (to) {
    const m = DATE_ONLY.exec(to);
    if (m) range.lt = watDayStart(+m[1], +m[2] - 1, +m[3] + 1);
    else range.lte = new Date(to);
  }
  return range;
};

/** A search term that reads as an amount ("5000", "₦5,000.50"), or null. */
const parseAmountQuery = (q) => {
  const cleaned = q.replace(/[₦,\s]/g, "").replace(/^NGN/i, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Number(cleaned);
};

/**
 * Prisma `where` for a user's transaction history.
 * `q` matches the description or reference (case-insensitive), or the exact amount.
 */
const buildTransactionHistoryWhere = (userId, { types, statuses, q, from, to } = {}) => {
  const where = { userId };
  if (types?.length) where.type = { in: types };
  if (statuses?.length) where.status = { in: statuses };

  if (from || to) where.createdAt = buildDateRange(from, to);

  if (q) {
    const or = [{ description: containsInsensitive(q) }, { reference: containsInsensitive(q) }];
    const amount = parseAmountQuery(q);
    if (amount !== null) or.push({ amount });
    where.OR = or;
  }

  return where;
};

/** YYYY-MM of the WAT month a date falls in. */
const watMonthKey = (date) => {
  const shifted = new Date(new Date(date).getTime() + WAT_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
};

/**
 * The last `months` WAT calendar months up to and including the current one,
 * oldest first, plus the instant the window starts.
 */
const buildMonthWindow = (months, now = new Date()) => {
  const shifted = new Date(now.getTime() + WAT_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const firstMonthIndex = shifted.getUTCMonth() - (months - 1);

  const buckets = [];
  for (let i = 0; i < months; i++) {
    const d = new Date(Date.UTC(year, firstMonthIndex + i, 1));
    const monthIndex = d.getUTCMonth();
    buckets.push({
      month: `${d.getUTCFullYear()}-${String(monthIndex + 1).padStart(2, "0")}`,
      label: MONTH_LABELS[monthIndex],
      year: d.getUTCFullYear(),
    });
  }

  return { start: watDayStart(year, firstMonthIndex, 1), buckets };
};

// Sum money in kobo so floating point never drifts.
const toKobo = (value) => Math.round(Number(value) * 100);
const fromKobo = (kobo) => kobo / 100;

/**
 * Monthly earned (escrow payments received) and withdrawn totals for the chart.
 * `rows` are COMPLETED transactions with { type, amount, reference, createdAt };
 * rows outside the window are ignored. Every month is present, zero-filled.
 */
const buildEarningsSeries = (rows, buckets) => {
  const totals = new Map(buckets.map((b) => [b.month, { earned: 0, withdrawn: 0 }]));

  for (const row of rows) {
    const bucket = totals.get(watMonthKey(row.createdAt));
    if (!bucket) continue;
    if (row.type === "ESCROW_CREDIT") bucket.earned += toKobo(row.amount);
    else if (row.type === "WITHDRAWAL" && !isReversalReference(row.reference)) bucket.withdrawn += toKobo(row.amount);
  }

  return buckets.map((b) => {
    const t = totals.get(b.month);
    return { ...b, earned: fromKobo(t.earned), withdrawn: fromKobo(t.withdrawn) };
  });
};

/** What a user is still owed across funded escrows: allocated minus released, never negative. */
const sumUnreleasedAllocations = (allocations) =>
  fromKobo(
    allocations.reduce((sum, a) => sum + Math.max(0, toKobo(a.totalAmount) - toKobo(a.releasedAmount)), 0)
  );

module.exports = {
  TRANSACTION_TYPES,
  TRANSACTION_STATUSES,
  REVERSAL_SUFFIX,
  isReversalReference,
  buildDateRange,
  parseAmountQuery,
  buildTransactionHistoryWhere,
  watMonthKey,
  buildMonthWindow,
  buildEarningsSeries,
  sumUnreleasedAllocations,
  toKobo,
  fromKobo,
};
