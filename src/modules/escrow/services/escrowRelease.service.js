const prisma = require("../../../config/prismaClient");
const { publishEvent } = require("../../../events/publisher");
const EVENT_TYPES = require("../../../events/eventTypes");
const flutterwaveService = require("../../payments/services/flutterwave.service");
const { creditWalletTx } = require("../../payments/services/wallet.service");

/**
 * Throw when any recipient has not completed identity verification.
 * Payment release is the point of no return — a user whose KYC lapses or who
 * slipped past earlier gates must not receive funds that can then be withdrawn.
 */
const assertRecipientsVerified = async (recipientIds, client = prisma) => {
  const recipientProfiles = await client.userProfile.findMany({
    where: { id: { in: recipientIds } },
    select: { id: true, identityVerified: true, displayName: true, legalName: true, email: true },
  });
  const unverifiedRecipients = recipientProfiles.filter((p) => !p.identityVerified);
  if (unverifiedRecipients.length > 0 || recipientProfiles.length !== recipientIds.length) {
    const names = unverifiedRecipients
      .map((p) => p.displayName || p.legalName || p.email || p.id)
      .join(", ");
    const error = new Error(
      `Cannot release payment: the following recipient(s) have not completed identity verification — ${names || "unknown user"}.`
    );
    error.status = 409;
    error.code = "RECIPIENT_NOT_VERIFIED";
    error.unverifiedRecipientIds = unverifiedRecipients.map((p) => p.id);
    throw error;
  }
};

/**
 * Credit every collaborator on a milestone with `amountPerCollaborator`
 * inside an existing transaction, and update their allocation and payment
 * reference. Does not change the milestone or escrow totals; the caller does.
 * Returns the list of payments.
 */
const creditMilestoneCollaboratorsTx = async (
  tx,
  milestone,
  { amountPerCollaborator, projectName, projectId, isAutoReleased = false, disputeId = null }
) => {
  const payments = [];
  for (const mc of milestone.collaborators) {
    const paymentReference = flutterwaveService.generateTxRef(disputeId ? "DISPUTE-REL" : "ESCROW-REL");
    const { transaction, wallet } = await creditWalletTx(tx, {
      userId: mc.userId,
      amount: amountPerCollaborator,
      type: "ESCROW_CREDIT",
      reference: paymentReference,
      description: disputeId
        ? `Dispute decision payment for milestone "${milestone.title}" — ${projectName}`
        : `Escrow payment for milestone "${milestone.title}" — ${projectName}`,
      metadata: {
        escrowId: milestone.escrowId,
        milestoneId: milestone.id,
        projectId: projectId || milestone.escrow?.projectId || undefined,
        projectName,
        isAutoReleased,
        ...(disputeId ? { disputeId } : {}),
      },
    });

    // Claim the collaborator's payment slot. The where clause makes a second release fail.
    const claimed = await tx.milestoneCollaborator.updateMany({
      where: { id: mc.id, paymentReference: null },
      data: { paymentReference, releasedAt: new Date() },
    });
    if (claimed.count !== 1) {
      const error = new Error("This milestone has already been paid. Possible duplicate release.");
      error.status = 409;
      error.code = "ALREADY_RELEASED";
      throw error;
    }

    await tx.escrowAllocation.updateMany({
      where: { escrowId: milestone.escrowId, userId: mc.userId },
      data: { releasedAmount: { increment: amountPerCollaborator } },
    });

    payments.push({
      collaboratorId: mc.userId,
      amount: amountPerCollaborator,
      paymentReference,
      transaction,
      newBalance: wallet.balance,
    });
  }
  return payments;
};

/**
 * Mark the escrow COMPLETED once every milestone is settled (paid out or refunded).
 */
const completeEscrowIfSettled = async (escrowId, projectId) => {
  const allMilestones = await prisma.escrowMilestone.findMany({ where: { escrowId } });
  const settled = allMilestones.every((m) => ["PAYMENT_RELEASED", "REFUNDED"].includes(m.status));
  if (!settled) return false;

  await prisma.escrow.update({ where: { id: escrowId }, data: { status: "COMPLETED" } });
  await prisma.activityLog.create({
    data: {
      projectId,
      action: "ESCROW_COMPLETED",
      details: "All milestones settled. Escrow marked as completed.",
    },
  });
  return true;
};

/**
 * Release escrow payment for an approved milestone to ALL linked collaborators.
 * Each collaborator on the milestone receives the FULL milestone amount.
 * Credits each collaborator's wallet and updates escrow/allocation balances atomically.
 * Prevents duplicate releases via payment reference uniqueness on MilestoneCollaborator.
 *
 * @param {object} milestone - Full milestone object with escrow and collaborators relations
 * @param {string} projectName - The project name for descriptions
 * @param {boolean} isAutoReleased - Whether this was triggered by auto-release
 * @returns {object} { milestone, payments[], totalReleased }
 */
const releaseMilestonePayment = async (milestone, projectName, isAutoReleased = false) => {
  // Prevent duplicate releases
  if (milestone.status === "PAYMENT_RELEASED") {
    throw new Error("Payment has already been released for this milestone.");
  }

  const collaborators = milestone.collaborators || [];
  if (collaborators.length === 0) {
    throw new Error("No collaborators linked to this milestone.");
  }

  // Check for already-released collaborators (partial release protection)
  const alreadyReleased = collaborators.filter((mc) => mc.paymentReference !== null);
  if (alreadyReleased.length > 0) {
    throw new Error("Some collaborators on this milestone have already been paid. Possible duplicate release.");
  }

  await assertRecipientsVerified(collaborators.map((mc) => mc.userId));

  const amount = Number(milestone.amount);
  const totalReleaseAmount = amount * collaborators.length;

  // Verify escrow has sufficient remaining balance
  const escrow = await prisma.escrow.findUnique({ where: { id: milestone.escrowId } });
  const remainingBalance =
    Number(escrow.fundedAmount) - Number(escrow.releasedAmount) - Number(escrow.refundedAmount || 0);
  if (totalReleaseAmount > remainingBalance + 0.01) {
    throw new Error(
      `Insufficient escrow balance. Release requires ₦${totalReleaseAmount.toLocaleString()} but only ₦${remainingBalance.toLocaleString()} remains.`
    );
  }

  // Atomic transaction: credit all collaborator wallets + update balances + update milestone
  const result = await prisma.$transaction(async (tx) => {
    const payments = await creditMilestoneCollaboratorsTx(tx, milestone, {
      amountPerCollaborator: amount,
      projectName,
      projectId: milestone.escrow.projectId,
      isAutoReleased,
    });

    await tx.escrowMilestone.update({
      where: { id: milestone.id },
      data: {
        status: "PAYMENT_RELEASED",
        approvedAt: new Date(),
        isAutoReleased,
      },
    });

    // Escrow released amount grows by amount × number of collaborators
    await tx.escrow.update({
      where: { id: milestone.escrowId },
      data: {
        releasedAmount: { increment: totalReleaseAmount },
      },
    });

    return payments;
  });

  await completeEscrowIfSettled(milestone.escrowId, milestone.escrow.projectId);

  // Publish events for each collaborator
  const eventType = isAutoReleased
    ? EVENT_TYPES.ESCROW_AUTO_RELEASED
    : EVENT_TYPES.ESCROW_PAYMENT_RELEASED;

  for (const payment of result) {
    await publishEvent(eventType, {
      escrowId: milestone.escrowId,
      milestoneId: milestone.id,
      milestoneTitle: milestone.title,
      projectId: milestone.escrow.projectId,
      projectName,
      collaboratorId: payment.collaboratorId,
      amount: payment.amount,
      paymentReference: payment.paymentReference,
      isAutoReleased,
      newWalletBalance: payment.newBalance,
    });
  }

  return {
    milestone: {
      id: milestone.id,
      title: milestone.title,
      amountPerCollaborator: amount,
      totalReleased: totalReleaseAmount,
      collaboratorCount: collaborators.length,
      status: "PAYMENT_RELEASED",
      isAutoReleased,
    },
    payments: result.map((p) => ({
      collaboratorId: p.collaboratorId,
      amount: p.amount,
      paymentReference: p.paymentReference,
    })),
    totalReleased: totalReleaseAmount,
  };
};

/**
 * Get project payment history — all escrow payments for a project.
 *
 * @param {string} projectId - The project ID
 * @param {string} userId - The requesting user's ID
 * @param {number} page - Page number
 * @param {number} limit - Items per page
 * @returns {object} { payments, pagination }
 */
const getProjectPaymentHistory = async (projectId, userId, page = 1, limit = 20) => {
  // Verify project access
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: { collaborators: { where: { isActive: true } } },
  });

  if (!project || project.isDeleted) {
    throw new Error("Project not found.");
  }

  const isOwner = project.ownerId === userId;
  const isCollaborator = project.collaborators.some((c) => c.userId === userId);

  if (!isOwner && !isCollaborator) {
    throw new Error("Access denied.");
  }

  const escrow = await prisma.escrow.findUnique({
    where: { projectId },
  });

  if (!escrow) {
    return { payments: [], pagination: { page, limit, total: 0, totalPages: 0 } };
  }

  // Get all released MilestoneCollaborator records
  const skip = (page - 1) * limit;

  const [released, total] = await Promise.all([
    prisma.milestoneCollaborator.findMany({
      where: {
        milestone: { escrowId: escrow.id },
        paymentReference: { not: null },
      },
      include: {
        milestone: {
          select: { id: true, title: true, amount: true, isAutoReleased: true },
        },
        user: {
          select: { id: true, email: true, firstName: true, lastName: true, displayName: true },
        },
      },
      orderBy: { releasedAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.milestoneCollaborator.count({
      where: {
        milestone: { escrowId: escrow.id },
        paymentReference: { not: null },
      },
    }),
  ]);

  const payments = released.map((mc) => ({
    milestoneId: mc.milestone.id,
    milestoneTitle: mc.milestone.title,
    amount: mc.milestone.amount,
    collaborator: mc.user,
    paymentReference: mc.paymentReference,
    isAutoReleased: mc.milestone.isAutoReleased,
    releasedAt: mc.releasedAt,
    projectId,
    projectName: project.name,
  }));

  return {
    payments,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
};

/**
 * Get all escrow payments received by a user across all projects.
 *
 * @param {string} userId - The user's ID
 * @param {number} page - Page number
 * @param {number} limit - Items per page
 * @returns {object} { payments, pagination }
 */
const getPersonalEscrowPayments = async (userId, page = 1, limit = 20) => {
  const skip = (page - 1) * limit;

  const where = {
    userId,
    type: "ESCROW_CREDIT",
    status: "COMPLETED",
  };

  const [transactions, total] = await Promise.all([
    prisma.transaction.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.transaction.count({ where }),
  ]);

  return {
    payments: transactions,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
};

module.exports = {
  releaseMilestonePayment,
  assertRecipientsVerified,
  creditMilestoneCollaboratorsTx,
  completeEscrowIfSettled,
  getProjectPaymentHistory,
  getPersonalEscrowPayments,
};
