const { Router } = require("express");
const {
  generatePaymentReportController,
  getPaymentAuditHistoryController,
  getPaymentStatsController,
  getTransactionTypesController,
  manualPayoutController,
} = require("../controllers/adminPaymentReports.controller");
const { adminMiddleware } = require("../../../middleware/admin.middleware");
const { checkPermission } = require("../../../middleware/checkPermission.middleware");
const { ADMIN_PERMISSIONS } = require("../../../config/constants");
const validateRequest = require("../../../middleware/validateRequest");
const { z } = require("zod");

const manualPayoutSchema = z
  .object({
    userId: z.string().trim().min(1).optional(),
    email: z.string().trim().email("Enter a valid email").optional(),
    amount: z.coerce.number({ error: "amount is required" }).positive("amount must be positive").max(100000000),
    reason: z.string({ error: "reason is required" }).trim().min(3, "reason is required").max(1000),
    idempotencyKey: z.string().trim().max(64).optional(),
  })
  .refine((v) => v.userId || v.email, { message: "userId or email is required" });

const router = Router();

// All routes require admin authentication
router.use(adminMiddleware());

/**
 * @swagger
 * /api/v1/admin/payments/reports:
 *   get:
 *     summary: Generate filtered payment reports for administrative review and financial tracking
 *     tags: [Admin Management - Payment Reports & Audit]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: dateStart
 *         schema:
 *           type: string
 *           format: date
 *         description: Filter transactions starting from this date
 *       - in: query
 *         name: dateEnd
 *         schema:
 *           type: string
 *           format: date
 *         description: Filter transactions up to this date
 *       - in: query
 *         name: type
 *         schema:
 *           type: string
 *         description: Filter by transaction type (FUNDING, WITHDRAWAL, ESCROW_CREDIT, ESCROW_DEBIT, SUBSCRIPTION_PAYMENT)
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *         description: Filter by transaction status (PENDING, COMPLETED, FAILED, REVERSED)
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 20
 *     responses:
 *       200:
 *         description: Payment report generated successfully
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
router.get(
  "/reports",
  checkPermission(ADMIN_PERMISSIONS.PAYMENTS_VIEW),
  generatePaymentReportController
);

/**
 * @swagger
 * /api/v1/admin/payments/audit:
 *   get:
 *     summary: Retrieve read-only audit log history for payment and escrow administrative actions
 *     tags: [Admin Management - Payment Reports & Audit]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: search
 *         schema:
 *           type: string
 *         description: Search by action or administrator email
 *       - in: query
 *         name: adminId
 *         schema:
 *           type: string
 *         description: Filter audit records by administrator ID
 *       - in: query
 *         name: dateStart
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: dateEnd
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 10
 *     responses:
 *       200:
 *         description: Audit log records retrieved successfully
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
router.get(
  "/audit",
  checkPermission(ADMIN_PERMISSIONS.PAYMENTS_VIEW),
  getPaymentAuditHistoryController
);

/**
 * @swagger
 * /api/v1/admin/payments/stats:
 *   get:
 *     summary: Payment KPIs in one call (volumes, escrow held, pending payouts, refunds, net revenue)
 *     description: dateStart/dateEnd limit the transaction-based figures. The response includes `definitions` for every figure. Requires payments.view.
 *     tags: [Admin Management - Payments & Escrow]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: query, name: dateStart, schema: { type: string, format: date-time } }
 *       - { in: query, name: dateEnd, schema: { type: string, format: date-time } }
 *     responses:
 *       200: { description: Stats }
 */
router.get("/stats", checkPermission(ADMIN_PERMISSIONS.PAYMENTS_VIEW), getPaymentStatsController);

/**
 * @swagger
 * /api/v1/admin/payments/transaction-types:
 *   get:
 *     summary: What each transaction type means
 *     tags: [Admin Management - Payments & Escrow]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200: { description: "{ currency, types: [{ type, meaning }] }" }
 */
router.get("/transaction-types", checkPermission(ADMIN_PERMISSIONS.PAYMENTS_VIEW), getTransactionTypesController);

/**
 * @swagger
 * /api/v1/admin/payments/manual-payout:
 *   post:
 *     summary: Manual payout — credit a user's wallet
 *     description: >
 *       Requires payments.payout (FINANCE_ADMIN, SUPER_ADMIN). Credits the wallet with an ADMIN_CREDIT
 *       transaction (no bank transfer), writes a MANUAL_PAYOUT audit row and notifies the user.
 *       Send idempotencyKey (body or Idempotency-Key header) so a retry never pays twice.
 *     tags: [Admin Management - Payments & Escrow]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [amount, reason]
 *             properties:
 *               userId: { type: string }
 *               email: { type: string }
 *               amount: { type: number, description: NGN }
 *               reason: { type: string }
 *               idempotencyKey: { type: string }
 *     responses:
 *       201: { description: "{ message, transaction, user, newBalance, duplicate: false }" }
 *       200: { description: Same idempotencyKey replayed — the original payout, duplicate true }
 *       409: { description: "DUPLICATE_PAYOUT, IDEMPOTENCY_KEY_REUSED or ACCOUNT_NOT_PAYABLE" }
 */
router.post(
  "/manual-payout",
  checkPermission(ADMIN_PERMISSIONS.PAYMENTS_PAYOUT),
  validateRequest(manualPayoutSchema),
  manualPayoutController
);

module.exports = router;
