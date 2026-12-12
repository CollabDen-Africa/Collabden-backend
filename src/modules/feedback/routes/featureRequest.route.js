const { Router } = require("express");
const { authMiddleware } = require("../../../middleware/auth.middleware");
const { rateLimitPerUser } = require("../../../middleware/rateLimit.middleware");
const validateRequest = require("../../../middleware/validateRequest");
const { createFeatureRequestSchema } = require("../../../schemas/feedback.schema");
const {
  listFeatureRequests,
  getFeatureRequest,
  createFeatureRequest,
  voteFeatureRequest,
  unvoteFeatureRequest,
} = require("../controllers/feedback.controller");

const router = Router();
const featureRequestRateLimit = rateLimitPerUser({ name: "feature-requests", max: 5, windowSeconds: 60 * 60 });

router.use(authMiddleware);

/**
 * @swagger
 * components:
 *   schemas:
 *     FeatureRequest:
 *       type: object
 *       properties:
 *         id: { type: string }
 *         userId: { type: string }
 *         title: { type: string }
 *         description: { type: string }
 *         status:
 *           type: string
 *           enum: [OPEN, UNDER_REVIEW, PLANNED, IN_PROGRESS, DONE, DECLINED]
 *         voteCount: { type: integer }
 *         adminNote:
 *           type: string
 *           nullable: true
 *           description: Public note from the team, e.g. why it was declined
 *         author:
 *           type: object
 *           description: Public profile fields (id, displayName, displayNameMode, firstName, lastName, avatarUrl, role)
 *         hasVoted:
 *           type: boolean
 *           description: Whether the caller has voted for it
 *         createdAt: { type: string, format: date-time }
 *         updatedAt: { type: string, format: date-time }
 */

/**
 * @swagger
 * /api/v1/feature-requests:
 *   get:
 *     summary: Browse feature requests
 *     tags: [Feedback]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: sort
 *         schema: { type: string, enum: [top, new], default: top }
 *         description: top = most votes first; new = newest first
 *       - in: query
 *         name: status
 *         schema: { type: string, example: "OPEN,PLANNED" }
 *         description: One or more statuses, comma-separated
 *       - in: query
 *         name: q
 *         schema: { type: string, maxLength: 100 }
 *         description: Search title and description
 *       - in: query
 *         name: mine
 *         schema: { type: string, enum: ["true", "false"] }
 *         description: Only requests you posted
 *       - in: query
 *         name: page
 *         schema: { type: integer, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 20, maximum: 50 }
 *     responses:
 *       200:
 *         description: Feature requests
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 featureRequests:
 *                   type: array
 *                   items: { $ref: '#/components/schemas/FeatureRequest' }
 *                 pagination:
 *                   type: object
 *       400:
 *         description: Validation failed
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ValidationError'
 *   post:
 *     summary: Post a feature request
 *     description: Your own vote is counted straight away. Limited to 5 an hour per user.
 *     tags: [Feedback]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title, description]
 *             properties:
 *               title: { type: string, minLength: 5, maxLength: 120 }
 *               description: { type: string, minLength: 10, maxLength: 3000 }
 *     responses:
 *       201:
 *         description: "{ message, featureRequest }"
 *       400:
 *         description: Validation failed
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ValidationError'
 *       429:
 *         description: Too many requests; try again later
 */
router.get("/", listFeatureRequests);
router.post("/", featureRequestRateLimit, validateRequest(createFeatureRequestSchema), createFeatureRequest);

/**
 * @swagger
 * /api/v1/feature-requests/{id}:
 *   get:
 *     summary: Get a feature request
 *     tags: [Feedback]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: "{ featureRequest }"
 *       404:
 *         description: Feature request not found
 */
router.get("/:id", getFeatureRequest);

/**
 * @swagger
 * /api/v1/feature-requests/{id}/vote:
 *   post:
 *     summary: Vote for a feature request
 *     description: Voting twice changes nothing.
 *     tags: [Feedback]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Current count
 *         content:
 *           application/json:
 *             example: { voteCount: 12, hasVoted: true }
 *       404:
 *         description: Feature request not found
 *       409:
 *         description: The request is DONE or DECLINED and closed for voting
 *   delete:
 *     summary: Remove your vote
 *     description: Removing a vote you haven't cast changes nothing.
 *     tags: [Feedback]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Current count
 *         content:
 *           application/json:
 *             example: { voteCount: 11, hasVoted: false }
 *       404:
 *         description: Feature request not found
 */
router.post("/:id/vote", voteFeatureRequest);
router.delete("/:id/vote", unvoteFeatureRequest);

module.exports = router;
