const { Router } = require("express");
const { authMiddleware } = require("../../../middleware/auth.middleware");
const { rateLimitPerUser } = require("../../../middleware/rateLimit.middleware");
const validateRequest = require("../../../middleware/validateRequest");
const { createFeedbackSchema } = require("../../../schemas/feedback.schema");
const { submitFeedback, getMyFeedback } = require("../controllers/feedback.controller");

const router = Router();
const feedbackRateLimit = rateLimitPerUser({ name: "feedback", max: 10, windowSeconds: 60 * 60 });

router.use(authMiddleware);

/**
 * @swagger
 * tags:
 *   name: Feedback
 *   description: Feedback and feature requests from profile settings → Support
 */

/**
 * @swagger
 * /api/v1/feedback:
 *   post:
 *     summary: Submit feedback
 *     description: Private between the user and the admins. Limited to 10 submissions an hour per user.
 *     tags: [Feedback]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [subject, message]
 *             properties:
 *               subject:
 *                 type: string
 *                 minLength: 3
 *                 maxLength: 150
 *               message:
 *                 type: string
 *                 minLength: 10
 *                 maxLength: 5000
 *               rating:
 *                 type: integer
 *                 minimum: 1
 *                 maximum: 5
 *               category:
 *                 type: string
 *                 enum: [GENERAL, BUG, USABILITY, PAYMENTS, OTHER]
 *                 default: GENERAL
 *     responses:
 *       201:
 *         description: Feedback submitted
 *         content:
 *           application/json:
 *             example:
 *               message: Thanks for your feedback!
 *               feedback: { id: "cm1", subject: "Love the workspace", message: "Task board is great...", rating: 5, category: GENERAL, status: NEW, createdAt: "2026-12-10T09:00:00.000Z", updatedAt: "2026-12-10T09:00:00.000Z" }
 *       400:
 *         description: Validation failed
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ValidationError'
 *       429:
 *         description: Too many submissions; try again later
 */
router.post("/", feedbackRateLimit, validateRequest(createFeedbackSchema), submitFeedback);

/**
 * @swagger
 * /api/v1/feedback/mine:
 *   get:
 *     summary: List your own feedback and its status
 *     tags: [Feedback]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema: { type: integer, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 20, maximum: 50 }
 *     responses:
 *       200:
 *         description: "{ feedback: [...], pagination: { page, limit, total, totalPages } }"
 *       400:
 *         description: Validation failed
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ValidationError'
 */
router.get("/mine", getMyFeedback);

module.exports = router;
