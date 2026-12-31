const prisma = require("../../../config/prismaClient");
const { notFound } = require("../../../helpers/appError");
const { getFundingDeadlineInfo } = require("../../../helpers/fundingDeadline");

/**
 * Get all transactions with search, filtering, sorting, and pagination
 */
const getTransactions = async (filters = {}) => {
  const {
    page = 1,
    limit = 10,
    search,
    type,
    status,
    dateStart,
    dateEnd,
    userId,
    projectId,
    flagged,
    sortBy = "createdAt",
    sortOrder = "desc",
  } = filters;

  const skip = (page - 1) * limit;
  const where = {};

  // Search across transaction ID, reference, user name, email
  if (search) {
    where.OR = [
      { id: { contains: search, mode: "insensitive" } },
      { reference: { contains: search, mode: "insensitive" } },
      { description: { contains: search, mode: "insensitive" } },
      { user: { displayName: { contains: search, mode: "insensitive" } } },
      { user: { firstName: { contains: search, mode: "insensitive" } } },
      { user: { lastName: { contains: search, mode: "insensitive" } } },
      { user: { email: { contains: search, mode: "insensitive" } } },
      { project: { name: { contains: search, mode: "insensitive" } } },
    ];
  }

  if (projectId) where.projectId = projectId;
  if (flagged === "true" || flagged === true) where.flaggedAt = { not: null };

  // Filter by transaction type (one value or comma-separated)
  if (type && type !== "All") {
    const types = String(type).split(",").map((t) => t.trim().toUpperCase()).filter(Boolean);
    where.type = types.length > 1 ? { in: types } : types[0];
  }

  // Filter by transaction status
  if (status && status !== "All") {
    where.status = status.toUpperCase();
  }

  // Filter by user
  if (userId) {
    where.userId = userId;
  }

  // Filter by date range
  if (dateStart || dateEnd) {
    where.createdAt = {};
    if (dateStart) {
      where.createdAt.gte = new Date(dateStart);
    }
    if (dateEnd) {
      where.createdAt.lte = new Date(dateEnd);
    }
  }

  // Sorting
  const allowedSortFields = ["createdAt", "amount", "type", "status"];
  const sortField = allowedSortFields.includes(sortBy) ? sortBy : "createdAt";
  const direction = sortOrder.toLowerCase() === "asc" ? "asc" : "desc";
  const orderBy = { [sortField]: direction };

  const [
    total,
    transactions,
    statsTotal,
    statsPending,
    statsCompleted,
    statsFailed,
  ] = await Promise.all([
    prisma.transaction.count({ where }),
    prisma.transaction.findMany({
      where,
      skip: Number(skip),
      take: Number(limit),
      orderBy,
      include: {
        user: {
          select: {
            id: true,
            displayName: true,
            firstName: true,
            lastName: true,
            email: true,
            avatarUrl: true,
          },
        },
        project: { select: { id: true, name: true } },
      },
    }),
    prisma.transaction.count(),
    prisma.transaction.count({ where: { status: "PENDING" } }),
    prisma.transaction.count({ where: { status: "COMPLETED" } }),
    prisma.transaction.count({ where: { status: "FAILED" } }),
  ]);

  return {
    transactions,
    total,
    page: Number(page),
    limit: Number(limit),
    totalPages: Math.ceil(total / limit),
    stats: {
      totalTransactions: statsTotal,
      pending: statsPending,
      completed: statsCompleted,
      failed: statsFailed,
    },
  };
};

const PERSON_SELECT = {
  id: true,
  displayName: true,
  firstName: true,
  lastName: true,
  email: true,
  avatarUrl: true,
};

const personName = (user) =>
  user ? user.displayName || [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email : null;

/**
 * Get a single transaction with what it paid for: project, milestone, escrow
 * (with funding deadline state and agreement status), payee, the matching
 * PaymentRecord (exact reference match) and a list of status events.
 */
const getTransactionById = async (id) => {
  const transaction = await prisma.transaction.findUnique({
    where: { id },
    include: {
      user: { select: { ...PERSON_SELECT, tier: true, isVerified: true } },
      project: { select: { id: true, name: true, genre: true, status: true, ownerId: true } },
      milestone: { select: { id: true, title: true, amount: true, status: true, dueDate: true, approvedAt: true } },
      escrow: {
        select: {
          id: true,
          status: true,
          totalAmount: true,
          fundedAmount: true,
          releasedAmount: true,
          refundedAmount: true,
          fundingDeadline: true,
          fundingReference: true,
          projectId: true,
          agreement: { select: { id: true, title: true, status: true } },
        },
      },
    },
  });

  if (!transaction) {
    throw notFound("Transaction not found", "TRANSACTION_NOT_FOUND");
  }

  // Exact match only: a "contains" match could pick up another record.
  const baseReference = transaction.reference.replace(/-REVERSAL$/, "");
  const [paymentRecord, reversal, flaggedBy, project] = await Promise.all([
    prisma.paymentRecord.findUnique({
      where: { txRef: baseReference },
      select: {
        id: true,
        txRef: true,
        flwRef: true,
        paymentMethod: true,
        type: true,
        status: true,
        flutterwaveData: true,
        reviewDecision: true,
        reviewReason: true,
        reviewedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    transaction.type === "WITHDRAWAL" && !transaction.reference.endsWith("-REVERSAL")
      ? prisma.transaction.findUnique({ where: { reference: `${transaction.reference}-REVERSAL` } })
      : null,
    transaction.flaggedByAdminId
      ? prisma.adminUser.findUnique({ where: { id: transaction.flaggedByAdminId }, select: { id: true, email: true, role: true } })
      : null,
    // Older rows have no projectId column; fall back to the escrow's project.
    !transaction.project && transaction.escrow?.projectId
      ? prisma.project.findUnique({ where: { id: transaction.escrow.projectId }, select: { id: true, name: true, genre: true, status: true, ownerId: true } })
      : null,
  ]);

  const linkedProject = transaction.project || project;
  const disputeId = transaction.disputeId || transaction.metadata?.disputeId || null;

  // Who received the money.
  let payee;
  if (transaction.type === "ESCROW_DEBIT") {
    payee = { kind: "ESCROW", id: transaction.escrowId, name: linkedProject ? `Escrow — ${linkedProject.name}` : "Escrow" };
  } else if (transaction.type === "WITHDRAWAL") {
    payee = {
      kind: "BANK_ACCOUNT",
      id: transaction.metadata?.bankAccountId || null,
      name: transaction.metadata?.bankName || "Bank account",
    };
  } else if (transaction.type === "SUBSCRIPTION_PAYMENT") {
    payee = { kind: "PLATFORM", id: null, name: "CollabDen subscription" };
  } else {
    payee = { kind: "USER", id: transaction.userId, name: personName(transaction.user) };
  }

  // Status timeline, oldest first.
  const statusEvents = [{ status: "CREATED", at: transaction.createdAt, description: "Transaction created" }];
  if (paymentRecord?.reviewedAt) {
    statusEvents.push({
      status: paymentRecord.reviewDecision === "DECLINED" ? "DECLINED" : "APPROVED",
      at: paymentRecord.reviewedAt,
      description: `Withdrawal ${String(paymentRecord.reviewDecision || "").toLowerCase()} by an admin${paymentRecord.reviewReason ? `: ${paymentRecord.reviewReason}` : ""}`,
    });
  }
  if (paymentRecord && paymentRecord.status !== "PENDING") {
    statusEvents.push({ status: `PROVIDER_${paymentRecord.status}`, at: paymentRecord.updatedAt, description: `Payment provider status: ${paymentRecord.status}` });
  }
  if (reversal) {
    statusEvents.push({ status: "REVERSED", at: reversal.createdAt, description: "Funds returned to the wallet", reference: reversal.reference });
  }
  if (transaction.status !== "PENDING" && transaction.updatedAt > transaction.createdAt) {
    statusEvents.push({ status: transaction.status, at: transaction.updatedAt, description: `Transaction ${transaction.status.toLowerCase()}` });
  }
  if (transaction.flaggedAt) {
    statusEvents.push({ status: "FLAGGED", at: transaction.flaggedAt, description: `Flagged: ${transaction.flaggedReason}` });
  }
  statusEvents.sort((a, b) => new Date(a.at) - new Date(b.at));

  const escrow = transaction.escrow
    ? {
        ...transaction.escrow,
        heldAmount:
          Number(transaction.escrow.fundedAmount) -
          Number(transaction.escrow.releasedAmount) -
          Number(transaction.escrow.refundedAmount),
        fundingDeadlineInfo: getFundingDeadlineInfo(transaction.escrow),
      }
    : null;

  return {
    ...transaction,
    amount: Number(transaction.amount),
    currency: transaction.currency || "NGN",
    project: linkedProject ? { id: linkedProject.id, name: linkedProject.name, genre: linkedProject.genre, status: linkedProject.status } : null,
    milestone: transaction.milestone ? { ...transaction.milestone, amount: Number(transaction.milestone.amount) } : null,
    escrow,
    agreement: escrow?.agreement || null,
    agreementStatus: escrow?.agreement?.status || null,
    disputeId,
    payee,
    flag: transaction.flaggedAt
      ? { flaggedAt: transaction.flaggedAt, reason: transaction.flaggedReason, flaggedBy }
      : null,
    paymentRecord: paymentRecord || null,
    statusEvents,
  };
};

module.exports = {
  getTransactions,
  getTransactionById,
};
