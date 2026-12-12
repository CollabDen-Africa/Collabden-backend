const { Router } = require("express");
const {
  listFeedbackController,
  updateFeedbackController,
  listFeatureRequestsController,
  updateFeatureRequestController,
  deleteFeatureRequestController,
} = require("../controllers/adminFeedback.controller");
const { adminMiddleware } = require("../../../middleware/admin.middleware");
const { checkPermission } = require("../../../middleware/checkPermission.middleware");
const validateRequest = require("../../../middleware/validateRequest");
const { updateFeedbackSchema, updateFeatureRequestSchema } = require("../../../schemas/feedback.schema");
const { ADMIN_PERMISSIONS } = require("../../../config/constants");

const router = Router();

// Feedback is handled by the support team, so it uses the support ticket permissions.
router.use(adminMiddleware());

/**
 * @swagger
 * tags:
 *   name: Admin Feedback
 *   description: Review user feedback and manage feature requests (support ticket permissions)
 */

/**
 * @swagger
 * /api/v1/admin/feedback:
 *   get:
 *     summary: List user feedback
 *     description: Newest first. `newCount` is the number of feedback items still NEW. Needs support_tickets.view.
 *     tags: [Admin Feedback]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema: { type: string, example: "NEW,REVIEWED" }
 *         description: One or more of NEW, REVIEWED, CLOSED, comma-separated
 *       - in: query
 *         name: category
 *         schema: { type: string, example: BUG }
 *         description: One or more of GENERAL, BUG, USABILITY, PAYMENTS, OTHER, comma-separated
 *       - in: query
 *         name: q
 *         schema: { type: string, maxLength: 100 }
 *         description: Search subject and message
 *       - in: query
 *         name: page
 *         schema: { type: integer, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 20, maximum: 100 }
 *     responses:
 *       200:
 *         description: "{ data: { feedback: [...with user], newCount, pagination } }"
 *       400:
 *         description: Validation failed
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ValidationError'
 *       403:
 *         description: Missing permission
 */
router.get("/", checkPermission(ADMIN_PERMISSIONS.SUPPORT_TICKETS_VIEW), listFeedbackController);

/**
 * @swagger
 * /api/v1/admin/feedback/feature-requests:
 *   get:
 *     summary: List feature requests
 *     description: Same filters as GET /api/v1/feature-requests (sort, status, q, page, limit). Needs support_tickets.view.
 *     tags: [Admin Feedback]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: "{ data: { featureRequests, pagination } }"
 *       400:
 *         description: Validation failed
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ValidationError'
 */
router.get(
  "/feature-requests",
  checkPermission(ADMIN_PERMISSIONS.SUPPORT_TICKETS_VIEW),
  listFeatureRequestsController
);

/**
 * @swagger
 * /api/v1/admin/feedback/feature-requests/{id}:
 *   patch:
 *     summary: Update a feature request's status and/or public note
 *     description: The author is notified when the status changes. adminNote is shown to users; send null or "" to clear it. Needs support_tickets.manage.
 *     tags: [Admin Feedback]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               status:
 *                 type: string
 *                 enum: [OPEN, UNDER_REVIEW, PLANNED, IN_PROGRESS, DONE, DECLINED]
 *               adminNote:
 *                 type: string
 *                 nullable: true
 *                 maxLength: 2000
 *     responses:
 *       200:
 *         description: Updated
 *       400:
 *         description: Validation failed (send at least one field)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ValidationError'
 *       404:
 *         description: Feature request not found
 *   delete:
 *     summary: Delete a feature request (spam or duplicate)
 *     description: Its votes are deleted with it. Needs support_tickets.manage.
 *     tags: [Admin Feedback]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Deleted
 *       404:
 *         description: Feature request not found
 */
router.patch(
  "/feature-requests/:id",
  checkPermission(ADMIN_PERMISSIONS.SUPPORT_TICKETS_MANAGE),
  validateRequest(updateFeatureRequestSchema),
  updateFeatureRequestController
);
router.delete(
  "/feature-requests/:id",
  checkPermission(ADMIN_PERMISSIONS.SUPPORT_TICKETS_MANAGE),
  deleteFeatureRequestController
);

/**
 * @swagger
 * /api/v1/admin/feedback/{id}:
 *   patch:
 *     summary: Update a feedback item's status and/or internal note
 *     description: adminNote is internal and never shown to the user. Needs support_tickets.manage.
 *     tags: [Admin Feedback]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               status:
 *                 type: string
 *                 enum: [NEW, REVIEWED, CLOSED]
 *               adminNote:
 *                 type: string
 *                 nullable: true
 *                 maxLength: 2000
 *     responses:
 *       200:
 *         description: Updated
 *       400:
 *         description: Validation failed (send at least one field)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ValidationError'
 *       404:
 *         description: Feedback not found
 */
router.patch(
  "/:id",
  checkPermission(ADMIN_PERMISSIONS.SUPPORT_TICKETS_MANAGE),
  validateRequest(updateFeedbackSchema),
  updateFeedbackController
);

module.exports = router;
