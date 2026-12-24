const prisma = require("../../../config/prismaClient");
const { badRequest, notFound } = require("../../../helpers/appError");
const { partyRoleOf, canPartyReadMessage } = require("../../../helpers/disputeRules");
const { buildEvidenceList, uploadEvidenceFile } = require("./disputeEvidence.service");

/**
 * User side of disputes: the complainant (reporter) and respondent (reported
 * user) can read their dispute, the admin messages addressed to them, answer
 * evidence requests and message the admin team. Internal admin notes and
 * messages are never returned here.
 */

const PERSON_SELECT = { id: true, displayName: true, firstName: true, lastName: true, avatarUrl: true };

const loadPartyDispute = async (disputeId, userId) => {
  const dispute = await prisma.dispute.findUnique({ where: { id: disputeId } });
  const role = partyRoleOf(dispute, userId);
  // Same 404 for missing and not-yours, so dispute ids can't be probed.
  if (!dispute || !role) throw notFound("Dispute not found", "DISPUTE_NOT_FOUND");
  return { dispute, role };
};

const visibleMessageWhere = (disputeId, role, userId) => ({
  disputeId,
  isInternal: false,
  OR: [{ senderUserId: userId }, { senderAdminId: { not: null }, recipient: { in: ["BOTH", role] } }],
});

const mapUserMessage = (m, userId) => ({
  id: m.id,
  message: m.message,
  attachments: m.attachments,
  createdAt: m.createdAt,
  senderType: m.senderAdminId ? "ADMIN" : "USER",
  // Admins are shown as the support team, never by email.
  senderName: m.senderAdminId ? "CollabDen Disputes Team" : m.senderUser?.displayName || "You",
  isMine: m.senderUserId === userId,
  recipient: m.recipient,
});

/** Disputes where the user is the complainant or respondent. */
const listMyDisputes = async (userId, query = {}) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(query.limit) || 10));
  const where = { OR: [{ reporterId: userId }, { reportedUserId: userId }] };
  if (query.status) where.status = String(query.status).toUpperCase();

  const [total, disputes] = await Promise.all([
    prisma.dispute.count({ where }),
    prisma.dispute.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        reporterId: true,
        reportedUserId: true,
        category: true,
        reason: true,
        status: true,
        amount: true,
        projectId: true,
        milestoneId: true,
        createdAt: true,
        updatedAt: true,
        project: { select: { id: true, name: true } },
        evidenceRequests: { where: { requestedFrom: userId, status: "PENDING" }, select: { id: true } },
      },
    }),
  ]);

  return {
    disputes: disputes.map(({ evidenceRequests, ...d }) => ({
      ...d,
      amount: d.amount === null ? null : Number(d.amount),
      myRole: partyRoleOf(d, userId),
      pendingEvidenceRequests: evidenceRequests.length,
    })),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
};

/** One dispute, as its complainant or respondent sees it. */
const getMyDispute = async (disputeId, userId) => {
  const { role } = await loadPartyDispute(disputeId, userId);

  const dispute = await prisma.dispute.findUnique({
    where: { id: disputeId },
    include: {
      reporter: { select: PERSON_SELECT },
      reportedUser: { select: PERSON_SELECT },
      project: { select: { id: true, name: true } },
      milestone: { select: { id: true, title: true, amount: true, status: true } },
      evidenceRequests: {
        where: { requestedFrom: userId },
        orderBy: { createdAt: "desc" },
        include: { evidence: { select: { id: true } } },
      },
      submittedEvidence: {
        where: { submittedByUserId: userId },
        orderBy: { createdAt: "asc" },
        include: { submittedByUser: { select: PERSON_SELECT } },
      },
      decision: { select: { outcome: true, resolutionSummary: true, resolvedAt: true } },
    },
  });

  const messages = await prisma.disputeMessage.findMany({
    where: visibleMessageWhere(disputeId, role, userId),
    orderBy: { createdAt: "asc" },
    include: { senderUser: { select: { displayName: true } } },
  });

  const { submittedEvidence, evidenceRequests, ...rest } = dispute;
  // Initial evidence belongs to the complainant; only they see it.
  const evidenceSource = role === "COMPLAINANT" ? rest : { ...rest, evidence: [] };

  return {
    id: rest.id,
    category: rest.category,
    reason: rest.reason,
    description: rest.description,
    status: rest.status,
    amount: rest.amount === null ? null : Number(rest.amount),
    currency: "NGN",
    myRole: role,
    complainant: rest.reporter,
    respondent: rest.reportedUser,
    project: rest.project,
    milestone: rest.milestone ? { ...rest.milestone, amount: Number(rest.milestone.amount) } : null,
    createdAt: rest.createdAt,
    resolvedAt: rest.resolvedAt,
    decision: rest.decision
      ? { outcome: rest.decision.outcome, resolutionSummary: rest.decision.resolutionSummary, resolvedAt: rest.decision.resolvedAt }
      : null,
    evidenceRequests: evidenceRequests.map((r) => ({
      id: r.id,
      description: r.requestDetails,
      deadline: r.dueDate,
      status: r.status,
      responseNote: r.responseNote,
      submittedCount: r.evidence.length,
      createdAt: r.createdAt,
    })),
    evidence: await buildEvidenceList(evidenceSource, submittedEvidence),
    messages: messages.filter((m) => canPartyReadMessage(m, role, userId)).map((m) => mapUserMessage(m, userId)),
  };
};

const getMyDisputeMessages = async (disputeId, userId, query = {}) => {
  const { role } = await loadPartyDispute(disputeId, userId);
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
  const where = visibleMessageWhere(disputeId, role, userId);

  const [total, messages] = await Promise.all([
    prisma.disputeMessage.count({ where }),
    prisma.disputeMessage.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: "asc" },
      include: { senderUser: { select: { displayName: true } } },
    }),
  ]);

  return { messages: messages.map((m) => mapUserMessage(m, userId)), total, page, limit, totalPages: Math.ceil(total / limit) };
};

/** A party messages the admin team. Recipient is ADMIN; the other party never sees it. */
const sendMyDisputeMessage = async (disputeId, userId, { message }) => {
  const { dispute, role } = await loadPartyDispute(disputeId, userId);
  if (dispute.status === "CLOSED") throw badRequest("This dispute is closed", "DISPUTE_CLOSED");

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.disputeMessage.create({
      data: { disputeId, senderUserId: userId, message, recipient: "ADMIN" },
      include: { senderUser: { select: { displayName: true } } },
    });
    await tx.disputeAuditLog.create({
      data: { disputeId, userId, action: "USER_MESSAGE_SENT", details: { messageId: row.id, partyRole: role } },
    });
    return row;
  });

  return mapUserMessage(created, userId);
};

/**
 * Submit evidence: a file (multipart field "file") or a link ({ url }).
 * With requestId, it answers that evidence request (which must be addressed to
 * this user); the request becomes SUBMITTED, and once no request on the
 * dispute is pending, an AWAITING_RESPONSE dispute moves back to UNDER_REVIEW.
 */
const submitEvidence = async (disputeId, userId, { requestId, title, description, url, note }, file) => {
  const { dispute, role } = await loadPartyDispute(disputeId, userId);
  if (dispute.isFinalized || ["RESOLVED", "CLOSED"].includes(dispute.status)) {
    throw badRequest("Evidence can't be added to a resolved or closed dispute", "DISPUTE_CLOSED");
  }

  let request = null;
  if (requestId) {
    request = await prisma.disputeEvidenceRequest.findFirst({ where: { id: requestId, disputeId, requestedFrom: userId } });
    if (!request) throw notFound("Evidence request not found", "EVIDENCE_REQUEST_NOT_FOUND");
  }

  let evidenceData;
  if (file) {
    const stored = await uploadEvidenceFile(disputeId, userId, file);
    evidenceData = { type: "FILE", ...stored };
  } else if (url) {
    if (!/^https?:\/\//i.test(url)) throw badRequest("url must start with http:// or https://", "INVALID_URL");
    evidenceData = { type: "LINK", url };
  } else if (!note) {
    throw badRequest("Attach a file, give a url, or write a note", "EVIDENCE_REQUIRED");
  }

  const result = await prisma.$transaction(async (tx) => {
    const evidence = evidenceData
      ? await tx.disputeEvidence.create({
          data: {
            disputeId,
            requestId: request?.id || null,
            submittedByUserId: userId,
            title: title || evidenceData.fileName || null,
            description: description || null,
            ...evidenceData,
          },
        })
      : null;

    let statusChanged = null;
    if (request) {
      await tx.disputeEvidenceRequest.update({
        where: { id: request.id },
        data: {
          status: "SUBMITTED",
          ...(note ? { responseNote: note } : {}),
          ...(evidence ? { submittedFiles: [...(Array.isArray(request.submittedFiles) ? request.submittedFiles : []), evidence.id] } : {}),
        },
      });
      const stillPending = await tx.disputeEvidenceRequest.count({ where: { disputeId, status: "PENDING" } });
      if (stillPending === 0 && dispute.status === "AWAITING_RESPONSE") {
        await tx.dispute.update({ where: { id: disputeId }, data: { status: "UNDER_REVIEW" } });
        statusChanged = { previousStatus: "AWAITING_RESPONSE", newStatus: "UNDER_REVIEW" };
      }
    }

    await tx.disputeAuditLog.create({
      data: {
        disputeId,
        userId,
        action: "EVIDENCE_SUBMITTED",
        previousStatus: statusChanged?.previousStatus || null,
        newStatus: statusChanged?.newStatus || null,
        details: { evidenceId: evidence?.id || null, requestId: request?.id || null, partyRole: role, type: evidence?.type || "NOTE" },
      },
    });

    return { evidence, statusChanged };
  });

  return {
    evidence: result.evidence,
    requestStatus: request ? "SUBMITTED" : null,
    disputeStatus: result.statusChanged?.newStatus || dispute.status,
  };
};

module.exports = { listMyDisputes, getMyDispute, getMyDisputeMessages, sendMyDisputeMessage, submitEvidence };
