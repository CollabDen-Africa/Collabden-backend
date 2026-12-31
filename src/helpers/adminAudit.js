const prisma = require("../config/prismaClient");

/**
 * Constant action names for AdminAuditLog rows written by the admin pages.
 * Never write free text like "User Moderation: suspend" — the frontend maps these codes.
 */
const ADMIN_AUDIT_ACTIONS = {
  USER_SUSPENDED: "USER_SUSPENDED",
  USER_BANNED: "USER_BANNED",
  USER_RESTRICTED: "USER_RESTRICTED",
  USER_REACTIVATED: "USER_REACTIVATED",
  USER_WARNED: "USER_WARNED",

  DISPUTE_ASSIGNED: "DISPUTE_ASSIGNED",
  DISPUTE_UNASSIGNED: "DISPUTE_UNASSIGNED",
  DISPUTE_STATUS_UPDATED: "DISPUTE_STATUS_UPDATED",
  DISPUTE_MESSAGE_SENT: "DISPUTE_MESSAGE_SENT",
  DISPUTE_EVIDENCE_REQUESTED: "DISPUTE_EVIDENCE_REQUESTED",
  DISPUTE_DECISION_RECORDED: "DISPUTE_DECISION_RECORDED",
  DISPUTE_NOTE_ADDED: "DISPUTE_NOTE_ADDED",

  MANUAL_PAYOUT: "MANUAL_PAYOUT",
  WITHDRAWAL_APPROVED: "WITHDRAWAL_APPROVED",
  WITHDRAWAL_DECLINED: "WITHDRAWAL_DECLINED",
  TRANSACTION_FLAGGED: "TRANSACTION_FLAGGED",
  TRANSACTION_UNFLAGGED: "TRANSACTION_UNFLAGGED",
  ESCROW_REFUNDED: "ESCROW_REFUNDED",

  REPORT_ASSIGNED: "REPORT_ASSIGNED",
  REPORT_UNASSIGNED: "REPORT_UNASSIGNED",
  REPORT_STATUS_UPDATED: "REPORT_STATUS_UPDATED",
  REPORT_ACTION_TAKEN: "REPORT_ACTION_TAKEN",
  REPORT_DISMISSED: "REPORT_DISMISSED",
  CONTENT_HIDDEN: "CONTENT_HIDDEN",
  CONTENT_RESTORED: "CONTENT_RESTORED",
};

const ADMIN_AUDIT_TARGETS = {
  USER: "USER",
  DISPUTE: "DISPUTE",
  REPORT: "REPORT",
  PROJECT: "PROJECT",
  AGREEMENT: "AGREEMENT",
  TRANSACTION: "TRANSACTION",
  WITHDRAWAL: "WITHDRAWAL",
  ESCROW: "ESCROW",
};

/** Request metadata for an audit row. */
const auditContextFrom = (req) => ({
  ipAddress: req?.ip || req?.connection?.remoteAddress || null,
  userAgent: req?.headers?.["user-agent"] || null,
});

/**
 * Write one AdminAuditLog row. Pass `client` (a transaction) to write inside it.
 */
const logAdminAction = (
  { adminId, action, targetUserId = null, targetType = null, targetId = null, reason = null, details = {}, ipAddress = null, userAgent = null },
  client = prisma
) =>
  client.adminAuditLog.create({
    data: { adminId, action, targetUserId, targetType, targetId, reason, details, ipAddress, userAgent },
  });

module.exports = { ADMIN_AUDIT_ACTIONS, ADMIN_AUDIT_TARGETS, auditContextFrom, logAdminAction };
