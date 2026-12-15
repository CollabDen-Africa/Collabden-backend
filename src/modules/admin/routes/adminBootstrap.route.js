const { Router } = require("express");
const validateRequest = require("../../../middleware/validateRequest");
const { rateLimitPerIp } = require("../../../middleware/rateLimit.middleware");
const { bootstrapAdminSchema } = require("../../../schemas/adminUser.schema");
const { requireBootstrapSecret, bootstrapAdminController } = require("../controllers/adminBootstrap.controller");

const router = Router();

/**
 * @swagger
 * /api/v1/admin/bootstrap:
 *   post:
 *     summary: Create an admin without an admin token (one-time setup)
 *     description: |
 *       For when no one can log in to create admins. Off unless the server has
 *       `ADMIN_BOOTSTRAP_SECRET` set (at least 32 characters); when off, it returns 404.
 *
 *       - Send the secret in the `X-Bootstrap-Secret` header.
 *       - Each secret creates **one** admin. To create another, set a new secret.
 *       - The new admin has 2FA on (codes go to their email) and the creation is in the admin audit log.
 *       - Remove `ADMIN_BOOTSTRAP_SECRET` from the environment once the admin is created.
 *       - Limited to 5 attempts per 15 minutes per IP.
 *     tags: [Admin Auth]
 *     parameters:
 *       - in: header
 *         name: X-Bootstrap-Secret
 *         required: true
 *         schema:
 *           type: string
 *         description: The value of ADMIN_BOOTSTRAP_SECRET.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *               password:
 *                 type: string
 *                 minLength: 12
 *               role:
 *                 type: string
 *                 enum: [SUPER_ADMIN, SUPPORT_ADMIN, FINANCE_ADMIN, VERIFICATION_ADMIN, MARKETPLACE_MODERATOR]
 *                 default: SUPER_ADMIN
 *           example:
 *             email: "ops@example.com"
 *             password: "a-long-unique-password"
 *     responses:
 *       201:
 *         description: Admin created
 *         content:
 *           application/json:
 *             example:
 *               message: "Admin created. Remove ADMIN_BOOTSTRAP_SECRET from the environment now."
 *               admin:
 *                 id: "cm4admin123"
 *                 email: "ops@example.com"
 *                 role: "SUPER_ADMIN"
 *                 accountStatus: "ACTIVE"
 *                 isTwoFactorEnabled: true
 *                 createdAt: "2026-12-15T10:00:00.000Z"
 *       400:
 *         $ref: '#/components/responses/ValidationFailed'
 *       401:
 *         description: Missing or wrong secret
 *       403:
 *         description: This secret has already been used
 *       404:
 *         description: Bootstrap is off (ADMIN_BOOTSTRAP_SECRET not set or shorter than 32 characters)
 *       409:
 *         description: An admin with this email already exists
 *       429:
 *         description: Too many attempts
 */
router.post(
  "/",
  rateLimitPerIp({ name: "admin-bootstrap", max: 5, windowSeconds: 15 * 60 }),
  requireBootstrapSecret,
  validateRequest(bootstrapAdminSchema),
  bootstrapAdminController
);

module.exports = router;
