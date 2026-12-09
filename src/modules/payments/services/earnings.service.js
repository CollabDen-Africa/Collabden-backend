const prisma = require("../../../config/prismaClient");
const {
  REVERSAL_SUFFIX,
  buildMonthWindow,
  buildEarningsSeries,
  sumUnreleasedAllocations,
} = require("../../../helpers/walletReports");

// Escrows whose money is held and not yet fully paid out.
const HELD_ESCROW_STATUSES = ["FUNDED", "LOCKED"];

const sumAmount = async (where) => {
  const { _sum } = await prisma.transaction.aggregate({ where, _sum: { amount: true } });
  return Number(_sum.amount || 0);
};

/**
 * Earnings overview for the payments dashboard: all-time totals and a monthly
 * series for the chart.
 *
 * - earned: escrow payments received (COMPLETED ESCROW_CREDIT). Wallet top-ups
 *   (FUNDING) are the user's own money, so they aren't earnings.
 * - withdrawn: completed payouts. Refunds of failed payouts are excluded.
 * - pendingWithdrawals: payouts still being processed.
 * - inEscrow: what the user is still owed on funded escrows.
 */
const getEarningsOverview = async (userId, months, now = new Date()) => {
  const { start, buckets } = buildMonthWindow(months, now);
  const notReversal = { NOT: { reference: { endsWith: REVERSAL_SUFFIX } } };

  const [earned, withdrawn, pendingWithdrawals, allocations, rows, wallet] = await Promise.all([
    sumAmount({ userId, type: "ESCROW_CREDIT", status: "COMPLETED" }),
    sumAmount({ userId, type: "WITHDRAWAL", status: "COMPLETED", ...notReversal }),
    sumAmount({ userId, type: "WITHDRAWAL", status: "PENDING", ...notReversal }),
    prisma.escrowAllocation.findMany({
      where: { userId, escrow: { status: { in: HELD_ESCROW_STATUSES } } },
      select: { totalAmount: true, releasedAmount: true },
    }),
    prisma.transaction.findMany({
      where: {
        userId,
        status: "COMPLETED",
        type: { in: ["ESCROW_CREDIT", "WITHDRAWAL"] },
        createdAt: { gte: start },
      },
      select: { type: true, amount: true, reference: true, createdAt: true },
    }),
    prisma.wallet.findUnique({ where: { userId }, select: { currency: true } }),
  ]);

  const series = buildEarningsSeries(rows, buckets);
  const periodEarned = series.reduce((sum, m) => sum + Math.round(m.earned * 100), 0) / 100;

  return {
    currency: wallet?.currency || "NGN",
    months,
    totals: {
      earned,
      withdrawn,
      pendingWithdrawals,
      inEscrow: sumUnreleasedAllocations(allocations),
    },
    periodEarned,
    series,
  };
};

module.exports = {
  getEarningsOverview,
};
