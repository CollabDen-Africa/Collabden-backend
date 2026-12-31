/**
 * What each transaction type means, and how the admin money figures are
 * defined. Pure, so the definitions can be tested and shown to the frontend.
 *
 * All amounts are NGN (the only currency; every Transaction has currency "NGN").
 */

const TRANSACTION_TYPE_MEANINGS = {
  FUNDING: "A user topped up their wallet from a card or bank (money entering the platform).",
  WITHDRAWAL: "A user withdrew from their wallet to a bank account (money leaving the platform). A failed payout is returned with a second WITHDRAWAL row whose reference ends in -REVERSAL.",
  ESCROW_DEBIT: "The payer (project owner) funded a project escrow from their wallet. Metadata and columns: escrowId, projectId.",
  ESCROW_CREDIT: "Escrow paid a collaborator for a milestone (normal release, auto-release or dispute decision). Columns: escrowId, milestoneId, projectId, disputeId (decisions only).",
  ESCROW_REFUND: "Escrow money returned to the payer's wallet by a dispute decision. Columns: escrowId, milestoneId, projectId, disputeId.",
  SUBSCRIPTION_PAYMENT: "A subscription charge taken from the user's wallet (platform revenue).",
  ADMIN_CREDIT: "Manual payout: an admin credited a user's wallet (POST /admin/payments/manual-payout).",
};

/** Withdrawal (PaymentRecord type PAYOUT) statuses that count as "pending payouts". */
const PENDING_PAYOUT_STATUSES = ["PENDING_APPROVAL", "PENDING", "PROCESSING"];

const STAT_DEFINITIONS = {
  totalVolume: "Sum of FUNDING transactions (any status) in the range: money users tried to pay in.",
  completedVolume: "Sum of COMPLETED FUNDING transactions in the range: money that actually entered the platform.",
  escrowHeld: "Across all escrows: fundedAmount - releasedAmount - refundedAmount (read from Escrow, not estimated from transactions).",
  escrowFunded: "Sum of Escrow.fundedAmount.",
  escrowReleased: "Sum of Escrow.releasedAmount.",
  escrowRefunded: "Sum of Escrow.refundedAmount.",
  netRevenue: "COMPLETED SUBSCRIPTION_PAYMENT in the range, plus platform fees (none are charged yet).",
  pendingPayouts: "Withdrawals (PaymentRecord type PAYOUT, the source of truth for withdrawals) with status PENDING_APPROVAL, PENDING or PROCESSING: count and amount.",
  refundCount: "COMPLETED ESCROW_REFUND transactions in the range.",
  refundClaims: "Open subscription refund requests (SubscriptionIssue category REFUND_REQUEST, status OPEN or UNDER_REVIEW).",
};

/** Whether a WITHDRAWAL row is the reversal of a failed payout, not a withdrawal. */
const isReversal = (tx) => typeof tx?.reference === "string" && tx.reference.endsWith("-REVERSAL");

/**
 * Turn transaction groupBy rows ({ type, status, _sum.amount, _count._all })
 * into per-type volumes: { [type]: { count, amount, completedCount, completedAmount } }.
 */
const volumeByType = (groups) => {
  const out = {};
  for (const type of Object.keys(TRANSACTION_TYPE_MEANINGS)) {
    out[type] = { count: 0, amount: 0, completedCount: 0, completedAmount: 0 };
  }
  for (const g of groups || []) {
    const row = out[g.type] || (out[g.type] = { count: 0, amount: 0, completedCount: 0, completedAmount: 0 });
    const amount = Number(g._sum?.amount || 0);
    const count = Number(g._count?._all || 0);
    row.count += count;
    row.amount += amount;
    if (g.status === "COMPLETED") {
      row.completedCount += count;
      row.completedAmount += amount;
    }
  }
  return out;
};

/** escrowHeld and its parts from an Escrow aggregate (_sum of funded/released/refunded). */
const escrowTotals = (agg) => {
  const funded = Number(agg?._sum?.fundedAmount || 0);
  const released = Number(agg?._sum?.releasedAmount || 0);
  const refunded = Number(agg?._sum?.refundedAmount || 0);
  return { totalFunded: funded, totalReleased: released, totalRefunded: refunded, totalHeld: funded - released - refunded };
};

module.exports = {
  TRANSACTION_TYPE_MEANINGS,
  PENDING_PAYOUT_STATUSES,
  STAT_DEFINITIONS,
  isReversal,
  volumeByType,
  escrowTotals,
};
