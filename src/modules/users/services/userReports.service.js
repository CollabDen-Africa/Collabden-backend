const prisma = require("../../../config/prismaClient");
const { badRequest, notFound, conflict, forbidden } = require("../../../helpers/appError");
const { notifySafely } = require("../../notifications/services/notification.service");

const REPORT_CATEGORIES = ["SPAM", "HARASSMENT", "FRAUD", "COPYRIGHT", "OTHER"];
const REPORT_TARGET_TYPES = ["USER", "PROJECT", "AGREEMENT"];
const UNRESOLVED_STATUSES = ["OPEN", "REVIEWED"];

/**
 * Turn {targetType, targetId} into the report's columns. Checks the target exists,
 * the reporter is not reporting themselves, and (for agreements) that the
 * reporter can see the agreement.
 */
const resolveTarget = async (reporterId, targetType, targetId) => {
  const type = String(targetType || "").toUpperCase();
  if (!REPORT_TARGET_TYPES.includes(type)) {
    throw badRequest(`targetType must be one of ${REPORT_TARGET_TYPES.join(", ")}`, "INVALID_TARGET_TYPE");
  }
  if (!targetId) throw badRequest("targetId is required", "TARGET_REQUIRED");

  if (type === "USER") {
    if (targetId === reporterId) throw badRequest("You can't report yourself", "SELF_REPORT");
    const user = await prisma.userProfile.findUnique({ where: { id: targetId }, select: { id: true, accountStatus: true } });
    if (!user || user.accountStatus === "DELETED") throw notFound("User not found", "USER_NOT_FOUND");
    return { columns: { reportedUserId: targetId }, where: { reportedUserId: targetId, projectId: null, agreementId: null } };
  }

  if (type === "PROJECT") {
    const project = await prisma.project.findUnique({ where: { id: targetId }, select: { id: true, ownerId: true, isDeleted: true } });
    if (!project || project.isDeleted) throw notFound("Project not found", "PROJECT_NOT_FOUND");
    if (project.ownerId === reporterId) throw badRequest("You can't report your own project", "SELF_REPORT");
    return {
      columns: { projectId: targetId, reportedUserId: project.ownerId },
      where: { projectId: targetId, agreementId: null },
    };
  }

  const agreement = await prisma.legalAgreement.findUnique({
    where: { id: targetId },
    select: {
      id: true,
      projectId: true,
      project: {
        select: {
          ownerId: true,
          collaborators: { where: { userId: reporterId, isActive: true }, select: { id: true } },
        },
      },
      signatures: { where: { userId: reporterId }, select: { id: true } },
    },
  });
  if (!agreement) throw notFound("Agreement not found", "AGREEMENT_NOT_FOUND");
  if (agreement.project.ownerId === reporterId) throw badRequest("You can't report your own agreement", "SELF_REPORT");
  const canSee = agreement.project.collaborators.length > 0 || agreement.signatures.length > 0;
  if (!canSee) throw forbidden("You can only report agreements you are part of", "NOT_A_PARTY");
  return {
    columns: { agreementId: targetId, projectId: agreement.projectId, reportedUserId: agreement.project.ownerId },
    where: { agreementId: targetId },
  };
};

/**
 * File a report. One unresolved report per reporter per target: a second one
 * answers 409 DUPLICATE_REPORT with the existing report id.
 * The reported user is never told who filed it.
 */
const createReport = async (reporterId, { targetType, targetId, category = "OTHER", reason, description }) => {
  const cat = String(category || "OTHER").toUpperCase();
  if (!REPORT_CATEGORIES.includes(cat)) {
    throw badRequest(`category must be one of ${REPORT_CATEGORIES.join(", ")}`, "INVALID_CATEGORY");
  }
  const text = String(reason || "").trim();
  if (!text) throw badRequest("A reason must be provided", "REASON_REQUIRED");

  const target = await resolveTarget(reporterId, targetType, targetId);

  const existing = await prisma.report.findFirst({
    where: { reporterId, status: { in: UNRESOLVED_STATUSES }, ...target.where },
    select: { id: true },
  });
  if (existing) {
    throw conflict("You already have an open report for this. Our team is reviewing it.", "DUPLICATE_REPORT", {
      reportId: existing.id,
    });
  }

  const report = await prisma.report.create({
    data: {
      reporterId,
      ...target.columns,
      category: cat,
      reason: text,
      description: description ? String(description).trim() : null,
      status: "OPEN",
    },
    select: { id: true, category: true, reason: true, description: true, status: true, createdAt: true },
  });

  await notifySafely({
    userId: reporterId,
    title: "Report received",
    message: "Thanks for letting us know. Our moderation team will review your report.",
    type: "REPORT_RECEIVED",
  });

  return { ...report, targetType: String(targetType).toUpperCase(), targetId };
};

/** The reporter's own reports (status and outcome only). */
const listMyReports = async (reporterId, { page = 1, limit = 20 } = {}) => {
  const take = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const where = { reporterId };
  const [total, rows] = await Promise.all([
    prisma.report.count({ where }),
    prisma.report.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (pageNum - 1) * take,
      take,
      select: {
        id: true,
        category: true,
        reason: true,
        status: true,
        resolvedAt: true,
        createdAt: true,
        reportedUserId: true,
        projectId: true,
        agreementId: true,
        reportedUser: { select: { id: true, displayName: true } },
        project: { select: { id: true, name: true } },
      },
    }),
  ]);
  return {
    reports: rows.map(({ reportedUserId, projectId, agreementId, ...r }) => ({
      ...r,
      targetType: agreementId ? "AGREEMENT" : projectId ? "PROJECT" : "USER",
      targetId: agreementId || projectId || reportedUserId,
    })),
    total,
    page: pageNum,
    limit: take,
    totalPages: Math.ceil(total / take),
  };
};

module.exports = { createReport, listMyReports, REPORT_CATEGORIES, REPORT_TARGET_TYPES };
