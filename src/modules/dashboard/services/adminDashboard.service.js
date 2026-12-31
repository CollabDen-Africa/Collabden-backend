/**
 * Admin dashboard widgets. Every widget is gated by permissions (the same
 * ones the matching admin page uses), not by role names, so a custom role
 * set up in AdminRoleConfig sees exactly what it can open.
 */
const prisma = require("../../../config/prismaClient");
const { ADMIN_PERMISSIONS: P } = require("../../../config/constants");
const { getAdminPermissions } = require("../../../middleware/checkPermission.middleware");

// One definition of "needs attention", shared with the disputes, support and moderation pages.
const NEEDS_ATTENTION = {
  disputes: ["OPEN", "UNDER_REVIEW", "AWAITING_RESPONSE"],
  supportTickets: ["OPEN", "IN_PROGRESS"],
  reports: ["OPEN", "REVIEWED"],
  identityVerification: ["PENDING"],
  withdrawals: ["PENDING_APPROVAL"],
};

// Accounts that no longer count as platform users.
const GONE_STATUSES = ["DELETED", "DEACTIVATED"];

const permsOf = async (admin) => new Set(await getAdminPermissions(admin));
const anyOf = (perms, ...list) => list.some((p) => perms.has(p));

const startOfMonth = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
};

/** GET /dashboard/admin/stats/users (users.view) */
const getAdminUserStats = async (admin, perms) => {
  perms = perms || (await permsOf(admin));
  if (!perms.has(P.USERS_VIEW)) return {};
  const live = { accountStatus: { notIn: GONE_STATUSES } };
  const [totalUsers, activeUsers, suspendedUsers, bannedUsers, restrictedUsers, newUsersThisMonth] = await Promise.all([
    prisma.userProfile.count({ where: live }),
    prisma.userProfile.count({ where: { accountStatus: "ACTIVE" } }),
    prisma.userProfile.count({ where: { accountStatus: "SUSPENDED" } }),
    prisma.userProfile.count({ where: { accountStatus: "BANNED" } }),
    prisma.userProfile.count({ where: { accountStatus: "RESTRICTED" } }),
    prisma.userProfile.count({ where: { ...live, createdAt: { gte: startOfMonth() } } }),
  ]);
  return { totalUsers, activeUsers, suspendedUsers, bannedUsers, restrictedUsers, newUsersThisMonth };
};

/** GET /dashboard/admin/stats/projects (projects.view or marketplace.view) */
const getAdminProjectStats = async (admin, perms) => {
  perms = perms || (await permsOf(admin));
  if (!anyOf(perms, P.PROJECTS_VIEW, P.MARKETPLACE_VIEW)) return {};
  const [totalProjects, activeProjects, completedProjects, moderatedProjects] = await Promise.all([
    prisma.project.count({ where: { isDeleted: false } }),
    prisma.project.count({ where: { status: "ACTIVE", isDeleted: false } }),
    prisma.project.count({ where: { status: "COMPLETED", isDeleted: false } }),
    prisma.project.count({ where: { isDeleted: false, moderationStatus: { not: "ACTIVE" } } }),
  ]);
  return { totalProjects, activeProjects, completedProjects, moderatedProjects };
};

/**
 * GET /dashboard/admin/stats/pending: "needs attention" counts the admin can act on.
 * Keys are left out when the admin lacks the permission.
 */
const getAdminPendingStats = async (admin, perms) => {
  perms = perms || (await permsOf(admin));
  const jobs = {};
  if (perms.has(P.VERIFICATION_VIEW)) {
    jobs.identityVerificationRequests = prisma.identityVerificationRequest.count({
      where: { status: { in: NEEDS_ATTENTION.identityVerification } },
    });
  }
  if (perms.has(P.DISPUTES_VIEW)) {
    jobs.openDisputes = prisma.dispute.count({ where: { status: { in: NEEDS_ATTENTION.disputes } } });
  }
  if (perms.has(P.SUPPORT_TICKETS_VIEW)) {
    jobs.supportTickets = prisma.supportTicket.count({ where: { status: { in: NEEDS_ATTENTION.supportTickets } } });
  }
  if (anyOf(perms, P.MODERATION_VIEW, P.MARKETPLACE_VIEW)) {
    jobs.reportedItems = prisma.report.count({ where: { status: { in: NEEDS_ATTENTION.reports } } });
  }
  if (anyOf(perms, P.PAYMENTS_VIEW, P.FINANCE_VIEW)) {
    jobs.pendingWithdrawals = prisma.paymentRecord.count({
      where: { type: "PAYOUT", status: { in: NEEDS_ATTENTION.withdrawals } },
    });
    jobs.flaggedTransactions = prisma.transaction.count({ where: { flaggedAt: { not: null } } });
  }
  const keys = Object.keys(jobs);
  const values = await Promise.all(Object.values(jobs));
  const counts = Object.fromEntries(keys.map((k, i) => [k, values[i]]));
  return { ...counts, total: values.reduce((a, b) => a + b, 0), definitions: NEEDS_ATTENTION };
};

/** GET /dashboard/admin/stats/finance (payments.view): same numbers as the Payments page. */
const getAdminFinanceStats = async (admin, filters = {}, perms) => {
  perms = perms || (await permsOf(admin));
  if (!anyOf(perms, P.PAYMENTS_VIEW, P.FINANCE_VIEW)) return {};
  const { getPaymentStats } = require("../../admin/services/adminPayments.service");
  return getPaymentStats(filters);
};

/** Legacy GET /dashboard/admin */
const getAdminDashboardData = async (admin) => {
  const perms = await permsOf(admin);
  const [userStats, projectStats, pendingStats] = await Promise.all([
    getAdminUserStats(admin, perms),
    getAdminProjectStats(admin, perms),
    getAdminPendingStats(admin, perms),
  ]);
  return { ...userStats, ...projectStats, pendingActions: pendingStats };
};

// Which permission lets an admin see an audit row about each kind of target.
const TARGET_PERMISSIONS = {
  USER: [P.USERS_VIEW, P.USERS_VIEW_AUDIT],
  DISPUTE: [P.DISPUTES_VIEW],
  REPORT: [P.MODERATION_VIEW],
  PROJECT: [P.PROJECTS_VIEW, P.MARKETPLACE_VIEW],
  AGREEMENT: [P.AGREEMENTS_VIEW],
  TRANSACTION: [P.PAYMENTS_VIEW],
  WITHDRAWAL: [P.PAYMENTS_VIEW, P.FINANCE_VIEW],
  ESCROW: [P.PAYMENTS_VIEW, P.ESCROW_VIEW],
};

const humanize = (action) =>
  String(action)
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase());

/**
 * GET /dashboard/admin/activities: recent admin actions (AdminAuditLog).
 * Admins with admins.view see everything; others see their own actions plus
 * actions on targets they have permission to view.
 * ?source=users returns the old user-activity feed (SUPER_ADMIN only).
 */
const getRecentActivities = async (admin, { limit = 10, source } = {}) => {
  const take = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
  if (source === "users") {
    if (admin.role !== "SUPER_ADMIN") return [];
    return prisma.auditLog.findMany({
      orderBy: { createdAt: "desc" },
      take,
      include: { user: { select: { id: true, email: true, displayName: true } } },
    });
  }

  const perms = await permsOf(admin);
  let where = {};
  if (!perms.has(P.ADMINS_VIEW)) {
    const visibleTypes = Object.entries(TARGET_PERMISSIONS)
      .filter(([, list]) => anyOf(perms, ...list))
      .map(([type]) => type);
    where = { OR: [{ adminId: admin.id }, ...(visibleTypes.length ? [{ targetType: { in: visibleTypes } }] : [])] };
  }

  const logs = await prisma.adminAuditLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take,
    include: {
      admin: { select: { id: true, email: true, role: true } },
      targetUser: { select: { id: true, displayName: true, email: true } },
    },
  });

  return logs.map((log) => ({
    id: log.id,
    action: log.action,
    description: humanize(log.action),
    reason: log.reason ?? log.details?.reason ?? null,
    adminId: log.adminId,
    adminName: log.admin?.email ?? null,
    adminRole: log.admin?.role ?? null,
    target: {
      type: log.targetType || (log.targetUserId ? "USER" : null),
      id: log.targetId || log.targetUserId || null,
      name: log.targetUser?.displayName || log.targetUser?.email || log.details?.projectName || null,
    },
    createdAt: log.createdAt,
  }));
};

const nameOf = (u) => (u ? u.displayName || [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email : null);
const userSel = { select: { id: true, displayName: true, firstName: true, lastName: true, email: true } };

/**
 * GET /dashboard/admin/pending-actions: the oldest items needing attention,
 * per permission. Every item has the same shape:
 * { id, type, title, subtitle, status, createdAt, link }.
 */
const getPendingActions = async (admin, { limit = 20 } = {}) => {
  const take = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
  const perms = await permsOf(admin);
  const jobs = {};

  if (perms.has(P.VERIFICATION_VIEW)) {
    jobs.identityVerificationRequests = prisma.identityVerificationRequest
      .findMany({
        where: { status: { in: NEEDS_ATTENTION.identityVerification } },
        orderBy: { createdAt: "asc" },
        take,
        include: { user: userSel },
      })
      .then((rows) =>
        rows.map((r) => ({
          id: r.id,
          type: "IDENTITY_VERIFICATION",
          title: `Verification request from ${nameOf(r.user) || "a user"}`,
          subtitle: r.user?.email ?? null,
          status: r.status,
          createdAt: r.createdAt,
          link: `/admin/verification/${r.id}`,
        }))
      );
  }
  if (perms.has(P.DISPUTES_VIEW)) {
    jobs.openDisputes = prisma.dispute
      .findMany({
        where: { status: { in: NEEDS_ATTENTION.disputes } },
        orderBy: { createdAt: "asc" },
        take,
        select: { id: true, reason: true, category: true, status: true, createdAt: true, assignedAdminId: true },
      })
      .then((rows) =>
        rows.map((d) => ({
          id: d.id,
          type: "DISPUTE",
          title: d.reason,
          subtitle: d.category,
          status: d.status,
          assigned: Boolean(d.assignedAdminId),
          createdAt: d.createdAt,
          link: `/admin/disputes/${d.id}`,
        }))
      );
  }
  if (perms.has(P.SUPPORT_TICKETS_VIEW)) {
    jobs.supportTickets = prisma.supportTicket
      .findMany({
        where: { status: { in: NEEDS_ATTENTION.supportTickets } },
        orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
        take,
        select: { id: true, subject: true, category: true, status: true, priority: true, createdAt: true, assignedAdminId: true },
      })
      .then((rows) =>
        rows.map((t) => ({
          id: t.id,
          type: "SUPPORT_TICKET",
          title: t.subject,
          subtitle: `${t.category} · ${t.priority}`,
          status: t.status,
          priority: t.priority,
          assigned: Boolean(t.assignedAdminId),
          createdAt: t.createdAt,
          link: `/admin/support-tickets/${t.id}`,
        }))
      );
  }
  if (anyOf(perms, P.MODERATION_VIEW, P.MARKETPLACE_VIEW)) {
    jobs.reportedItems = prisma.report
      .findMany({
        where: { status: { in: NEEDS_ATTENTION.reports } },
        orderBy: { createdAt: "asc" },
        take,
        select: {
          id: true,
          reason: true,
          category: true,
          status: true,
          createdAt: true,
          projectId: true,
          agreementId: true,
          project: { select: { name: true } },
          reportedUser: userSel,
        },
      })
      .then((rows) =>
        rows.map((r) => ({
          id: r.id,
          type: "REPORT",
          title: r.reason,
          subtitle: r.agreementId
            ? "Agreement"
            : r.projectId
              ? `Project: ${r.project?.name ?? ""}`
              : `User: ${nameOf(r.reportedUser) ?? ""}`,
          category: r.category,
          status: r.status,
          createdAt: r.createdAt,
          link: `/admin/moderation/reports/${r.id}`,
        }))
      );
  }
  if (anyOf(perms, P.PAYMENTS_VIEW, P.FINANCE_VIEW)) {
    jobs.pendingWithdrawals = prisma.paymentRecord
      .findMany({
        where: { type: "PAYOUT", status: { in: NEEDS_ATTENTION.withdrawals } },
        orderBy: { createdAt: "asc" },
        take,
        select: { id: true, amount: true, currency: true, status: true, createdAt: true, user: userSel },
      })
      .then((rows) =>
        rows.map((w) => ({
          id: w.id,
          type: "WITHDRAWAL",
          title: `Withdrawal of ${w.currency || "NGN"} ${Number(w.amount).toLocaleString("en-NG")}`,
          subtitle: nameOf(w.user),
          status: w.status,
          amount: Number(w.amount),
          createdAt: w.createdAt,
          link: `/admin/finance/withdrawals/${w.id}`,
        }))
      );
  }

  const keys = Object.keys(jobs);
  const values = await Promise.all(Object.values(jobs));
  return Object.fromEntries(keys.map((k, i) => [k, values[i]]));
};

/**
 * GET /dashboard/admin/search?q=: grouped results across the admin areas the
 * admin can open. Each group is { items, hasMore }.
 */
const adminSearch = async (admin, { q, limit = 5 }) => {
  const term = String(q || "").trim();
  if (term.length < 2) return { query: term, results: {} };
  const take = Math.min(20, Math.max(1, parseInt(limit, 10) || 5));
  const ci = { contains: term, mode: "insensitive" };
  const perms = await permsOf(admin);
  const jobs = {};

  if (perms.has(P.USERS_VIEW)) {
    jobs.users = prisma.userProfile.findMany({
      where: { OR: [{ id: term }, { email: ci }, { displayName: ci }, { firstName: ci }, { lastName: ci }] },
      select: { id: true, email: true, displayName: true, firstName: true, lastName: true, avatarUrl: true, accountStatus: true },
      take: take + 1,
    });
  }
  if (anyOf(perms, P.PROJECTS_VIEW, P.MARKETPLACE_VIEW)) {
    jobs.projects = prisma.project.findMany({
      where: { OR: [{ id: term }, { name: ci }] },
      select: { id: true, name: true, status: true, isDeleted: true, moderationStatus: true, ownerId: true },
      take: take + 1,
    });
  }
  if (perms.has(P.SUPPORT_TICKETS_VIEW)) {
    jobs.supportTickets = prisma.supportTicket.findMany({
      where: { OR: [{ id: term }, { subject: ci }, { user: { email: ci } }] },
      select: { id: true, subject: true, status: true, priority: true, category: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: take + 1,
    });
  }
  if (perms.has(P.DISPUTES_VIEW)) {
    jobs.disputes = prisma.dispute.findMany({
      where: { OR: [{ id: term }, { reason: ci }, { transactionId: term }] },
      select: { id: true, reason: true, status: true, category: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: take + 1,
    });
  }
  if (perms.has(P.MODERATION_VIEW)) {
    jobs.reports = prisma.report.findMany({
      where: { OR: [{ id: term }, { reason: ci }] },
      select: { id: true, reason: true, status: true, category: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: take + 1,
    });
  }
  if (perms.has(P.PAYMENTS_VIEW)) {
    jobs.transactions = prisma.transaction.findMany({
      where: { OR: [{ id: term }, { reference: ci }] },
      select: { id: true, reference: true, type: true, status: true, amount: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: take + 1,
    });
  }

  const keys = Object.keys(jobs);
  const rows = await Promise.all(Object.values(jobs));
  const results = {};
  keys.forEach((k, i) => {
    results[k] = { items: rows[i].slice(0, take), hasMore: rows[i].length > take };
  });
  return { query: term, results };
};

module.exports = {
  NEEDS_ATTENTION,
  getAdminUserStats,
  getAdminProjectStats,
  getAdminPendingStats,
  getAdminFinanceStats,
  getAdminDashboardData,
  getRecentActivities,
  getPendingActions,
  adminSearch,
};
