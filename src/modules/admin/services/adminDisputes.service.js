const prisma = require("../../../config/prismaClient");
const { badRequest, notFound, conflict } = require("../../../helpers/appError");
const { ADMIN_AUDIT_TARGETS, logAdminAction } = require("../../../helpers/adminAudit");
const {
  checkDisputeTransition,
  DECISION_OUTCOMES,
  PARTY_RECIPIENTS,
  planMilestoneDecision,
} = require("../../../helpers/disputeRules");
const { notifyUser, notifyUsers } = require("../../../helpers/userNotify");
const { buildEvidenceList } = require("../../disputes/services/disputeEvidence.service");
const {
  assertRecipientsVerified,
  creditMilestoneCollaboratorsTx,
  completeEscrowIfSettled,
} = require("../../escrow/services/escrowRelease.service");
const { creditWalletTx } = require("../../payments/services/wallet.service");
const flutterwaveService = require("../../payments/services/flutterwave.service");
const { ADMIN_PERMISSIONS } = require("../../../config/constants");

// ─── Shapes ─────────────────────────────────────────────────────────────────

const PERSON_SELECT = {
  id: true,
  displayName: true,
  firstName: true,
  lastName: true,
  email: true,
  avatarUrl: true,
};

const ADMIN_SELECT = { id: true, email: true, role: true };

const personName = (user) =>
  user ? user.displayName || [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email : null;

const toNumber = (value) => (value === null || value === undefined ? null : Number(value));

/**
 * Dispute audit action codes, and how the frontend groups them (actionType)
 * and describes them.
 */
const DISPUTE_AUDIT_ACTIONS = {
  DISPUTE_OPENED: { types: ["CREATED"], describe: () => "Dispute opened" },
  ADMIN_ASSIGNED: { types: ["ASSIGNMENT"], describe: (d) => `Assigned to ${d.newAssigneeEmail || "an admin"}` },
  ADMIN_UNASSIGNED: { types: ["ASSIGNMENT"], describe: () => "Unassigned" },
  STATUS_CHANGED: { types: ["STATUS"], describe: (d, log) => `Status changed from ${log.previousStatus || d.previousStatus} to ${log.newStatus || d.newStatus}` },
  NOTE_ADDED: { types: ["NOTE"], describe: () => "Internal note added" },
  DISPUTE_MESSAGE_SENT: { types: ["MESSAGE"], describe: (d) => `Message sent to ${String(d.recipient || "BOTH").toLowerCase()}` },
  INTERNAL_NOTE_MESSAGE_ADDED: { types: ["MESSAGE", "NOTE"], describe: () => "Internal message added" },
  USER_MESSAGE_SENT: { types: ["MESSAGE"], describe: (d) => `Message from the ${String(d.partyRole || "party").toLowerCase()}` },
  EVIDENCE_REQUESTED: { types: ["EVIDENCE"], describe: (d) => `Evidence requested from ${String(d.requestedFrom || "a party").toLowerCase()}` },
  EVIDENCE_SUBMITTED: { types: ["EVIDENCE"], describe: (d) => `Evidence submitted by the ${String(d.partyRole || "party").toLowerCase()}` },
  DECISION_RECORDED: {
    types: ["DECISION"],
    describe: (d) => `Decision recorded: ${d.outcome || "outcome"}`,
  },
};

const mapAuditLog = (log) => {
  const details = log.details || {};
  const meta = DISPUTE_AUDIT_ACTIONS[log.action];
  const types = meta ? [...meta.types] : ["OTHER"];
  if (log.action === "DECISION_RECORDED" && (details.totalPayout > 0 || details.refund > 0)) types.push("PAYMENT");
  return {
    id: log.id,
    action: log.action,
    actionType: types,
    description: meta ? meta.describe(details, log) : log.action,
    reason: log.reason ?? details.reason ?? null,
    previousStatus: log.previousStatus,
    newStatus: log.newStatus,
    details,
    adminId: log.adminId,
    adminName: log.admin?.email ?? null,
    adminRole: log.admin?.role ?? null,
    userId: log.userId,
    userName: personName(log.user),
    createdAt: log.createdAt,
  };
};

const mapNote = (note) => ({
  id: note.id,
  adminId: note.adminId,
  adminName: note.admin?.email ?? null,
  adminRole: note.admin?.role ?? null,
  content: note.content,
  createdAt: note.createdAt,
  admin: note.admin,
});

const mapMessage = (m) => ({
  ...m,
  senderType: m.senderAdminId ? "ADMIN" : "USER",
  senderName: m.senderAdmin?.email ?? personName(m.senderUser),
});

const mapEvidenceRequest = (r) => ({
  ...r,
  requestedFromRole: r.partyRole,
  description: r.requestDetails,
  deadline: r.dueDate,
});

const mapDecision = (decision) =>
  decision
    ? {
        ...decision,
        favoredParty: decision.outcome,
        clientRefundAmount: toNumber(decision.clientRefundAmount),
        collaboratorPayoutAmount: toNumber(decision.collaboratorPayoutAmount),
      }
    : null;

// ─── Internals ──────────────────────────────────────────────────────────────

const getDisputeOr404 = async (id, client = prisma, args = {}) => {
  const dispute = await client.dispute.findUnique({ where: { id }, ...args });
  if (!dispute) throw notFound("Dispute not found", "DISPUTE_NOT_FOUND");
  return dispute;
};

/** Write the dispute audit row and the matching AdminAuditLog row. */
const logDisputeAction = async (
  tx,
  { disputeId, adminId, userId = null, action, adminAction, previousStatus = null, newStatus = null, reason = null, details = {}, ctx = {} }
) => {
  await tx.disputeAuditLog.create({
    data: { disputeId, adminId, userId, action, previousStatus, newStatus, reason, details },
  });
  if (adminId && adminAction) {
    await logAdminAction(
      {
        adminId,
        action: adminAction,
        targetType: ADMIN_AUDIT_TARGETS.DISPUTE,
        targetId: disputeId,
        targetUserId: userId,
        reason,
        details: { disputeId, ...details },
        ipAddress: ctx.ipAddress,
        userAgent: ctx.userAgent,
      },
      tx
    );
  }
};

/** User ids of the parties an admin message or request is addressed to. */
const partyIds = (dispute, recipient) => {
  if (recipient === "COMPLAINANT") return [dispute.reporterId];
  if (recipient === "RESPONDENT") return [dispute.reportedUserId].filter(Boolean);
  return [dispute.reporterId, dispute.reportedUserId].filter(Boolean);
};

const shortId = (id) => `#${id.slice(-6)}`;

// ─── List ───────────────────────────────────────────────────────────────────

const NEEDS_ATTENTION_STATUSES = ["OPEN", "UNDER_REVIEW", "AWAITING_RESPONSE"];

/**
 * Retrieve disputes with pagination, search, filtering, and stats summary.
 * assignedAdminId: an admin id, "unassigned", or "me" (the requesting admin).
 */
const getDisputes = async (filters = {}, viewerAdminId = null) => {
  const {
    search,
    status,
    category,
    dateStart,
    dateEnd,
    assignedAdminId,
    sortBy = "createdAt",
    sortOrder = "desc",
  } = filters;
  const page = Math.max(1, Number(filters.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(filters.limit) || 10));

  const where = {};

  if (status && status !== "All") where.status = String(status).toUpperCase();
  if (category && category !== "All") where.category = String(category).toUpperCase();

  if (assignedAdminId) {
    if (assignedAdminId === "unassigned") where.assignedAdminId = null;
    else if (assignedAdminId === "me") where.assignedAdminId = viewerAdminId;
    else where.assignedAdminId = assignedAdminId;
  }

  if (dateStart || dateEnd) {
    where.createdAt = {};
    if (dateStart) where.createdAt.gte = new Date(dateStart);
    if (dateEnd) where.createdAt.lte = new Date(dateEnd);
  }

  // Search: dispute id, transaction id, reason/description, either party's
  // name or email, project name, milestone title.
  if (search) {
    const contains = { contains: search, mode: "insensitive" };
    const personMatch = [
      { displayName: contains },
      { email: contains },
      { firstName: contains },
      { lastName: contains },
    ];
    where.OR = [
      { id: contains },
      { transactionId: contains },
      { reason: contains },
      { description: contains },
      ...personMatch.map((m) => ({ reporter: m })),
      ...personMatch.map((m) => ({ reportedUser: m })),
      { project: { name: contains } },
      { milestone: { title: contains } },
    ];
  }

  const allowedSortFields = ["createdAt", "status", "reason", "category", "amount"];
  const sortField = allowedSortFields.includes(sortBy) ? sortBy : "createdAt";
  const direction = String(sortOrder).toLowerCase() === "asc" ? "asc" : "desc";

  const [total, disputes, statusGroups, categoryGroups, unassigned, assignedToMe] = await Promise.all([
    prisma.dispute.count({ where }),
    prisma.dispute.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { [sortField]: direction },
      include: {
        reporter: { select: PERSON_SELECT },
        reportedUser: { select: PERSON_SELECT },
        project: { select: { id: true, name: true, genre: true, status: true } },
        milestone: { select: { id: true, title: true, amount: true, status: true } },
        assignedAdmin: { select: ADMIN_SELECT },
        decision: { select: { id: true, resolutionSummary: true, outcome: true, resolvedAt: true } },
        _count: {
          select: { adminNotes: true, messages: true, evidenceRequests: true, auditLogs: true, submittedEvidence: true },
        },
      },
    }),
    prisma.dispute.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.dispute.groupBy({ by: ["category"], _count: { _all: true } }),
    prisma.dispute.count({ where: { assignedAdminId: null, status: { in: NEEDS_ATTENTION_STATUSES } } }),
    viewerAdminId
      ? prisma.dispute.count({ where: { assignedAdminId: viewerAdminId, status: { in: NEEDS_ATTENTION_STATUSES } } })
      : 0,
  ]);

  const byStatus = Object.fromEntries(statusGroups.map((g) => [g.status, g._count._all]));
  const byCategory = Object.fromEntries(categoryGroups.map((g) => [g.category, g._count._all]));
  const statsTotal = statusGroups.reduce((sum, g) => sum + g._count._all, 0);

  return {
    disputes: disputes.map((d) => ({
      ...d,
      amount: toNumber(d.amount ?? d.milestone?.amount),
      milestone: d.milestone ? { ...d.milestone, amount: toNumber(d.milestone.amount) } : null,
    })),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
    stats: {
      totalDisputes: statsTotal,
      needsAttention: NEEDS_ATTENTION_STATUSES.reduce((sum, s) => sum + (byStatus[s] || 0), 0),
      unassigned,
      assignedToMe,
      byStatus: {
        open: byStatus.OPEN || 0,
        underReview: byStatus.UNDER_REVIEW || 0,
        awaitingResponse: byStatus.AWAITING_RESPONSE || 0,
        resolved: byStatus.RESOLVED || 0,
        closed: byStatus.CLOSED || 0,
      },
      byCategory: {
        payment: byCategory.PAYMENT || 0,
        escrowMilestone: byCategory.ESCROW_MILESTONE || 0,
        agreementRelated: byCategory.AGREEMENT_RELATED || 0,
        projectCollaboration: byCategory.PROJECT_COLLABORATION || 0,
        userConduct: byCategory.USER_CONDUCT || 0,
      },
    },
  };
};

// ─── Detail ─────────────────────────────────────────────────────────────────

/**
 * Full dispute detail for the admin page. See the frontend update document
 * for the field list; every name the frontend reads is present.
 */
const getDisputeById = async (id) => {
  const dispute = await getDisputeOr404(id, prisma, {
    include: {
      reporter: { select: { ...PERSON_SELECT, tier: true, isVerified: true, identityVerified: true } },
      reportedUser: { select: { ...PERSON_SELECT, tier: true, isVerified: true, identityVerified: true } },
      assignedAdmin: { select: ADMIN_SELECT },
      milestone: {
        include: {
          collaborators: { include: { user: { select: PERSON_SELECT } } },
          escrow: {
            select: {
              id: true,
              status: true,
              totalAmount: true,
              fundedAmount: true,
              releasedAmount: true,
              refundedAmount: true,
              projectId: true,
            },
          },
        },
      },
      project: {
        select: {
          id: true,
          name: true,
          description: true,
          genre: true,
          status: true,
          startDate: true,
          endDate: true,
          owner: { select: { id: true, displayName: true, email: true } },
          collaborators: {
            where: { isActive: true },
            select: { id: true, role: true, user: { select: { id: true, displayName: true, email: true } } },
          },
          escrow: {
            include: {
              milestones: true,
              allocations: true,
              activities: { orderBy: { createdAt: "desc" }, take: 10 },
            },
          },
          agreements: {
            select: {
              id: true,
              title: true,
              status: true,
              fileUrl: true,
              createdAt: true,
              signatures: { select: { id: true, userId: true, legalName: true, signedAt: true } },
            },
          },
          activities: { orderBy: { createdAt: "desc" }, take: 20 },
        },
      },
      adminNotes: { orderBy: { createdAt: "desc" }, include: { admin: { select: ADMIN_SELECT } } },
      messages: {
        orderBy: { createdAt: "asc" },
        include: {
          senderAdmin: { select: ADMIN_SELECT },
          senderUser: { select: { id: true, displayName: true, email: true, avatarUrl: true } },
        },
      },
      evidenceRequests: {
        orderBy: { createdAt: "desc" },
        include: {
          admin: { select: ADMIN_SELECT },
          targetUser: { select: { id: true, displayName: true, email: true } },
        },
      },
      submittedEvidence: {
        orderBy: { createdAt: "asc" },
        include: {
          submittedByUser: { select: PERSON_SELECT },
          submittedByAdmin: { select: { id: true, email: true } },
        },
      },
      decision: { include: { admin: { select: ADMIN_SELECT } } },
      auditLogs: {
        orderBy: { createdAt: "desc" },
        take: 50,
        include: {
          admin: { select: ADMIN_SELECT },
          user: { select: { id: true, displayName: true, email: true } },
        },
      },
      _count: { select: { auditLogs: true } },
    },
  });

  // The transaction the dispute is about, matched exactly by reference or id.
  const transaction = dispute.transactionId
    ? await prisma.transaction.findFirst({
        where: { OR: [{ reference: dispute.transactionId }, { id: dispute.transactionId }] },
        select: {
          id: true,
          reference: true,
          type: true,
          status: true,
          amount: true,
          currency: true,
          userId: true,
          projectId: true,
          escrowId: true,
          milestoneId: true,
          createdAt: true,
        },
      })
    : null;

  const userIds = [dispute.reporterId, dispute.reportedUserId].filter(Boolean);
  const paymentRecords = await prisma.paymentRecord.findMany({
    where: {
      OR: [
        { userId: { in: userIds } },
        ...(dispute.transactionId ? [{ txRef: dispute.transactionId }, { flwRef: dispute.transactionId }] : []),
      ],
    },
    take: 20,
    orderBy: { createdAt: "desc" },
    select: { id: true, userId: true, txRef: true, flwRef: true, amount: true, currency: true, status: true, type: true, createdAt: true },
  });

  const milestone = dispute.milestone;
  const milestoneTotal = milestone ? Number(milestone.amount) * Math.max(milestone.collaborators.length, 1) : null;
  const escrow = milestone?.escrow || null;

  const { adminNotes, submittedEvidence, auditLogs, _count, ...rest } = dispute;

  return {
    ...rest,
    amount: toNumber(dispute.amount) ?? milestoneTotal ?? toNumber(transaction?.amount),
    currency: "NGN",
    projectId: dispute.projectId,
    milestoneId: dispute.milestoneId,
    transactionId: dispute.transactionId,
    transaction: transaction ? { ...transaction, amount: Number(transaction.amount) } : null,
    milestone: milestone
      ? {
          id: milestone.id,
          title: milestone.title,
          description: milestone.description,
          status: milestone.status,
          amount: Number(milestone.amount),
          collaboratorCount: milestone.collaborators.length,
          totalAmount: milestoneTotal,
          dueDate: milestone.dueDate,
          submittedAt: milestone.submittedAt,
          disputeReason: milestone.disputeReason,
          disputeResolution: milestone.disputeResolution,
          evidence: milestone.evidence,
          collaborators: milestone.collaborators.map((mc) => ({
            userId: mc.userId,
            name: personName(mc.user),
            email: mc.user?.email,
            paymentReference: mc.paymentReference,
            releasedAt: mc.releasedAt,
          })),
          escrow: escrow
            ? {
                ...escrow,
                heldAmount:
                  Number(escrow.fundedAmount) - Number(escrow.releasedAmount) - Number(escrow.refundedAmount),
              }
            : null,
        }
      : null,
    complainant: dispute.reporter,
    respondent: dispute.reportedUser,
    notes: adminNotes.map(mapNote),
    adminNotes: adminNotes.map(mapNote),
    messages: dispute.messages.map(mapMessage),
    evidenceRequests: dispute.evidenceRequests.map(mapEvidenceRequest),
    evidence: await buildEvidenceList(dispute, submittedEvidence),
    decision: mapDecision(dispute.decision),
    auditLogs: auditLogs.map(mapAuditLog),
    auditLogsTotal: _count.auditLogs,
    investigationData: {
      paymentRecords,
      escrow: dispute.project?.escrow || null,
      agreements: dispute.project?.agreements || [],
      projectActivities: dispute.project?.activities || [],
    },
  };
};

// ─── Assignees ──────────────────────────────────────────────────────────────

/**
 * Active admins for the assign dropdown, with whether each can manage disputes.
 */
const getDisputeAssignees = async () => {
  const [admins, roleConfigs] = await Promise.all([
    prisma.adminUser.findMany({
      where: { accountStatus: "ACTIVE" },
      select: ADMIN_SELECT,
      orderBy: { email: "asc" },
    }),
    prisma.adminRoleConfig.findMany({ select: { role: true, permissions: true } }),
  ]);
  const managers = new Set(
    roleConfigs.filter((c) => c.permissions.includes(ADMIN_PERMISSIONS.DISPUTES_MANAGE)).map((c) => c.role)
  );
  return admins.map((a) => ({ ...a, canManageDisputes: a.role === "SUPER_ADMIN" || managers.has(a.role) }));
};

// ─── Actions ────────────────────────────────────────────────────────────────

/**
 * Assign or reassign a dispute to an administrator (null unassigns).
 */
const assignDispute = async (adminId, disputeId, targetAdminId, ctx = {}) => {
  const dispute = await getDisputeOr404(disputeId, prisma, { include: { assignedAdmin: { select: ADMIN_SELECT } } });

  let targetAdmin = null;
  if (targetAdminId) {
    targetAdmin = await prisma.adminUser.findUnique({ where: { id: targetAdminId }, select: { ...ADMIN_SELECT, accountStatus: true } });
    if (!targetAdmin) throw notFound("Target administrator not found", "ADMIN_NOT_FOUND");
    if (targetAdmin.accountStatus !== "ACTIVE") throw badRequest("That administrator is not active", "ADMIN_INACTIVE");
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.dispute.update({
      where: { id: disputeId },
      data: { assignedAdminId: targetAdminId || null },
      include: { assignedAdmin: { select: ADMIN_SELECT } },
    });
    await logDisputeAction(tx, {
      disputeId,
      adminId,
      action: targetAdminId ? "ADMIN_ASSIGNED" : "ADMIN_UNASSIGNED",
      adminAction: targetAdminId ? "DISPUTE_ASSIGNED" : "DISPUTE_UNASSIGNED",
      details: {
        assignedAdminId: targetAdminId || null,
        previousAssignedAdminId: dispute.assignedAdminId,
        newAssigneeEmail: targetAdmin?.email || null,
        previousAssigneeEmail: dispute.assignedAdmin?.email || null,
      },
      ctx,
    });
    return updated;
  });
};

/**
 * Change a dispute's status with a reason. Invalid transitions are rejected
 * with 409; RESOLVED is reached only through a decision.
 */
const updateDisputeStatus = async (adminId, disputeId, { status, reason } = {}, ctx = {}) => {
  const dispute = await getDisputeOr404(disputeId, prisma, { include: { decision: { select: { id: true } } } });

  const problem = checkDisputeTransition(dispute.status, status, { hasDecision: Boolean(dispute.decision) });
  if (problem) {
    if (problem.code === "INVALID_STATUS") throw badRequest(problem.message, problem.code);
    throw conflict(problem.message, problem.code);
  }

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.dispute.update({
      where: { id: disputeId },
      data: { status },
      include: {
        reporter: { select: { id: true, displayName: true, email: true } },
        reportedUser: { select: { id: true, displayName: true, email: true } },
      },
    });
    await logDisputeAction(tx, {
      disputeId,
      adminId,
      action: "STATUS_CHANGED",
      adminAction: "DISPUTE_STATUS_UPDATED",
      previousStatus: dispute.status,
      newStatus: status,
      reason: reason || null,
      details: { previousStatus: dispute.status, newStatus: status, reason: reason || null },
      ctx,
    });
    return result;
  });

  await notifyUsers([dispute.reporterId, dispute.reportedUserId], {
    title: "Dispute status updated",
    message: `The status of dispute ${shortId(disputeId)} is now ${status.replace(/_/g, " ").toLowerCase()}.`,
    type: "DISPUTE_STATUS_CHANGED",
    link: `/disputes/${disputeId}`,
  });

  return updated;
};

/**
 * Add an internal note. Returns { id, adminName, adminRole, content, createdAt }.
 */
const addDisputeNote = async (adminId, disputeId, content, ctx = {}) => {
  await getDisputeOr404(disputeId);

  const note = await prisma.$transaction(async (tx) => {
    const created = await tx.adminNote.create({
      data: { adminId, targetDisputeId: disputeId, content },
      include: { admin: { select: ADMIN_SELECT } },
    });
    await logDisputeAction(tx, {
      disputeId,
      adminId,
      action: "NOTE_ADDED",
      adminAction: "DISPUTE_NOTE_ADDED",
      details: { noteId: created.id, snippet: content.slice(0, 50) },
      ctx,
    });
    return created;
  });

  return mapNote(note);
};

const getDisputeNotes = async (disputeId, query = {}) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 10));
  await getDisputeOr404(disputeId);

  const where = { targetDisputeId: disputeId };
  const [total, notes] = await Promise.all([
    prisma.adminNote.count({ where }),
    prisma.adminNote.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: "desc" },
      include: { admin: { select: ADMIN_SELECT } },
    }),
  ]);

  return { notes: notes.map(mapNote), total, page, limit, totalPages: Math.ceil(total / limit) };
};

/**
 * Send a message on a dispute. recipient: COMPLAINANT | RESPONDENT | BOTH.
 * Only the addressed party is notified and can read it on the user side.
 * Internal messages are admin-only and notify no one.
 */
const sendDisputeMessage = async (adminId, disputeId, { message, recipient = "BOTH", attachments = [], isInternal = false }, ctx = {}) => {
  const dispute = await getDisputeOr404(disputeId);

  if (!isInternal) {
    if (!PARTY_RECIPIENTS.includes(recipient)) {
      throw badRequest(`recipient must be one of ${PARTY_RECIPIENTS.join(", ")}`, "INVALID_RECIPIENT");
    }
    if (recipient === "RESPONDENT" && !dispute.reportedUserId) {
      throw badRequest("This dispute has no respondent", "NO_RESPONDENT");
    }
  }

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.disputeMessage.create({
      data: {
        disputeId,
        senderAdminId: adminId,
        message,
        attachments,
        isInternal,
        recipient: isInternal ? "ADMIN" : recipient,
      },
      include: { senderAdmin: { select: ADMIN_SELECT } },
    });
    await logDisputeAction(tx, {
      disputeId,
      adminId,
      action: isInternal ? "INTERNAL_NOTE_MESSAGE_ADDED" : "DISPUTE_MESSAGE_SENT",
      adminAction: isInternal ? null : "DISPUTE_MESSAGE_SENT",
      details: { messageId: row.id, isInternal, recipient: isInternal ? null : recipient },
      ctx,
    });
    return row;
  });

  if (!isInternal) {
    await notifyUsers(partyIds(dispute, recipient), {
      title: "New message on your dispute",
      message: `An administrator sent you a message about dispute ${shortId(disputeId)}.`,
      type: "DISPUTE_MESSAGE",
      link: `/disputes/${disputeId}`,
    });
  }

  return mapMessage(created);
};

const getDisputeMessages = async (disputeId, query = {}) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
  await getDisputeOr404(disputeId);

  const where = { disputeId };
  const [total, messages] = await Promise.all([
    prisma.disputeMessage.count({ where }),
    prisma.disputeMessage.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: "asc" },
      include: {
        senderAdmin: { select: ADMIN_SELECT },
        senderUser: { select: { id: true, displayName: true, email: true, avatarUrl: true } },
      },
    }),
  ]);

  return { messages: messages.map(mapMessage), total, page, limit, totalPages: Math.ceil(total / limit) };
};

/**
 * Request evidence from COMPLAINANT, RESPONDENT or BOTH, with a deadline.
 * One request row is created per party (sharing a groupId). The dispute moves
 * to AWAITING_RESPONSE, and each party is notified in-app and by email and can
 * answer through POST /api/v1/disputes/:id/evidence.
 *
 * Also accepts the older shape { requestedFrom: <userId>, requestDetails, dueDate }.
 */
const requestDisputeEvidence = async (adminId, disputeId, body = {}, ctx = {}) => {
  const dispute = await getDisputeOr404(disputeId);
  if (dispute.isFinalized || ["RESOLVED", "CLOSED"].includes(dispute.status)) {
    throw conflict("Evidence can't be requested on a resolved or closed dispute", "DISPUTE_CLOSED");
  }

  const description = (body.description ?? body.requestDetails ?? "").trim();
  const deadlineRaw = body.deadline ?? body.dueDate ?? null;
  if (!description) throw badRequest("description is required", "DESCRIPTION_REQUIRED");

  let deadline = null;
  if (deadlineRaw) {
    deadline = new Date(deadlineRaw);
    if (Number.isNaN(deadline.getTime())) throw badRequest("deadline must be an ISO date", "INVALID_DEADLINE");
    if (deadline <= new Date()) throw badRequest("deadline must be in the future", "INVALID_DEADLINE");
  }

  // Resolve targets: a party role, BOTH, or (older clients) a user id.
  let targets;
  const requestedFrom = body.requestedFrom;
  if (PARTY_RECIPIENTS.includes(requestedFrom)) {
    if (requestedFrom === "RESPONDENT" && !dispute.reportedUserId) {
      throw badRequest("This dispute has no respondent", "NO_RESPONDENT");
    }
    targets = [];
    if (requestedFrom !== "RESPONDENT") targets.push({ userId: dispute.reporterId, role: "COMPLAINANT" });
    if (requestedFrom !== "COMPLAINANT" && dispute.reportedUserId) {
      targets.push({ userId: dispute.reportedUserId, role: "RESPONDENT" });
    }
  } else if (requestedFrom === dispute.reporterId) {
    targets = [{ userId: dispute.reporterId, role: "COMPLAINANT" }];
  } else if (requestedFrom && requestedFrom === dispute.reportedUserId) {
    targets = [{ userId: dispute.reportedUserId, role: "RESPONDENT" }];
  } else {
    throw badRequest("requestedFrom must be COMPLAINANT, RESPONDENT or BOTH", "INVALID_RECIPIENT");
  }

  const groupId = targets.length > 1 ? `evr_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}` : null;
  const movesToAwaiting = ["OPEN", "UNDER_REVIEW"].includes(dispute.status);

  const requests = await prisma.$transaction(async (tx) => {
    const created = [];
    for (const target of targets) {
      created.push(
        await tx.disputeEvidenceRequest.create({
          data: {
            disputeId,
            adminId,
            requestedFrom: target.userId,
            partyRole: target.role,
            groupId,
            requestDetails: description,
            dueDate: deadline,
            status: "PENDING",
          },
          include: {
            admin: { select: ADMIN_SELECT },
            targetUser: { select: { id: true, displayName: true, email: true } },
          },
        })
      );
    }

    if (movesToAwaiting) {
      await tx.dispute.update({ where: { id: disputeId }, data: { status: "AWAITING_RESPONSE" } });
    }

    await logDisputeAction(tx, {
      disputeId,
      adminId,
      action: "EVIDENCE_REQUESTED",
      adminAction: "DISPUTE_EVIDENCE_REQUESTED",
      previousStatus: movesToAwaiting ? dispute.status : null,
      newStatus: movesToAwaiting ? "AWAITING_RESPONSE" : null,
      details: {
        requestIds: created.map((r) => r.id),
        requestedFrom: PARTY_RECIPIENTS.includes(requestedFrom) ? requestedFrom : targets[0].role,
        description,
        deadline,
      },
      ctx,
    });
    return created;
  });

  await notifyUsers(
    targets.map((t) => t.userId),
    {
      title: "Evidence requested for your dispute",
      message: `An administrator needs more evidence for dispute ${shortId(disputeId)}${
        deadline ? ` by ${deadline.toISOString().slice(0, 10)}` : ""
      }: ${description}`,
      type: "DISPUTE_EVIDENCE_REQUESTED",
      link: `/disputes/${disputeId}`,
      email: true,
    }
  );

  const mapped = requests.map(mapEvidenceRequest);
  return { evidenceRequest: mapped[0], evidenceRequests: mapped, groupId, disputeStatus: movesToAwaiting ? "AWAITING_RESPONSE" : dispute.status };
};

const getDisputeEvidenceRequests = async (disputeId, query = {}) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 10));
  await getDisputeOr404(disputeId);

  const where = { disputeId };
  const [total, evidenceRequests] = await Promise.all([
    prisma.disputeEvidenceRequest.count({ where }),
    prisma.disputeEvidenceRequest.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: "desc" },
      include: {
        admin: { select: ADMIN_SELECT },
        targetUser: { select: { id: true, displayName: true, email: true } },
        evidence: { select: { id: true, type: true, title: true, fileName: true, url: true, createdAt: true } },
      },
    }),
  ]);

  return {
    evidenceRequests: evidenceRequests.map(mapEvidenceRequest),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
};

// ─── Decision ───────────────────────────────────────────────────────────────

const planError = (err) => {
  if (err && err.code && !(err instanceof Error)) {
    return err.code === "INSUFFICIENT_ESCROW" ? conflict(err.message, err.code) : badRequest(err.message, err.code);
  }
  return err;
};

const escrowHeld = (escrow) =>
  Number(escrow.fundedAmount) - Number(escrow.releasedAmount) - Number(escrow.refundedAmount || 0);

/**
 * Record the final decision. Read-only afterwards.
 *
 * For an ESCROW_MILESTONE dispute linked to a disputed milestone the decision
 * moves money in the same database transaction (see planMilestoneDecision):
 * COLLABORATOR releases the milestone, CLIENT resets it to PENDING or refunds
 * it (clientRefundAmount = milestone total), SPLIT pays both sides, NONE moves
 * nothing. Amounts are checked against the escrow balance under a row lock.
 * Any other dispute is a record only and rejects amounts.
 *
 * notifyParties (default true): notify the parties in-app and by email.
 */
const recordDisputeDecision = async (adminId, disputeId, payload = {}, ctx = {}) => {
  const outcome = String(payload.favoredParty ?? payload.outcome ?? "").toUpperCase();
  const {
    resolutionSummary,
    supportingNotes = null,
    notifyParties = true,
    clientRefundAmount = null,
    collaboratorPayoutAmount = null,
    financialAdjustment = {},
  } = payload;

  if (!DECISION_OUTCOMES.includes(outcome)) {
    throw badRequest(`favoredParty must be one of ${DECISION_OUTCOMES.join(", ")}`, "INVALID_OUTCOME");
  }
  if (!resolutionSummary || !String(resolutionSummary).trim()) {
    throw badRequest("resolutionSummary is required", "RESOLUTION_REQUIRED");
  }

  const dispute = await getDisputeOr404(disputeId, prisma, {
    include: {
      decision: { select: { id: true } },
      milestone: {
        include: {
          collaborators: true,
          escrow: { include: { project: { select: { id: true, name: true, ownerId: true } } } },
        },
      },
    },
  });

  if (dispute.isFinalized || dispute.decision) {
    throw conflict("A decision has already been recorded for this dispute and cannot be changed", "ALREADY_DECIDED");
  }
  if (dispute.status === "CLOSED") {
    throw conflict("A closed dispute can't receive a decision", "DISPUTE_CLOSED");
  }

  const milestone = dispute.milestone;
  const movesMoney = Boolean(milestone && milestone.status === "DISPUTED");

  if (!movesMoney && (Number(clientRefundAmount) > 0 || Number(collaboratorPayoutAmount) > 0)) {
    throw badRequest(
      milestone
        ? `The milestone is ${milestone.status}, not DISPUTED, so this decision can't move money`
        : "Only disputes linked to an escrow milestone can move money; record the decision without amounts",
      "MONEY_MOVEMENT_NOT_SUPPORTED"
    );
  }

  // Plan outside the transaction first, so bad amounts fail fast with 400.
  let plan = null;
  if (movesMoney) {
    try {
      plan = planMilestoneDecision({
        outcome,
        milestoneAmount: milestone.amount,
        collaboratorCount: milestone.collaborators.length,
        escrowRemaining: escrowHeld(milestone.escrow),
        clientRefundAmount,
        collaboratorPayoutAmount,
      });
    } catch (err) {
      throw planError(err);
    }
    if (plan.totalPayout > 0) {
      // Fallback for unverified recipients: the decision is refused (409
      // RECIPIENT_NOT_VERIFIED) and nothing changes; the admin can wait for
      // verification or choose another outcome.
      await assertRecipientsVerified(milestone.collaborators.map((mc) => mc.userId));
    }
  }

  const projectName = milestone?.escrow?.project?.name || "project";
  const payerId = milestone?.escrow?.project?.ownerId || null;

  let result;
  try {
    result = await prisma.$transaction(
      async (tx) => {
        // Lock the dispute so a double click or a retry can't decide twice.
        await tx.$queryRaw`SELECT id FROM "Dispute" WHERE id = ${disputeId} FOR UPDATE`;
        const existing = await tx.disputeDecision.findUnique({ where: { disputeId }, select: { id: true } });
        if (existing) throw conflict("A decision has already been recorded for this dispute", "ALREADY_DECIDED");

        const execution = { action: "RECORD_ONLY", transactions: [] };

        if (movesMoney) {
          await tx.$queryRaw`SELECT id FROM "Escrow" WHERE id = ${milestone.escrowId} FOR UPDATE`;
          const [escrowNow, milestoneNow] = await Promise.all([
            tx.escrow.findUnique({ where: { id: milestone.escrowId } }),
            tx.escrowMilestone.findUnique({ where: { id: milestone.id }, select: { status: true } }),
          ]);
          if (milestoneNow.status !== "DISPUTED") {
            throw conflict(`The milestone is now ${milestoneNow.status}`, "MILESTONE_CHANGED");
          }
          let livePlan;
          try {
            livePlan = planMilestoneDecision({
              outcome,
              milestoneAmount: milestone.amount,
              collaboratorCount: milestone.collaborators.length,
              escrowRemaining: escrowHeld(escrowNow),
              clientRefundAmount,
              collaboratorPayoutAmount,
            });
          } catch (err) {
            throw planError(err);
          }

          if (livePlan.totalPayout > 0) {
            const payments = await creditMilestoneCollaboratorsTx(tx, milestone, {
              amountPerCollaborator: livePlan.payoutPerCollaborator,
              projectName,
              projectId: milestone.escrow.projectId,
              disputeId,
            });
            execution.transactions.push(
              ...payments.map((p) => ({ type: "ESCROW_CREDIT", userId: p.collaboratorId, amount: p.amount, reference: p.paymentReference }))
            );
          }

          if (livePlan.refund > 0) {
            const reference = flutterwaveService.generateTxRef("ESCROW-REFUND");
            await creditWalletTx(tx, {
              userId: payerId,
              amount: livePlan.refund,
              type: "ESCROW_REFUND",
              reference,
              description: `Escrow refund for milestone "${milestone.title}" — ${projectName} (dispute ${shortId(disputeId)})`,
              metadata: {
                escrowId: milestone.escrowId,
                milestoneId: milestone.id,
                projectId: milestone.escrow.projectId,
                disputeId,
              },
            });
            execution.transactions.push({ type: "ESCROW_REFUND", userId: payerId, amount: livePlan.refund, reference });
          }

          await tx.escrow.update({
            where: { id: milestone.escrowId },
            data: {
              releasedAmount: { increment: livePlan.totalPayout },
              refundedAmount: { increment: livePlan.refund },
            },
          });

          const resolutionText = `Admin decision (${outcome}): ${String(resolutionSummary).trim()}`;
          const milestoneData = { status: livePlan.milestoneStatus, disputeResolution: resolutionText };
          if (livePlan.milestoneStatus === "PENDING") {
            Object.assign(milestoneData, { submittedAt: null, reviewDeadline: null, evidence: {} });
          }
          if (livePlan.milestoneStatus === "PAYMENT_RELEASED") milestoneData.approvedAt = new Date();
          await tx.escrowMilestone.update({ where: { id: milestone.id }, data: milestoneData });

          await tx.escrowActivity.create({
            data: {
              escrowId: milestone.escrowId,
              action: `DISPUTE_DECISION_${outcome}`,
              details: `Admin decided the dispute on "${milestone.title}": ${outcome}. Paid ₦${livePlan.totalPayout.toLocaleString()} to collaborators, refunded ₦${livePlan.refund.toLocaleString()}.`,
              metadata: { disputeId, milestoneId: milestone.id, adminId, ...livePlan },
            },
          });

          Object.assign(execution, {
            action: livePlan.totalPayout > 0 && livePlan.refund > 0
              ? "SPLIT"
              : livePlan.totalPayout > 0
                ? "RELEASE"
                : livePlan.refund > 0
                  ? "REFUND"
                  : "RESET_TO_PENDING",
            milestoneStatus: livePlan.milestoneStatus,
            totalPayout: livePlan.totalPayout,
            payoutPerCollaborator: livePlan.payoutPerCollaborator,
            refund: livePlan.refund,
          });
          plan = livePlan;
        }

        const decision = await tx.disputeDecision.create({
          data: {
            disputeId,
            adminId,
            resolutionSummary: String(resolutionSummary).trim(),
            outcome,
            supportingNotes,
            financialAdjustment,
            clientRefundAmount: plan ? plan.refund : null,
            collaboratorPayoutAmount: plan ? plan.totalPayout : null,
            notifyParties,
            execution,
            resolvedAt: new Date(),
          },
          include: { admin: { select: ADMIN_SELECT } },
        });

        const updatedDispute = await tx.dispute.update({
          where: { id: disputeId },
          data: { status: "RESOLVED", isFinalized: true, resolvedAt: new Date() },
        });

        await logDisputeAction(tx, {
          disputeId,
          adminId,
          action: "DECISION_RECORDED",
          adminAction: "DISPUTE_DECISION_RECORDED",
          previousStatus: dispute.status,
          newStatus: "RESOLVED",
          details: {
            decisionId: decision.id,
            outcome,
            resolutionSummary: decision.resolutionSummary,
            notifyParties,
            totalPayout: execution.totalPayout || 0,
            refund: execution.refund || 0,
            executionAction: execution.action,
          },
          ctx,
        });

        return { decision, dispute: updatedDispute };
      },
      { timeout: 20000 }
    );
  } catch (err) {
    if (err?.code === "P2002") {
      throw conflict("A decision has already been recorded for this dispute", "ALREADY_DECIDED");
    }
    throw err;
  }

  if (movesMoney && ["PAYMENT_RELEASED", "REFUNDED"].includes(plan?.milestoneStatus)) {
    try {
      await completeEscrowIfSettled(milestone.escrowId, milestone.escrow.projectId);
    } catch (error) {
      console.error("Failed to check escrow completion after dispute decision:", error.message);
    }
  }

  // Money returned to the payer's wallet: always tell them, whatever notifyParties says.
  if (movesMoney && plan?.refund > 0 && payerId) {
    await notifyUser({
      userId: payerId,
      title: "Escrow refunded to your wallet",
      message: `₦${Number(plan.refund).toLocaleString("en-NG")} from a disputed milestone was returned to your wallet.`,
      type: "ESCROW_REFUNDED",
      link: "/wallet",
      email: true,
    });
  }

  if (notifyParties) {
    const recipients = [dispute.reporterId, dispute.reportedUserId];
    if (movesMoney) recipients.push(payerId, ...milestone.collaborators.map((mc) => mc.userId));
    await notifyUsers(recipients, {
      title: "Your dispute has been resolved",
      message: `Dispute ${shortId(disputeId)} has been resolved: ${String(resolutionSummary).trim()}`,
      type: "DISPUTE_RESOLVED",
      link: `/disputes/${disputeId}`,
      email: true,
    });
  }

  return { decision: mapDecision(result.decision), dispute: result.dispute };
};

// ─── Audit ──────────────────────────────────────────────────────────────────

const getDisputeAuditLogs = async (disputeId, query = {}) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(200, Math.max(1, Number(query.limit) || 20));
  const direction = String(query.sortOrder || "asc").toLowerCase() === "desc" ? "desc" : "asc";
  await getDisputeOr404(disputeId);

  const where = { disputeId };
  const [total, auditLogs] = await Promise.all([
    prisma.disputeAuditLog.count({ where }),
    prisma.disputeAuditLog.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: direction },
      include: {
        admin: { select: ADMIN_SELECT },
        user: { select: { id: true, displayName: true, email: true } },
      },
    }),
  ]);

  return { auditLogs: auditLogs.map(mapAuditLog), total, page, limit, totalPages: Math.ceil(total / limit) };
};

module.exports = {
  DISPUTE_AUDIT_ACTIONS,
  NEEDS_ATTENTION_STATUSES,
  getDisputes,
  getDisputeById,
  getDisputeAssignees,
  assignDispute,
  updateDisputeStatus,
  addDisputeNote,
  getDisputeNotes,
  sendDisputeMessage,
  getDisputeMessages,
  requestDisputeEvidence,
  getDisputeEvidenceRequests,
  recordDisputeDecision,
  getDisputeAuditLogs,
  mapAuditLog,
};
