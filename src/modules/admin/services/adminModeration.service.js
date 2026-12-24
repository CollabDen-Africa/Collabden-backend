const prisma = require("../../../config/prismaClient");
const { badRequest, notFound, conflict } = require("../../../helpers/appError");
const { logAdminAction, ADMIN_AUDIT_ACTIONS, ADMIN_AUDIT_TARGETS } = require("../../../helpers/adminAudit");
const { notifyUser } = require("../../../helpers/userNotify");
const { applyUserModeration, publishUserModerated } = require("./adminUsers.service");
const { REPORT_CATEGORIES } = require("../../users/services/userReports.service");

const REPORT_STATUSES = ["OPEN", "REVIEWED", "ACTION_TAKEN", "DISMISSED"];
const RESOLVED_STATUSES = ["ACTION_TAKEN", "DISMISSED"];
const NEEDS_ATTENTION = ["OPEN", "REVIEWED"];

/**
 * What each report action does.
 *  user:    account action passed to applyUserModeration (null = no account change)
 *  content: moderationStatus for the reported project/agreement (or the
 *           reported user's marketplace profile when the report is about a user)
 *  stored:  Report.actionTaken value
 */
const REPORT_ACTIONS = {
  WARN_USER: { stored: "WARNED", needsUser: true },
  RESTRICT_USER: { stored: "RESTRICTED", user: "RESTRICT", needsUser: true },
  SUSPEND_USER: { stored: "SUSPENDED", user: "SUSPEND", needsUser: true },
  BAN_USER: { stored: "BANNED", user: "BAN", needsUser: true },
  HIDE_CONTENT: { stored: "CONTENT_HIDDEN", content: "HIDDEN" },
  REMOVE_CONTENT: { stored: "CONTENT_HIDDEN", content: "REMOVED" },
  DISMISS: { stored: "NONE" },
};

/** Audit actions shown on the moderation audit page. */
const MODERATION_AUDIT_ACTIONS = [
  ADMIN_AUDIT_ACTIONS.REPORT_ASSIGNED,
  ADMIN_AUDIT_ACTIONS.REPORT_UNASSIGNED,
  ADMIN_AUDIT_ACTIONS.REPORT_STATUS_UPDATED,
  ADMIN_AUDIT_ACTIONS.REPORT_ACTION_TAKEN,
  ADMIN_AUDIT_ACTIONS.REPORT_DISMISSED,
  ADMIN_AUDIT_ACTIONS.CONTENT_HIDDEN,
  ADMIN_AUDIT_ACTIONS.CONTENT_RESTORED,
  ADMIN_AUDIT_ACTIONS.USER_WARNED,
  ADMIN_AUDIT_ACTIONS.USER_RESTRICTED,
  ADMIN_AUDIT_ACTIONS.USER_SUSPENDED,
  ADMIN_AUDIT_ACTIONS.USER_BANNED,
  ADMIN_AUDIT_ACTIONS.USER_REACTIVATED,
];

const userSelect = { id: true, displayName: true, firstName: true, lastName: true, email: true, avatarUrl: true };
const reportInclude = {
  reporter: { select: userSelect },
  reportedUser: { select: { ...userSelect, accountStatus: true, marketplaceStatus: true } },
  project: { select: { id: true, name: true, ownerId: true, isDeleted: true, moderationStatus: true, visibility: true } },
  agreement: { select: { id: true, title: true, status: true, projectId: true, moderationStatus: true } },
  assignedAdmin: { select: { id: true, email: true, role: true } },
  resolvedByAdmin: { select: { id: true, email: true, role: true } },
};

const nameOf = (u) => (u ? u.displayName || [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email : null);

/** The thing a report is about: the agreement, else the project, else the user. */
const targetOf = (r) => {
  if (r.agreementId) {
    return { type: "AGREEMENT", id: r.agreementId, name: r.agreement?.title || "Agreement", moderationStatus: r.agreement?.moderationStatus ?? null };
  }
  if (r.projectId) {
    return { type: "PROJECT", id: r.projectId, name: r.project?.name ?? null, moderationStatus: r.project?.moderationStatus ?? null };
  }
  return {
    type: "USER",
    id: r.reportedUserId,
    name: nameOf(r.reportedUser),
    accountStatus: r.reportedUser?.accountStatus ?? null,
    marketplaceStatus: r.reportedUser?.marketplaceStatus ?? null,
  };
};

/** Same-target filter (used for "earlier reports" and duplicate counts). */
const sameTargetWhere = (r) => {
  if (r.agreementId) return { agreementId: r.agreementId };
  if (r.projectId) return { projectId: r.projectId, agreementId: null };
  return { reportedUserId: r.reportedUserId, projectId: null, agreementId: null };
};

const mapReport = (r) => ({
  id: r.id,
  category: r.category,
  reason: r.reason,
  description: r.description,
  status: r.status,
  actionTaken: r.actionTaken,
  resolution: r.resolution,
  resolvedAt: r.resolvedAt,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  target: targetOf(r),
  // The user the report is against (for projects/agreements: the owner).
  reportedUser: r.reportedUser ? { ...r.reportedUser, name: nameOf(r.reportedUser) } : null,
  reporter: r.reporter ? { ...r.reporter, name: nameOf(r.reporter) } : null,
  assignedAdmin: r.assignedAdmin,
  resolvedByAdmin: r.resolvedByAdmin,
});

const splitList = (v, allowed) =>
  String(v)
    .split(",")
    .map((x) => x.trim().toUpperCase())
    .filter((x) => allowed.includes(x));

/**
 * GET /admin/moderation/reports
 * Filters: status, category (comma-separated), targetType (USER|PROJECT|AGREEMENT),
 * assignedAdminId ("me" | "unassigned" | id), dateFrom, dateTo, search.
 */
const getReports = async (filters = {}, viewerAdminId = null) => {
  const pageNum = Math.max(1, parseInt(filters.page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(filters.limit, 10) || 20));
  const where = { AND: [] };

  if (filters.status && filters.status !== "All") {
    const s = splitList(filters.status, REPORT_STATUSES);
    if (s.length) where.status = { in: s };
  }
  if (filters.category && filters.category !== "All") {
    const c = splitList(filters.category, REPORT_CATEGORIES);
    if (c.length) where.category = { in: c };
  }
  const targetType = filters.targetType && String(filters.targetType).toUpperCase();
  if (targetType === "AGREEMENT") where.AND.push({ agreementId: { not: null } });
  if (targetType === "PROJECT") where.AND.push({ projectId: { not: null }, agreementId: null });
  if (targetType === "USER") where.AND.push({ projectId: null, agreementId: null });

  if (filters.assignedAdminId === "me") where.assignedAdminId = viewerAdminId || "__none__";
  else if (filters.assignedAdminId === "unassigned") where.assignedAdminId = null;
  else if (filters.assignedAdminId && filters.assignedAdminId !== "All") where.assignedAdminId = filters.assignedAdminId;

  if (filters.reportedUserId) where.reportedUserId = filters.reportedUserId;
  if (filters.projectId) where.projectId = filters.projectId;

  if (filters.dateFrom || filters.dateTo) {
    where.createdAt = {};
    if (filters.dateFrom) where.createdAt.gte = new Date(filters.dateFrom);
    if (filters.dateTo) {
      const to = new Date(filters.dateTo);
      if (/^\d{4}-\d{2}-\d{2}$/.test(filters.dateTo)) to.setUTCHours(23, 59, 59, 999);
      where.createdAt.lte = to;
    }
  }

  if (filters.search) {
    const q = { contains: String(filters.search), mode: "insensitive" };
    where.AND.push({
      OR: [
        { id: String(filters.search) },
        { reason: q },
        { description: q },
        { reporter: { OR: [{ displayName: q }, { email: q }] } },
        { reportedUser: { OR: [{ displayName: q }, { email: q }] } },
        { project: { name: q } },
        { agreement: { title: q } },
      ],
    });
  }
  if (!where.AND.length) delete where.AND;

  const sortOrder = filters.sortOrder === "asc" ? "asc" : "desc";
  const sortBy = ["createdAt", "updatedAt", "status", "category"].includes(filters.sortBy) ? filters.sortBy : "createdAt";

  const [total, rows, summary] = await Promise.all([
    prisma.report.count({ where }),
    prisma.report.findMany({
      where,
      include: reportInclude,
      orderBy: { [sortBy]: sortOrder },
      skip: (pageNum - 1) * limitNum,
      take: limitNum,
    }),
    getReportsSummary(viewerAdminId),
  ]);

  return {
    reports: rows.map(mapReport),
    summary,
    pagination: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) },
  };
};

const getReportsSummary = async (viewerAdminId = null) => {
  const [byStatusRows, byCategoryRows, unassigned, mine] = await Promise.all([
    prisma.report.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.report.groupBy({ by: ["category"], where: { status: { in: NEEDS_ATTENTION } }, _count: { _all: true } }),
    prisma.report.count({ where: { status: { in: NEEDS_ATTENTION }, assignedAdminId: null } }),
    viewerAdminId ? prisma.report.count({ where: { status: { in: NEEDS_ATTENTION }, assignedAdminId: viewerAdminId } }) : 0,
  ]);
  const byStatus = Object.fromEntries(REPORT_STATUSES.map((s) => [s, 0]));
  for (const g of byStatusRows) byStatus[g.status] = g._count._all;
  const openByCategory = Object.fromEntries(REPORT_CATEGORIES.map((c) => [c, 0]));
  for (const g of byCategoryRows) openByCategory[g.category] = g._count._all;
  return {
    total: Object.values(byStatus).reduce((a, b) => a + b, 0),
    byStatus,
    needsAttention: byStatus.OPEN + byStatus.REVIEWED,
    unassigned,
    assignedToMe: mine,
    openByCategory,
  };
};

const loadReport = async (id, client = prisma) => {
  const report = await client.report.findUnique({ where: { id }, include: reportInclude });
  if (!report) throw notFound("Report not found", "REPORT_NOT_FOUND");
  return report;
};

const mapAudit = (log) => ({
  id: log.id,
  action: log.action,
  reason: log.reason ?? log.details?.reason ?? null,
  details: log.details,
  targetType: log.targetType,
  targetId: log.targetId,
  targetUserId: log.targetUserId,
  adminId: log.adminId,
  adminName: log.admin?.email ?? null,
  adminRole: log.admin?.role ?? null,
  createdAt: log.createdAt,
});

/** GET /admin/moderation/reports/:id */
const getReportById = async (id) => {
  const report = await loadReport(id);
  const same = { id: { not: id }, ...sameTargetWhere(report) };

  const [previousCount, previousReports, auditLogs, accountHistory] = await Promise.all([
    prisma.report.count({ where: same }),
    prisma.report.findMany({
      where: same,
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, category: true, reason: true, status: true, actionTaken: true, createdAt: true, resolvedAt: true },
    }),
    prisma.adminAuditLog.findMany({
      where: { targetType: ADMIN_AUDIT_TARGETS.REPORT, targetId: id },
      orderBy: { createdAt: "desc" },
      take: 50,
      include: { admin: { select: { id: true, email: true, role: true } } },
    }),
    report.reportedUserId
      ? prisma.adminAuditLog.findMany({
          where: {
            targetUserId: report.reportedUserId,
            action: {
              in: [
                ADMIN_AUDIT_ACTIONS.USER_WARNED,
                ADMIN_AUDIT_ACTIONS.USER_RESTRICTED,
                ADMIN_AUDIT_ACTIONS.USER_SUSPENDED,
                ADMIN_AUDIT_ACTIONS.USER_BANNED,
                ADMIN_AUDIT_ACTIONS.USER_REACTIVATED,
              ],
            },
          },
          orderBy: { createdAt: "desc" },
          take: 10,
          include: { admin: { select: { id: true, email: true, role: true } } },
        })
      : [],
  ]);

  return {
    ...mapReport(report),
    previousReports: { total: previousCount, items: previousReports },
    auditLogs: auditLogs.map(mapAudit),
    // Earlier account actions against the reported user.
    accountHistory: accountHistory.map(mapAudit),
    availableActions: Object.keys(REPORT_ACTIONS).filter(
      (a) => !REPORT_ACTIONS[a].content || report.projectId || report.agreementId || report.reportedUserId
    ),
  };
};

/** GET /admin/moderation/assignees: admins who can view moderation. */
const getModerationAssignees = async () => {
  const [admins, configs] = await Promise.all([
    prisma.adminUser.findMany({ where: { accountStatus: "ACTIVE" }, select: { id: true, email: true, role: true }, orderBy: { email: "asc" } }),
    prisma.adminRoleConfig.findMany({ select: { role: true, permissions: true } }),
  ]);
  const can = (perm) => new Set(configs.filter((c) => c.permissions.includes(perm)).map((c) => c.role));
  const viewers = can("moderation.view");
  const managers = can("moderation.manage");
  return admins
    .filter((a) => a.role === "SUPER_ADMIN" || viewers.has(a.role) || managers.has(a.role))
    .map((a) => ({ ...a, canManage: a.role === "SUPER_ADMIN" || managers.has(a.role) }));
};

/** PATCH /reports/:id/assign  { assignedAdminId | null } */
const assignReport = async (id, actingAdminId, { assignedAdminId }, ctx = {}) => {
  const report = await loadReport(id);
  if (RESOLVED_STATUSES.includes(report.status)) {
    throw conflict("Resolved reports can't be reassigned", "REPORT_RESOLVED");
  }
  if (report.assignedAdminId === (assignedAdminId || null)) {
    throw conflict("The report already has this assignee", "NO_CHANGE");
  }
  if (assignedAdminId) {
    const target = await prisma.adminUser.findUnique({ where: { id: assignedAdminId }, select: { id: true, accountStatus: true } });
    if (!target) throw notFound("Admin not found", "ADMIN_NOT_FOUND");
    if (target.accountStatus !== "ACTIVE") throw conflict("That admin account is not active", "ADMIN_INACTIVE");
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.report.update({
      where: { id },
      data: { assignedAdminId: assignedAdminId || null },
      include: reportInclude,
    });
    await logAdminAction(
      {
        adminId: actingAdminId,
        action: assignedAdminId ? ADMIN_AUDIT_ACTIONS.REPORT_ASSIGNED : ADMIN_AUDIT_ACTIONS.REPORT_UNASSIGNED,
        targetType: ADMIN_AUDIT_TARGETS.REPORT,
        targetId: id,
        targetUserId: report.reportedUserId,
        details: { previousAssigneeId: report.assignedAdminId, newAssigneeId: assignedAdminId || null },
        ...ctx,
      },
      tx
    );
    return mapReport(updated);
  });
};

/**
 * PATCH /reports/:id/status  { status: OPEN | REVIEWED, reason? }
 * ACTION_TAKEN and DISMISSED are set by POST /reports/:id/action, which also
 * records the outcome. A resolved report can be reopened (status OPEN) with a reason.
 */
const updateReportStatus = async (id, actingAdminId, { status, reason }, ctx = {}) => {
  if (!["OPEN", "REVIEWED"].includes(status)) {
    throw badRequest("Use POST /reports/:id/action to resolve or dismiss a report", "USE_ACTION_ENDPOINT");
  }
  const report = await loadReport(id);
  if (report.status === status) throw conflict(`Report is already ${status}`, "NO_CHANGE");
  const reopening = RESOLVED_STATUSES.includes(report.status);
  if (reopening && status !== "OPEN") {
    throw conflict("A resolved report can only be reopened (status OPEN)", "INVALID_TRANSITION");
  }
  if (reopening && !reason) throw badRequest("A reason is required to reopen a report", "REASON_REQUIRED");

  return prisma.$transaction(async (tx) => {
    const updated = await tx.report.update({
      where: { id },
      data: {
        status,
        ...(reopening ? { resolvedAt: null, resolvedByAdminId: null, actionTaken: null, resolution: null } : {}),
      },
      include: reportInclude,
    });
    await logAdminAction(
      {
        adminId: actingAdminId,
        action: ADMIN_AUDIT_ACTIONS.REPORT_STATUS_UPDATED,
        targetType: ADMIN_AUDIT_TARGETS.REPORT,
        targetId: id,
        targetUserId: report.reportedUserId,
        reason: reason || null,
        details: { previousStatus: report.status, newStatus: status, reopened: reopening },
        ...ctx,
      },
      tx
    );
    return mapReport(updated);
  });
};

/** Hide/remove the reported content (project, agreement, or the user's marketplace profile). */
const applyContentAction = async (tx, report, status, adminId, reason) => {
  const now = new Date();
  if (report.agreementId) {
    await tx.legalAgreement.update({
      where: { id: report.agreementId },
      data: { moderationStatus: status, moderationReason: reason, moderatedAt: now, moderatedByAdminId: adminId },
    });
    return { type: "AGREEMENT", id: report.agreementId, previous: report.agreement?.moderationStatus, status };
  }
  if (report.projectId) {
    await tx.project.update({
      where: { id: report.projectId },
      data: {
        moderationStatus: status,
        moderationReason: reason,
        moderatedAt: now,
        moderatedByAdminId: adminId,
        openToCollaborators: false,
      },
    });
    return { type: "PROJECT", id: report.projectId, previous: report.project?.moderationStatus, status };
  }
  if (report.reportedUserId) {
    await tx.userProfile.update({
      where: { id: report.reportedUserId },
      data: { marketplaceStatus: status, marketplaceStatusReason: reason, marketplaceModeratedAt: now, openToCollaborate: false },
    });
    return { type: "PROFILE", id: report.reportedUserId, previous: report.reportedUser?.marketplaceStatus, status };
  }
  throw badRequest("This report has no content to hide", "NO_CONTENT_TARGET");
};

/**
 * POST /reports/:id/action
 * { action, reason, notes?, notifyTarget = true, notifyReporter = true, resolveRelated = false }
 * Applies the action and resolves the report in one transaction; notifications
 * go out after the commit. resolveRelated also closes the other unresolved
 * reports on the same target with the same outcome.
 */
const takeReportAction = async (id, actingAdminId, body, ctx = {}) => {
  const action = String(body.action || "").toUpperCase();
  const plan = REPORT_ACTIONS[action];
  if (!plan) throw badRequest(`action must be one of ${Object.keys(REPORT_ACTIONS).join(", ")}`, "INVALID_ACTION");
  const reason = String(body.reason || "").trim();
  if (!reason) throw badRequest("A reason is required", "REASON_REQUIRED");
  const { notes, notifyTarget = true, notifyReporter = true, resolveRelated = false } = body;

  const outcome = await prisma.$transaction(async (tx) => {
    const report = await loadReport(id, tx);
    if (RESOLVED_STATUSES.includes(report.status)) {
      throw conflict(`This report is already ${report.status}`, "ALREADY_RESOLVED");
    }
    const targetUserId = report.reportedUserId;
    if (plan.needsUser && !targetUserId) throw badRequest("This report has no user to act on", "NO_USER_TARGET");

    let accountChange = null;
    let contentChange = null;

    if (plan.user) {
      accountChange = await applyUserModeration(tx, {
        userId: targetUserId,
        adminId: actingAdminId,
        action: plan.user,
        reason,
        notes,
        details: { reportId: id },
        ...ctx,
      });
    } else if (action === "WARN_USER") {
      await logAdminAction(
        {
          adminId: actingAdminId,
          action: ADMIN_AUDIT_ACTIONS.USER_WARNED,
          targetUserId,
          targetType: ADMIN_AUDIT_TARGETS.USER,
          targetId: targetUserId,
          reason,
          details: { reportId: id, notes: notes || null },
          ...ctx,
        },
        tx
      );
    }

    if (plan.content) {
      contentChange = await applyContentAction(tx, report, plan.content, actingAdminId, reason);
      await logAdminAction(
        {
          adminId: actingAdminId,
          action: ADMIN_AUDIT_ACTIONS.CONTENT_HIDDEN,
          targetUserId,
          targetType: contentChange.type === "PROFILE" ? ADMIN_AUDIT_TARGETS.USER : contentChange.type,
          targetId: contentChange.id,
          reason,
          details: { reportId: id, previousStatus: contentChange.previous, newStatus: contentChange.status },
          ...ctx,
        },
        tx
      );
    }

    const newStatus = action === "DISMISS" ? "DISMISSED" : "ACTION_TAKEN";
    const resolution = {
      status: newStatus,
      actionTaken: plan.stored,
      resolution: reason,
      resolvedAt: new Date(),
      resolvedByAdminId: actingAdminId,
    };
    const updated = await tx.report.update({ where: { id }, data: resolution, include: reportInclude });

    let related = [];
    if (resolveRelated) {
      related = await tx.report.findMany({
        where: { id: { not: id }, status: { in: NEEDS_ATTENTION }, ...sameTargetWhere(report) },
        select: { id: true, reporterId: true },
      });
      if (related.length) {
        await tx.report.updateMany({ where: { id: { in: related.map((r) => r.id) } }, data: resolution });
      }
    }

    await logAdminAction(
      {
        adminId: actingAdminId,
        action: action === "DISMISS" ? ADMIN_AUDIT_ACTIONS.REPORT_DISMISSED : ADMIN_AUDIT_ACTIONS.REPORT_ACTION_TAKEN,
        targetType: ADMIN_AUDIT_TARGETS.REPORT,
        targetId: id,
        targetUserId,
        reason,
        details: {
          action,
          actionTaken: plan.stored,
          previousStatus: report.status,
          accountChange: accountChange ? { from: accountChange.previousStatus, to: accountChange.newStatus } : null,
          contentChange,
          relatedReportIds: related.map((r) => r.id),
          notes: notes || null,
        },
        ...ctx,
      },
      tx
    );

    return { report, updated, accountChange, contentChange, related, targetUserId };
  });

  // After commit: session revocation event, then notifications.
  if (outcome.accountChange) {
    await publishUserModerated(outcome.targetUserId, outcome.accountChange.newStatus, reason);
  }
  if (notifyTarget && outcome.targetUserId && action !== "DISMISS" && !outcome.accountChange) {
    // Account actions already notify through USER_MODERATED.
    const what =
      action === "WARN_USER"
        ? { title: "Account warning", message: `You received a warning from our moderation team. Reason: ${reason}`, type: "ACCOUNT_MODERATED" }
        : {
            title: "Content moderated",
            message: `Your ${outcome.contentChange.type.toLowerCase()} was ${plan.content === "REMOVED" ? "removed" : "hidden"} by moderation. Reason: ${reason}`,
            type: "CONTENT_MODERATED",
          };
    await notifyUser({ userId: outcome.targetUserId, ...what, email: true });
  }
  if (notifyReporter) {
    const reporterIds = [outcome.report.reporterId, ...outcome.related.map((r) => r.reporterId)];
    for (const reporterId of new Set(reporterIds)) {
      // Reporters learn the report was reviewed, not what happened to the other person.
      await notifyUser({
        userId: reporterId,
        title: "Your report was reviewed",
        message:
          action === "DISMISS"
            ? "We reviewed your report and found no violation of our guidelines."
            : "We reviewed your report and took action. Thanks for helping keep CollabDen safe.",
        type: "REPORT_RESOLVED",
      });
    }
  }

  return {
    report: mapReport(outcome.updated),
    accountChange: outcome.accountChange
      ? { userId: outcome.targetUserId, previousStatus: outcome.accountChange.previousStatus, newStatus: outcome.accountChange.newStatus }
      : null,
    contentChange: outcome.contentChange,
    relatedReportsResolved: outcome.related.length,
  };
};

/**
 * GET /admin/moderation/audit-logs
 * Filters: action (comma-separated exact), adminId, targetType, targetId, targetUserId, dateFrom, dateTo.
 */
const getModerationAuditLogs = async (filters = {}) => {
  const pageNum = Math.max(1, parseInt(filters.page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(filters.limit, 10) || 20));
  const actions = filters.action ? splitList(filters.action, MODERATION_AUDIT_ACTIONS) : [];
  const where = {
    OR: [{ action: { in: actions.length ? actions : MODERATION_AUDIT_ACTIONS } }, ...(actions.length ? [] : [{ targetType: ADMIN_AUDIT_TARGETS.REPORT }])],
  };
  if (filters.adminId) where.adminId = filters.adminId;
  if (filters.targetType) where.targetType = String(filters.targetType).toUpperCase();
  if (filters.targetId) where.targetId = filters.targetId;
  if (filters.targetUserId) where.targetUserId = filters.targetUserId;
  if (filters.dateFrom || filters.dateTo) {
    where.createdAt = {};
    if (filters.dateFrom) where.createdAt.gte = new Date(filters.dateFrom);
    if (filters.dateTo) where.createdAt.lte = new Date(filters.dateTo);
  }

  const [total, logs] = await Promise.all([
    prisma.adminAuditLog.count({ where }),
    prisma.adminAuditLog.findMany({
      where,
      orderBy: { createdAt: filters.sortOrder === "asc" ? "asc" : "desc" },
      skip: (pageNum - 1) * limitNum,
      take: limitNum,
      include: {
        admin: { select: { id: true, email: true, role: true } },
        targetUser: { select: { id: true, displayName: true, email: true } },
      },
    }),
  ]);

  return {
    auditLogs: logs.map((l) => ({ ...mapAudit(l), targetUser: l.targetUser })),
    availableActions: MODERATION_AUDIT_ACTIONS,
    pagination: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) },
  };
};

module.exports = {
  getReports,
  getReportsSummary,
  getReportById,
  getModerationAssignees,
  assignReport,
  updateReportStatus,
  takeReportAction,
  getModerationAuditLogs,
  REPORT_ACTIONS,
  REPORT_STATUSES,
  MODERATION_AUDIT_ACTIONS,
};
