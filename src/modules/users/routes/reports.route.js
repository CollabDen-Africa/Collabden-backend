const express = require("express");
const { z } = require("zod");
const { authMiddleware } = require("../../../middleware/auth.middleware");
const validateRequest = require("../../../middleware/validateRequest");
const { rateLimitPerUser } = require("../../../middleware/rateLimit.middleware");
const { sendError } = require("../../../helpers/appError");
const reports = require("../services/userReports.service");

const router = express.Router();
router.use(authMiddleware);

const upper = (v) => (typeof v === "string" ? v.trim().toUpperCase() : v);
const createReportSchema = z.object({
  targetType: z.preprocess(upper, z.enum(reports.REPORT_TARGET_TYPES, { error: "targetType must be USER, PROJECT or AGREEMENT" })),
  targetId: z.string({ error: "targetId is required" }).trim().min(1, "targetId is required"),
  category: z.preprocess(upper, z.enum(reports.REPORT_CATEGORIES)).optional().default("OTHER"),
  reason: z.string({ error: "A reason is required" }).trim().min(3, "A reason is required").max(500),
  description: z.string().trim().max(5000).optional(),
});

/**
 * @swagger
 * /api/v1/reports:
 *   post:
 *     summary: Report a user, project or agreement
 *     description: >
 *       One unresolved report per reporter per target (409 DUPLICATE_REPORT).
 *       You can't report yourself or your own project (400 SELF_REPORT).
 *       The reported user never learns who reported them.
 *     tags: [Reports]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [targetType, targetId, reason]
 *             properties:
 *               targetType: { type: string, enum: [USER, PROJECT, AGREEMENT] }
 *               targetId: { type: string }
 *               category: { type: string, enum: [SPAM, HARASSMENT, FRAUD, COPYRIGHT, OTHER], default: OTHER }
 *               reason: { type: string, maxLength: 500 }
 *               description: { type: string, maxLength: 5000 }
 *     responses:
 *       201: { description: Report filed }
 *       400: { description: "VALIDATION_ERROR | SELF_REPORT | INVALID_TARGET_TYPE" }
 *       403: { description: "NOT_A_PARTY (agreement reports)" }
 *       404: { description: "USER_NOT_FOUND | PROJECT_NOT_FOUND | AGREEMENT_NOT_FOUND" }
 *       409: { description: "DUPLICATE_REPORT (body includes reportId)" }
 *   get:
 *     summary: My reports and their status
 *     tags: [Reports]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: page, schema: { type: integer } }
 *       - { in: query, name: limit, schema: { type: integer } }
 *     responses:
 *       200: { description: "{ reports, total, page, limit, totalPages }" }
 */
router.post(
  "/",
  rateLimitPerUser({ name: "user-reports", max: 10, windowSeconds: 3600 }),
  validateRequest(createReportSchema),
  async (req, res) => {
    try {
      const report = await reports.createReport(req.user.id, req.body);
      res.status(201).json({ message: "Report submitted", data: report });
    } catch (error) {
      return sendError(res, error, "Failed to submit report");
    }
  }
);

router.get("/", async (req, res) => {
  try {
    const data = await reports.listMyReports(req.user.id, req.query);
    res.status(200).json({ message: "Reports retrieved", data });
  } catch (error) {
    return sendError(res, error, "Failed to load reports");
  }
});

module.exports = router;
