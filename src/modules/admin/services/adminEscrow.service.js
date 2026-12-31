const prisma = require("../../../config/prismaClient");
const { notFound } = require("../../../helpers/appError");
const { getFundingDeadlineInfo, FUNDING_DEADLINE_STATES } = require("../../../helpers/fundingDeadline");
const { DUE_SOON_DAYS } = require("../../../helpers/projectDeadline");
const { DAY_MS } = require("../../../helpers/watTime");
const { escrowTotals } = require("../../../helpers/paymentStats");

const withHeld = (escrow) => ({
  ...escrow,
  refundedAmount: escrow.refundedAmount,
  heldAmount: Number(escrow.fundedAmount) - Number(escrow.releasedAmount) - Number(escrow.refundedAmount || 0),
  fundingDeadlineInfo: getFundingDeadlineInfo(escrow),
});

/**
 * Retrieve escrow records with pagination, search, filtering, and status summary
 */
const getEscrows = async (filters = {}) => {
  const {
    page = 1,
    limit = 10,
    search,
    status,
    dateStart,
    dateEnd,
    deadlineState,
    overdue,
    sortBy = "createdAt",
    sortOrder = "desc",
  } = filters;

  const skip = (page - 1) * limit;
  const where = {};

  // Search by project name, project ID, funding reference, or owner email/name
  if (search) {
    where.OR = [
      { id: { contains: search, mode: "insensitive" } },
      { fundingReference: { contains: search, mode: "insensitive" } },
      { project: { name: { contains: search, mode: "insensitive" } } },
      { project: { owner: { displayName: { contains: search, mode: "insensitive" } } } },
      { project: { owner: { email: { contains: search, mode: "insensitive" } } } },
    ];
  }

  // Filter by Escrow status
  if (status && status !== "All") {
    where.status = status.toUpperCase();
  }

  // Date range filter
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
  // Funding deadline filter: ON_TRACK | DUE_SOON | OVERDUE | FUNDED | NONE (overdue=true is OVERDUE).
  // Narrowed in the database, then checked exactly with the user-side rule.
  let requestedState = null;
  const stateFilter = overdue === "true" || overdue === true ? FUNDING_DEADLINE_STATES.OVERDUE : deadlineState;
  if (stateFilter && stateFilter !== "All") {
    const state = String(stateFilter).toUpperCase();
    const now = new Date();
    if (state === "FUNDED") where.status = { not: "PENDING_FUNDING" };
    else if (state === "NONE") where.fundingDeadline = null;
    else {
      where.status = "PENDING_FUNDING";
      if (state === "OVERDUE") where.fundingDeadline = { lt: new Date(now.getTime() + DAY_MS) };
      else if (state === "DUE_SOON") where.fundingDeadline = { gte: new Date(now.getTime() - DAY_MS), lte: new Date(now.getTime() + (DUE_SOON_DAYS + 2) * DAY_MS) };
      else where.fundingDeadline = { gte: new Date(now.getTime() + (DUE_SOON_DAYS - 1) * DAY_MS) };
    }
    requestedState = state;
  }

  const allowedSortFields = ["createdAt", "totalAmount", "fundedAmount", "releasedAmount", "status", "fundingDeadline"];
  const sortField = allowedSortFields.includes(sortBy) ? sortBy : "createdAt";
  const direction = sortOrder.toLowerCase() === "asc" ? "asc" : "desc";
  const orderBy = { [sortField]: direction };

  const exactState = requestedState && !["FUNDED", "NONE"].includes(requestedState) ? requestedState : null;

  const [rawTotal, rawEscrows, statusGroups, amounts, overdueCandidates] = await Promise.all([
    prisma.escrow.count({ where }),
    prisma.escrow.findMany({
      where,
      // For deadline-state filters the DB query is a superset; filter exactly below.
      ...(exactState ? {} : { skip: Number(skip), take: Number(limit) }),
      orderBy,
      include: {
        project: {
          select: {
            id: true,
            name: true,
            genre: true,
            status: true,
            owner: {
              select: {
                id: true,
                displayName: true,
                firstName: true,
                lastName: true,
                email: true,
                avatarUrl: true,
              },
            },
          },
        },
        _count: {
          select: {
            milestones: true,
            allocations: true,
            activities: true,
          },
        },
      },
    }),
    prisma.escrow.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.escrow.aggregate({ _sum: { fundedAmount: true, releasedAmount: true, refundedAmount: true, totalAmount: true } }),
    prisma.escrow.findMany({
      where: { status: "PENDING_FUNDING", fundingDeadline: { not: null, lt: new Date(Date.now() + DAY_MS) } },
      select: { status: true, fundingDeadline: true },
    }),
  ]);

  let escrows = rawEscrows.map(withHeld);
  let total = rawTotal;
  if (exactState) {
    const matching = escrows.filter((e) => e.fundingDeadlineInfo.state === exactState);
    total = matching.length;
    escrows = matching.slice(Number(skip), Number(skip) + Number(limit));
  }

  const byStatus = Object.fromEntries(statusGroups.map((g) => [g.status, g._count._all]));
  const totals = escrowTotals(amounts);

  return {
    escrows,
    total,
    page: Number(page),
    limit: Number(limit),
    totalPages: Math.ceil(total / limit),
    stats: {
      totalEscrows: statusGroups.reduce((sum, g) => sum + g._count._all, 0),
      pendingFunding: byStatus.PENDING_FUNDING || 0,
      funded: byStatus.FUNDED || 0,
      locked: byStatus.LOCKED || 0,
      completed: byStatus.COMPLETED || 0,
      overdueFunding: overdueCandidates.filter((e) => getFundingDeadlineInfo(e).state === "OVERDUE").length,
      totalAmount: Number(amounts._sum.totalAmount || 0),
      ...totals,
      currency: "NGN",
    },
  };
};

/**
 * Retrieve complete details for a specific escrow record by Escrow ID or Project ID
 */
const getEscrowById = async (id) => {
  // Support lookup by either Escrow ID or Project ID
  let escrow = await prisma.escrow.findFirst({
    where: {
      OR: [{ id }, { projectId: id }],
    },
    include: {
      project: {
        select: {
          id: true,
          name: true,
          description: true,
          genre: true,
          status: true,
          startDate: true,
          endDate: true,
          owner: {
            select: {
              id: true,
              displayName: true,
              firstName: true,
              lastName: true,
              email: true,
              avatarUrl: true,
            },
          },
        },
      },
      agreement: {
        select: {
          id: true,
          title: true,
          status: true,
          fileUrl: true,
          createdAt: true,
          signatures: {
            select: {
              id: true,
              userId: true,
              legalName: true,
              signedAt: true,
            },
          },
        },
      },
      allocations: {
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
        },
      },
      milestones: {
        orderBy: { createdAt: "asc" },
        include: {
          collaborators: {
            include: {
              user: {
                select: {
                  id: true,
                  displayName: true,
                  firstName: true,
                  lastName: true,
                  email: true,
                },
              },
            },
          },
        },
      },
      activities: {
        orderBy: { createdAt: "desc" },
        include: {
          user: {
            select: {
              id: true,
              displayName: true,
              firstName: true,
              lastName: true,
              email: true,
            },
          },
        },
      },
    },
  });

  if (!escrow) {
    throw notFound("Escrow record not found", "ESCROW_NOT_FOUND");
  }

  return {
    ...withHeld(escrow),
    milestones: escrow.milestones.map((m) => ({
      ...m,
      collaboratorCount: m.collaborators.length,
      totalAmount: Number(m.amount) * m.collaborators.length,
    })),
  };
};

module.exports = {
  getEscrows,
  getEscrowById,
};
