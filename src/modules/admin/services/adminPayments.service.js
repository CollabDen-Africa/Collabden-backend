const prisma = require("../../../config/prismaClient");
const { badRequest, notFound, conflict } = require("../../../helpers/appError");
const { ADMIN_AUDIT_ACTIONS, ADMIN_AUDIT_TARGETS, logAdminAction } = require("../../../helpers/adminAudit");
const {
  PENDING_PAYOUT_STATUSES,
  STAT_DEFINITIONS,
  TRANSACTION_TYPE_MEANINGS,
  volumeByType,
  escrowTotals,
} = require("../../../helpers/paymentStats");
const { notifyUser } = require("../../../helpers/userNotify");
const walletService = require("../../payments/services/wallet.service");
const { initiateFlutterwavePayout, WITHDRAWAL_HELD_STATUS } = require("../../payments/services/payout.service");
const flutterwaveService = require("../../payments/services/flutterwave.service");
const { publishEvent } = require("../../../events/publisher");
const EVENT_TYPES = require("../../../events/eventTypes");

const dateRange = ({ dateStart, dateEnd } = {}) => {
  if (!dateStart && !dateEnd) return undefined;
  const range = {};
  if (dateStart) range.gte = new Date(dateStart);
  if (dateEnd) range.lte = new Date(dateEnd);
  return range;
};

const NOT_REVERSAL = { NOT: { reference: { endsWith: "-REVERSAL" } } };

// ─── Stats (P5) ─────────────────────────────────────────────────────────────

/**
 * GET /admin/payments/stats — every money figure the Payments pages show, in
 * one call. dateStart/dateEnd limit the transaction-based figures; escrow and
 * pending-payout figures are current balances. See STAT_DEFINITIONS.
 */
const getPaymentStats = async (filters = {}) => {
  const createdAt = dateRange(filters);
  const txWhere = { ...(createdAt ? { createdAt } : {}), ...NOT_REVERSAL };

  const [typeGroups, escrowAgg, pendingPayouts, refundClaims, flagged] = await Promise.all([
    prisma.transaction.groupBy({
      by: ["type", "status"],
      where: txWhere,
      _count: { _all: true },
      _sum: { amount: true },
    }),
    prisma.escrow.aggregate({ _sum: { fundedAmount: true, releasedAmount: true, refundedAmount: true } }),
    prisma.paymentRecord.aggregate({
      where: { type: "PAYOUT", status: { in: PENDING_PAYOUT_STATUSES } },
      _count: { _all: true },
      _sum: { amount: true },
    }),
    prisma.subscriptionIssue.count({
      where: { category: "REFUND_REQUEST", status: { in: ["OPEN", "UNDER_REVIEW"] } },
    }),
    prisma.transaction.count({ where: { flaggedAt: { not: null } } }),
  ]);

  const byType = volumeByType(typeGroups);
  const escrow = escrowTotals(escrowAgg);
  const subscriptionRevenue = byType.SUBSCRIPTION_PAYMENT.completedAmount;
  const platformFees = 0; // no fees are charged yet (P13)

  return {
    currency: "NGN",
    range: { dateStart: filters.dateStart || null, dateEnd: filters.dateEnd || null },
    totalVolume: byType.FUNDING.amount,
    completedVolume: byType.FUNDING.completedAmount,
    escrowHeld: escrow.totalHeld,
    escrowFunded: escrow.totalFunded,
    escrowReleased: escrow.totalReleased,
    escrowRefunded: escrow.totalRefunded,
    pendingWithdrawalsAmount: Number(pendingPayouts._sum.amount || 0),
    pendingWithdrawalsCount: pendingPayouts._count._all,
    refundCount: byType.ESCROW_REFUND.completedCount,
    refundAmount: byType.ESCROW_REFUND.completedAmount,
    refundClaims,
    netRevenue: subscriptionRevenue + platformFees,
    subscriptionRevenue,
    platformFees,
    manualPayoutsAmount: byType.ADMIN_CREDIT.completedAmount,
    flaggedTransactions: flagged,
    volumeByType: byType,
    definitions: STAT_DEFINITIONS,
  };
};

const getTransactionTypes = () =>
  Object.entries(TRANSACTION_TYPE_MEANINGS).map(([type, meaning]) => ({ type, meaning }));

// ─── Manual payout (P1) ─────────────────────────────────────────────────────

const DUPLICATE_WINDOW_MS = 2 * 60 * 1000;

/**
 * Credit a user's wallet (no bank transfer — the user withdraws as usual).
 * Body: { userId | email, amount (NGN), reason, idempotencyKey? }.
 * The same idempotencyKey never pays twice; without one, an identical payout
 * (same admin, user and amount) within two minutes is refused as a duplicate.
 */
const processManualPayout = async (adminId, { userId, email, amount, reason, idempotencyKey }, ctx = {}) => {
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) throw badRequest("amount must be a positive number", "INVALID_AMOUNT");
  if (Math.round(value * 100) !== value * 100) throw badRequest("amount can have at most 2 decimal places", "INVALID_AMOUNT");
  if (!reason || !String(reason).trim()) throw badRequest("reason is required", "REASON_REQUIRED");
  if (!userId && !email) throw badRequest("userId or email is required", "USER_REQUIRED");

  const user = await prisma.userProfile.findFirst({
    where: userId ? { id: userId } : { email: { equals: String(email).trim(), mode: "insensitive" } },
    select: { id: true, email: true, displayName: true, accountStatus: true },
  });
  if (!user) throw notFound("User not found", "USER_NOT_FOUND");
  if (["DELETED", "BANNED"].includes(user.accountStatus)) {
    throw conflict(`Cannot pay a ${user.accountStatus.toLowerCase()} account`, "ACCOUNT_NOT_PAYABLE");
  }

  const reference = idempotencyKey
    ? `ADMIN-CREDIT-${String(idempotencyKey).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64)}`
    : flutterwaveService.generateTxRef("ADMIN-CREDIT");

  const existing = await prisma.transaction.findUnique({ where: { reference } });
  if (existing) {
    if (existing.userId !== user.id || Number(existing.amount) !== value) {
      throw conflict("This idempotency key was already used for a different payout", "IDEMPOTENCY_KEY_REUSED");
    }
    return { transaction: existing, user, duplicate: true };
  }

  if (!idempotencyKey) {
    const recent = await prisma.transaction.findFirst({
      where: {
        userId: user.id,
        type: "ADMIN_CREDIT",
        amount: value,
        createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
        metadata: { path: ["adminId"], equals: adminId },
      },
    });
    if (recent) {
      throw conflict("An identical payout was just made. Send an idempotencyKey to make it again on purpose.", "DUPLICATE_PAYOUT");
    }
  }

  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
      const { transaction, wallet } = await walletService.creditWalletTx(tx, {
        userId: user.id,
        amount: value,
        type: "ADMIN_CREDIT",
        reference,
        description: `Manual payout by CollabDen: ${String(reason).trim()}`,
        metadata: { adminId, reason: String(reason).trim(), idempotencyKey: idempotencyKey || null },
      });
      await logAdminAction(
        {
          adminId,
          action: ADMIN_AUDIT_ACTIONS.MANUAL_PAYOUT,
          targetUserId: user.id,
          targetType: ADMIN_AUDIT_TARGETS.TRANSACTION,
          targetId: transaction.id,
          reason: String(reason).trim(),
          details: { amount: value, currency: "NGN", reference, method: "WALLET_CREDIT", newBalance: Number(wallet.balance) },
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        },
        tx
      );
      return { transaction, wallet };
    });
  } catch (err) {
    if (err?.code === "P2002") {
      throw conflict("This payout was already processed", "DUPLICATE_PAYOUT");
    }
    throw err;
  }

  await notifyUser({
    userId: user.id,
    title: "Your wallet has been credited",
    message: `CollabDen credited ₦${value.toLocaleString()} to your wallet. Reason: ${String(reason).trim()}`,
    type: "WALLET_CREDITED_BY_ADMIN",
    link: "/wallet",
    email: true,
  });

  return { transaction: result.transaction, user, newBalance: Number(result.wallet.balance), duplicate: false };
};

// ─── Withdrawal approval (P2) ───────────────────────────────────────────────

const loadHeldWithdrawal = async (id) => {
  const record = await prisma.paymentRecord.findFirst({ where: { id, type: "PAYOUT" } });
  if (!record) throw notFound("Withdrawal request not found", "WITHDRAWAL_NOT_FOUND");
  if (record.status !== WITHDRAWAL_HELD_STATUS) {
    throw conflict(
      `Only withdrawals awaiting approval can be reviewed; this one is ${record.status}`,
      "WITHDRAWAL_NOT_PENDING_APPROVAL"
    );
  }
  return record;
};

/** Claim a held withdrawal for review; fails if another admin got there first. */
const claimWithdrawal = async (id, adminId, decision, reason, nextStatus) => {
  const { count } = await prisma.paymentRecord.updateMany({
    where: { id, status: WITHDRAWAL_HELD_STATUS },
    data: { status: nextStatus, reviewedByAdminId: adminId, reviewedAt: new Date(), reviewDecision: decision, reviewReason: reason || null },
  });
  if (count !== 1) throw conflict("This withdrawal was already reviewed", "WITHDRAWAL_ALREADY_REVIEWED");
};

const findWithdrawalTransaction = (record) =>
  prisma.transaction.findFirst({ where: { reference: record.txRef, type: "WITHDRAWAL" } });

/**
 * Approve a held withdrawal: the payout is sent to Flutterwave. If Flutterwave
 * refuses it, the funds go back to the user's wallet and the record is FAILED.
 */
const approveWithdrawal = async (adminId, id, { reason } = {}, ctx = {}) => {
  const record = await loadHeldWithdrawal(id);
  const bankAccountId = record.flutterwaveData?.bankAccountId;
  const bankAccount = bankAccountId ? await prisma.bankAccount.findUnique({ where: { id: bankAccountId } }) : null;
  if (!bankAccount || bankAccount.isDeleted) {
    throw conflict("The withdrawal's bank account no longer exists; decline it instead", "BANK_ACCOUNT_MISSING");
  }

  await claimWithdrawal(id, adminId, "APPROVED", reason, "PENDING");
  const transaction = await findWithdrawalTransaction(record);

  await logAdminAction({
    adminId,
    action: ADMIN_AUDIT_ACTIONS.WITHDRAWAL_APPROVED,
    targetUserId: record.userId,
    targetType: ADMIN_AUDIT_TARGETS.WITHDRAWAL,
    targetId: record.id,
    reason: reason || null,
    details: { amount: Number(record.amount), reference: record.txRef },
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });

  try {
    await initiateFlutterwavePayout({
      userId: record.userId,
      amount: Number(record.amount),
      reference: record.txRef,
      transactionId: transaction?.id,
      bankAccount,
    });
  } catch (error) {
    await notifyUser({
      userId: record.userId,
      title: "Withdrawal could not be sent",
      message: `Your approved withdrawal of ₦${Number(record.amount).toLocaleString()} could not be sent to your bank. The funds are back in your wallet.`,
      type: "WITHDRAWAL_DECLINED",
      link: "/wallet",
      email: true,
    });
    throw conflict("Flutterwave refused the payout; the funds were returned to the user's wallet", "PAYOUT_FAILED");
  }

  await publishEvent(EVENT_TYPES.WITHDRAWAL_INITIATED, {
    userId: record.userId,
    amount: Number(record.amount),
    bankName: bankAccount.bankName,
    accountNumber: bankAccount.accountNumber,
    reference: record.txRef,
  }).catch((e) => console.error("WITHDRAWAL_INITIATED publish failed:", e.message));

  await notifyUser({
    userId: record.userId,
    title: "Withdrawal approved",
    message: `Your withdrawal of ₦${Number(record.amount).toLocaleString()} was approved and is on its way to your bank.`,
    type: "WITHDRAWAL_APPROVED",
    link: "/wallet",
  });

  return prisma.paymentRecord.findUnique({ where: { id } });
};

/** Decline a held withdrawal: the funds go back to the user's wallet. */
const declineWithdrawal = async (adminId, id, { reason } = {}, ctx = {}) => {
  if (!reason || !String(reason).trim()) throw badRequest("A reason is required to decline a withdrawal", "REASON_REQUIRED");
  const record = await loadHeldWithdrawal(id);

  await claimWithdrawal(id, adminId, "DECLINED", String(reason).trim(), "DECLINED");
  const transaction = await findWithdrawalTransaction(record);

  await walletService.creditWallet(
    record.userId,
    Number(record.amount),
    "WITHDRAWAL",
    `${record.txRef}-REVERSAL`,
    "Withdrawal declined by CollabDen — funds returned",
    { originalReference: record.txRef, declinedByAdminId: adminId, reason: String(reason).trim() }
  );
  if (transaction) {
    await prisma.transaction.update({ where: { id: transaction.id }, data: { status: "REVERSED" } });
  }

  await logAdminAction({
    adminId,
    action: ADMIN_AUDIT_ACTIONS.WITHDRAWAL_DECLINED,
    targetUserId: record.userId,
    targetType: ADMIN_AUDIT_TARGETS.WITHDRAWAL,
    targetId: record.id,
    reason: String(reason).trim(),
    details: { amount: Number(record.amount), reference: record.txRef },
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });

  await notifyUser({
    userId: record.userId,
    title: "Withdrawal declined",
    message: `Your withdrawal of ₦${Number(record.amount).toLocaleString()} was declined and the funds are back in your wallet. Reason: ${String(reason).trim()}`,
    type: "WITHDRAWAL_DECLINED",
    link: "/wallet",
    email: true,
  });

  return prisma.paymentRecord.findUnique({ where: { id } });
};

// ─── Flag (P3) ──────────────────────────────────────────────────────────────

/** Flag a transaction for review. Flagging never moves money. */
const flagTransaction = async (adminId, id, { reason } = {}, ctx = {}) => {
  if (!reason || !String(reason).trim()) throw badRequest("A reason is required to flag a transaction", "REASON_REQUIRED");
  const transaction = await prisma.transaction.findUnique({ where: { id } });
  if (!transaction) throw notFound("Transaction not found", "TRANSACTION_NOT_FOUND");
  if (transaction.flaggedAt) throw conflict("The transaction is already flagged", "ALREADY_FLAGGED");

  return prisma.$transaction(async (tx) => {
    const updated = await tx.transaction.update({
      where: { id },
      data: { flaggedAt: new Date(), flaggedReason: String(reason).trim(), flaggedByAdminId: adminId },
    });
    await logAdminAction(
      {
        adminId,
        action: ADMIN_AUDIT_ACTIONS.TRANSACTION_FLAGGED,
        targetUserId: transaction.userId,
        targetType: ADMIN_AUDIT_TARGETS.TRANSACTION,
        targetId: id,
        reason: String(reason).trim(),
        details: { reference: transaction.reference, amount: Number(transaction.amount), type: transaction.type },
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
      },
      tx
    );
    return updated;
  });
};

const unflagTransaction = async (adminId, id, { reason } = {}, ctx = {}) => {
  const transaction = await prisma.transaction.findUnique({ where: { id } });
  if (!transaction) throw notFound("Transaction not found", "TRANSACTION_NOT_FOUND");
  if (!transaction.flaggedAt) throw conflict("The transaction is not flagged", "NOT_FLAGGED");

  return prisma.$transaction(async (tx) => {
    const updated = await tx.transaction.update({
      where: { id },
      data: { flaggedAt: null, flaggedReason: null, flaggedByAdminId: null },
    });
    await logAdminAction(
      {
        adminId,
        action: ADMIN_AUDIT_ACTIONS.TRANSACTION_UNFLAGGED,
        targetUserId: transaction.userId,
        targetType: ADMIN_AUDIT_TARGETS.TRANSACTION,
        targetId: id,
        reason: reason ? String(reason).trim() : null,
        details: { reference: transaction.reference, previousReason: transaction.flaggedReason },
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
      },
      tx
    );
    return updated;
  });
};

module.exports = {
  getPaymentStats,
  getTransactionTypes,
  processManualPayout,
  approveWithdrawal,
  declineWithdrawal,
  flagTransaction,
  unflagTransaction,
};
