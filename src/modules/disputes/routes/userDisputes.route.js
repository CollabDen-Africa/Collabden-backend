const express = require("express");
const multer = require("multer");
const { z } = require("zod");
const { authMiddleware } = require("../../../middleware/auth.middleware");
const validateRequest = require("../../../middleware/validateRequest");
const { rateLimitPerUser } = require("../../../middleware/rateLimit.middleware");
const { MAX_EVIDENCE_BYTES } = require("../services/disputeEvidence.service");
const controller = require("../controllers/userDisputes.controller");

const router = express.Router();

const evidenceUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_EVIDENCE_BYTES } });

const messageSchema = z.object({
  message: z.string({ error: "Message is required" }).trim().min(1, "Message is required").max(5000),
});

/**
 * @swagger
 * tags:
 *   name: Disputes
 *   description: The complainant's and respondent's view of a dispute — messages from the admin team, evidence requests and submissions.
 */

router.use(authMiddleware);

/**
 * @swagger
 * /api/v1/disputes:
 *   get:
 *     summary: Disputes where I am the complainant or the respondent
 *     tags: [Disputes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: query, name: status, schema: { type: string } }
 *       - { in: query, name: page, schema: { type: integer } }
 *       - { in: query, name: limit, schema: { type: integer } }
 *     responses:
 *       200: { description: "{ disputes: [{ id, status, reason, myRole, pendingEvidenceRequests, ... }], total, page, limit, totalPages }" }
 */
router.get("/", controller.listMyDisputes);

/**
 * @swagger
 * /api/v1/disputes/{id}:
 *   get:
 *     summary: One of my disputes, with the messages addressed to me, my evidence requests and evidence
 *     tags: [Disputes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Dispute detail }
 *       404: { description: "Not found or not a party (code DISPUTE_NOT_FOUND)" }
 */
router.get("/:id", controller.getMyDispute);

/**
 * @swagger
 * /api/v1/disputes/{id}/messages:
 *   get:
 *     summary: Messages I can read on a dispute (admin messages to me or both parties, and my own)
 *     tags: [Disputes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: "{ messages, total, page, limit, totalPages }" }
 *   post:
 *     summary: Send a message to the admin team (the other party does not see it)
 *     tags: [Disputes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [message], properties: { message: { type: string } } }
 *     responses:
 *       201: { description: The created message }
 */
router.get("/:id/messages", controller.getMyDisputeMessages);
router.post(
  "/:id/messages",
  rateLimitPerUser({ name: "dispute-messages", max: 30, windowSeconds: 3600 }),
  validateRequest(messageSchema),
  controller.sendMyDisputeMessage
);

/**
 * @swagger
 * /api/v1/disputes/{id}/evidence:
 *   post:
 *     summary: Submit evidence — a file, a link, or a note — optionally answering an evidence request
 *     description: >
 *       multipart/form-data with `file`, or JSON with `url`. Optional: requestId, title, description, note.
 *       Answering the last pending request moves an AWAITING_RESPONSE dispute back to UNDER_REVIEW.
 *     tags: [Disputes]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     requestBody:
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               file: { type: string, format: binary }
 *               requestId: { type: string }
 *               title: { type: string }
 *               description: { type: string }
 *               note: { type: string }
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               url: { type: string }
 *               requestId: { type: string }
 *               title: { type: string }
 *               description: { type: string }
 *               note: { type: string }
 *     responses:
 *       201: { description: "{ evidence, requestStatus, disputeStatus }" }
 */
router.post(
  "/:id/evidence",
  rateLimitPerUser({ name: "dispute-evidence", max: 30, windowSeconds: 3600 }),
  evidenceUpload.single("file"),
  controller.submitEvidence
);

module.exports = router;
