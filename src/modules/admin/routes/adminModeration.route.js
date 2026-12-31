const { Router } = require("express");
const { adminMiddleware } = require("../../../middleware/admin.middleware");
const { checkPermission } = require("../../../middleware/checkPermission.middleware");
const validateRequest = require("../../../middleware/validateRequest");
const { ADMIN_PERMISSIONS } = require("../../../config/constants");
const { assignReportSchema, updateReportStatusSchema, reportActionSchema } = require("../../../schemas/adminModeration.schema");
const c = require("../controllers/adminModeration.controller");

const router = Router();
router.use(adminMiddleware());

const VIEW = checkPermission(ADMIN_PERMISSIONS.MODERATION_VIEW);
const MANAGE = checkPermission(ADMIN_PERMISSIONS.MODERATION_MANAGE);

/**
 * @swagger
 * tags:
 *   - name: Admin Moderation
 *     description: User reports (users, projects, agreements) and moderation actions
 * /api/v1/admin/moderation/reports:
 *   get:
 *     summary: List reports with summary counts
 *     tags: [Admin Moderation]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: page, schema: { type: integer } }
 *       - { in: query, name: limit, schema: { type: integer } }
 *       - { in: query, name: status, schema: { type: string }, description: "OPEN,REVIEWED,ACTION_TAKEN,DISMISSED (comma-separated)" }
 *       - { in: query, name: category, schema: { type: string }, description: "SPAM,HARASSMENT,FRAUD,COPYRIGHT,OTHER (comma-separated)" }
 *       - { in: query, name: targetType, schema: { type: string, enum: [USER, PROJECT, AGREEMENT] } }
 *       - { in: query, name: assignedAdminId, schema: { type: string }, description: "admin id, 'me' or 'unassigned'" }
 *       - { in: query, name: reportedUserId, schema: { type: string } }
 *       - { in: query, name: projectId, schema: { type: string } }
 *       - { in: query, name: dateFrom, schema: { type: string, format: date } }
 *       - { in: query, name: dateTo, schema: { type: string, format: date } }
 *       - { in: query, name: search, schema: { type: string } }
 *       - { in: query, name: sortBy, schema: { type: string, enum: [createdAt, updatedAt, status, category] } }
 *       - { in: query, name: sortOrder, schema: { type: string, enum: [asc, desc] } }
 *     responses:
 *       200: { description: "{ reports, summary, pagination }" }
 * /api/v1/admin/moderation/reports/summary:
 *   get:
 *     summary: Report counts (byStatus, needsAttention, unassigned, assignedToMe, openByCategory)
 *     tags: [Admin Moderation]
 *     security: [{ bearerAuth: [] }]
 *     responses: { 200: { description: OK } }
 * /api/v1/admin/moderation/assignees:
 *   get:
 *     summary: Admins with moderation access (canManage flag)
 *     tags: [Admin Moderation]
 *     security: [{ bearerAuth: [] }]
 *     responses: { 200: { description: OK } }
 * /api/v1/admin/moderation/audit-logs:
 *   get:
 *     summary: Moderation audit trail
 *     tags: [Admin Moderation]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: action, schema: { type: string }, description: "Exact actions, comma-separated (see availableActions)" }
 *       - { in: query, name: adminId, schema: { type: string } }
 *       - { in: query, name: targetType, schema: { type: string, enum: [REPORT, USER, PROJECT, AGREEMENT] } }
 *       - { in: query, name: targetId, schema: { type: string } }
 *       - { in: query, name: targetUserId, schema: { type: string } }
 *       - { in: query, name: dateFrom, schema: { type: string } }
 *       - { in: query, name: dateTo, schema: { type: string } }
 *     responses: { 200: { description: "{ auditLogs, availableActions, pagination }" } }
 * /api/v1/admin/moderation/reports/{id}:
 *   get:
 *     summary: Report detail with target, earlier reports on the same target, audit trail and account history
 *     tags: [Admin Moderation]
 *     security: [{ bearerAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     responses:
 *       200: { description: OK }
 *       404: { description: REPORT_NOT_FOUND }
 * /api/v1/admin/moderation/reports/{id}/assign:
 *   patch:
 *     summary: Assign or unassign (assignedAdminId null) a report
 *     tags: [Admin Moderation]
 *     security: [{ bearerAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     requestBody:
 *       required: true
 *       content: { application/json: { schema: { type: object, properties: { assignedAdminId: { type: string, nullable: true } } } } }
 *     responses:
 *       200: { description: OK }
 *       409: { description: "NO_CHANGE | REPORT_RESOLVED | ADMIN_INACTIVE" }
 * /api/v1/admin/moderation/reports/{id}/status:
 *   patch:
 *     summary: Mark a report REVIEWED, or reopen it (OPEN; reason required when reopening a resolved report)
 *     tags: [Admin Moderation]
 *     security: [{ bearerAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     requestBody:
 *       required: true
 *       content: { application/json: { schema: { type: object, required: [status], properties: { status: { type: string, enum: [OPEN, REVIEWED] }, reason: { type: string } } } } }
 *     responses:
 *       200: { description: OK }
 *       409: { description: "NO_CHANGE | INVALID_TRANSITION" }
 * /api/v1/admin/moderation/reports/{id}/action:
 *   post:
 *     summary: Resolve a report with an action
 *     tags: [Admin Moderation]
 *     security: [{ bearerAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string } }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [action, reason]
 *             properties:
 *               action: { type: string, enum: [WARN_USER, RESTRICT_USER, SUSPEND_USER, BAN_USER, HIDE_CONTENT, REMOVE_CONTENT, DISMISS] }
 *               reason: { type: string }
 *               notes: { type: string }
 *               notifyTarget: { type: boolean, default: true }
 *               notifyReporter: { type: boolean, default: true }
 *               resolveRelated: { type: boolean, default: false, description: "Also resolve other open reports on the same target" }
 *     responses:
 *       200: { description: "{ report, accountChange, contentChange, relatedReportsResolved }" }
 *       400: { description: "INVALID_ACTION | REASON_REQUIRED | NO_USER_TARGET | NO_CONTENT_TARGET" }
 *       409: { description: "ALREADY_RESOLVED | NO_CHANGE | INVALID_TRANSITION (account already in that state)" }
 */
router.get("/reports", VIEW, c.getReports);
router.get("/reports/summary", VIEW, c.getReportsSummary);
router.get("/assignees", VIEW, c.getAssignees);
router.get("/audit-logs", VIEW, c.getAuditLogs);
router.get("/reports/:id", VIEW, c.getReportById);
router.patch("/reports/:id/assign", MANAGE, validateRequest(assignReportSchema), c.assignReport);
router.patch("/reports/:id/status", MANAGE, validateRequest(updateReportStatusSchema), c.updateReportStatus);
router.post("/reports/:id/action", MANAGE, validateRequest(reportActionSchema), c.takeReportAction);

module.exports = router;
