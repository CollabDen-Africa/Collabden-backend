const prisma = require("../../../config/prismaClient");
const { notFound } = require("../../../helpers/appError");

/**
 * Retrieve withdrawal requests and processing status
 */
const getWithdrawals = async (filters = {}) => {
  const {
    page = 1,
    limit = 10,
    search,
    status,
    dateStart,
    dateEnd,
    sortBy = "createdAt",
    sortOrder = "desc",
  } = filters;

  const skip = (page - 1) * limit;

  // Withdrawals are tracked as PaymentRecord with type = "PAYOUT" or Transaction with type = "WITHDRAWAL"
  const where = {
    type: "PAYOUT",
  };

  if (search) {
    where.OR = [
      { id: { contains: search, mode: "insensitive" } },
      { txRef: { contains: search, mode: "insensitive" } },
      { flwRef: { contains: search, mode: "insensitive" } },
      { user: { displayName: { contains: search, mode: "insensitive" } } },
      { user: { email: { contains: search, mode: "insensitive" } } },
    ];
  }

  if (status && status !== "All") {
    where.status = status.toUpperCase();
  }

  if (dateStart || dateEnd) {
    where.createdAt = {};
    if (dateStart) {
      where.createdAt.gte = new Date(dateStart);
    }
    if (dateEnd) {
      where.createdAt.lte = new Date(dateEnd);
    }
  }

  const allowedSortFields = ["createdAt", "amount", "status"];
  const sortField = allowedSortFields.includes(sortBy) ? sortBy : "createdAt";
  const direction = sortOrder.toLowerCase() === "asc" ? "asc" : "desc";
  const orderBy = { [sortField]: direction };

  const [total, withdrawals, statusGroups] = await Promise.all([
    prisma.paymentRecord.count({ where }),
    prisma.paymentRecord.findMany({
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
            bankAccounts: {
              where: { isDeleted: false },
              select: {
                bankCode: true,
                bankName: true,
                accountNumber: true,
                accountName: true,
              },
            },
          },
        },
      },
    }),
    prisma.paymentRecord.groupBy({
      by: ["status"],
      where: { type: "PAYOUT" },
      _count: { _all: true },
      _sum: { amount: true },
    }),
  ]);

  // PaymentRecord (type PAYOUT) is the source of truth for withdrawals: it
  // carries the provider status. The WITHDRAWAL Transaction is the wallet ledger entry.
  const byStatus = Object.fromEntries(
    statusGroups.map((g) => [g.status, { count: g._count._all, amount: Number(g._sum.amount || 0) }])
  );
  const pick = (status) => byStatus[status] || { count: 0, amount: 0 };
  const pendingStatuses = ["PENDING_APPROVAL", "PENDING", "PROCESSING"];

  return {
    withdrawals: withdrawals.map((w) => ({ ...w, needsApproval: w.status === "PENDING_APPROVAL" })),
    total,
    page: Number(page),
    limit: Number(limit),
    totalPages: Math.ceil(total / limit),
    stats: {
      totalWithdrawals: statusGroups.reduce((sum, g) => sum + g._count._all, 0),
      totalAmount: statusGroups.reduce((sum, g) => sum + Number(g._sum.amount || 0), 0),
      pendingApproval: pick("PENDING_APPROVAL").count,
      pendingApprovalAmount: pick("PENDING_APPROVAL").amount,
      pending: pick("PENDING").count,
      processing: pick("PROCESSING").count,
      completed: pick("COMPLETED").count,
      completedAmount: pick("COMPLETED").amount,
      failed: pick("FAILED").count,
      declined: pick("DECLINED").count,
      pendingCount: pendingStatuses.reduce((sum, st) => sum + pick(st).count, 0),
      pendingAmount: pendingStatuses.reduce((sum, st) => sum + pick(st).amount, 0),
      currency: "NGN",
    },
  };
};

/**
 * Retrieve single withdrawal request detail
 */
const getWithdrawalById = async (id) => {
  const withdrawal = await prisma.paymentRecord.findFirst({
    where: {
      id,
      type: "PAYOUT",
    },
    include: {
      user: {
        select: {
          id: true,
          displayName: true,
          firstName: true,
          lastName: true,
          email: true,
          avatarUrl: true,
          bankAccounts: {
            where: { isDeleted: false },
          },
        },
      },
    },
  });

  if (!withdrawal) {
    throw notFound("Withdrawal request not found", "WITHDRAWAL_NOT_FOUND");
  }

  const reviewedBy = withdrawal.reviewedByAdminId
    ? await prisma.adminUser.findUnique({ where: { id: withdrawal.reviewedByAdminId }, select: { id: true, email: true, role: true } })
    : null;

  return { ...withdrawal, needsApproval: withdrawal.status === "PENDING_APPROVAL", reviewedBy };
};

/**
 * Retrieve subscription payment records (invoices, upgrades, renewals, cancellations)
 */
const getSubscriptionPayments = async (filters = {}) => {
  const {
    page = 1,
    limit = 10,
    search,
    status,
    tier,
    billingCycle,
    dateStart,
    dateEnd,
    sortBy = "createdAt",
    sortOrder = "desc",
  } = filters;

  const skip = (page - 1) * limit;
  const where = {};

  if (search) {
    where.OR = [
      { id: { contains: search, mode: "insensitive" } },
      { invoiceNumber: { contains: search, mode: "insensitive" } },
      { user: { displayName: { contains: search, mode: "insensitive" } } },
      { user: { email: { contains: search, mode: "insensitive" } } },
    ];
  }

  if (status && status !== "All") {
    where.status = status.toUpperCase();
  }

  if (tier && tier !== "All") {
    where.tier = tier.toUpperCase();
  }

  if (billingCycle && billingCycle !== "All") {
    where.billingCycle = billingCycle.toUpperCase();
  }

  if (dateStart || dateEnd) {
    where.createdAt = {};
    if (dateStart) {
      where.createdAt.gte = new Date(dateStart);
    }
    if (dateEnd) {
      where.createdAt.lte = new Date(dateEnd);
    }
  }

  const allowedSortFields = ["createdAt", "amount", "status", "periodStart", "paidAt"];
  const sortField = allowedSortFields.includes(sortBy) ? sortBy : "createdAt";
  const direction = sortOrder.toLowerCase() === "asc" ? "asc" : "desc";
  const orderBy = { [sortField]: direction };

  const [total, invoices, invoiceGroups, activeSubscriptions, plans] = await Promise.all([
    prisma.invoice.count({ where }),
    prisma.invoice.findMany({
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
            tier: true,
            subscription: {
              select: {
                status: true,
                billingCycle: true,
                canceledAt: true,
                cancelAtPeriodEnd: true,
              },
            },
          },
        },
      },
    }),
    prisma.invoice.groupBy({ by: ["status"], _count: { _all: true }, _sum: { amount: true } }),
    prisma.subscription.groupBy({
      by: ["tier", "billingCycle"],
      where: { status: "ACTIVE" },
      _count: { _all: true },
    }),
    prisma.subscriptionPlan.findMany({ select: { tier: true, priceMonthly: true, priceAnnual: true } }),
  ]);

  const byStatus = Object.fromEntries(
    invoiceGroups.map((g) => [g.status, { count: g._count._all, amount: Number(g._sum.amount || 0) }])
  );
  const pick = (status) => byStatus[status] || { count: 0, amount: 0 };

  // Monthly recurring revenue: each ACTIVE subscription's plan price per month
  // (annual plans count as priceAnnual / 12). Free plans add nothing.
  const priceByTier = Object.fromEntries(plans.map((p) => [p.tier, p]));
  let monthlyRecurringRevenue = 0;
  let activeCount = 0;
  let paidActiveCount = 0;
  for (const g of activeSubscriptions) {
    const plan = priceByTier[g.tier];
    const monthly = plan ? (g.billingCycle === "ANNUAL" ? plan.priceAnnual / 12 : plan.priceMonthly) : 0;
    activeCount += g._count._all;
    if (monthly > 0) paidActiveCount += g._count._all;
    monthlyRecurringRevenue += monthly * g._count._all;
  }

  return {
    invoices,
    total,
    page: Number(page),
    limit: Number(limit),
    totalPages: Math.ceil(total / limit),
    stats: {
      totalInvoices: invoiceGroups.reduce((sum, g) => sum + g._count._all, 0),
      paid: pick("PAID").count,
      paidAmount: pick("PAID").amount,
      pending: pick("PENDING").count,
      pendingAmount: pick("PENDING").amount,
      failed: pick("FAILED").count,
      failedAmount: pick("FAILED").amount,
      activeSubscriptions: activeCount,
      paidActiveSubscriptions: paidActiveCount,
      monthlyRecurringRevenue: Math.round(monthlyRecurringRevenue * 100) / 100,
      currency: "NGN",
    },
  };
};

/**
 * Retrieve single subscription payment invoice details
 */
const getSubscriptionPaymentById = async (id) => {
  const invoice = await prisma.invoice.findUnique({
    where: { id },
    include: {
      user: {
        select: {
          id: true,
          displayName: true,
          firstName: true,
          lastName: true,
          email: true,
          avatarUrl: true,
          tier: true,
          subscription: true,
          savedPaymentMethods: {
            where: { isDeleted: false },
            select: {
              id: true,
              type: true,
              brand: true,
              last4: true,
              isDefault: true,
            },
          },
        },
      },
    },
  });

  if (!invoice) {
    throw notFound("Subscription payment record not found", "INVOICE_NOT_FOUND");
  }

  return invoice;
};

module.exports = {
  getWithdrawals,
  getWithdrawalById,
  getSubscriptionPayments,
  getSubscriptionPaymentById,
};
