const { Router } = require("express");
const { getConfig } = require("../controllers/config.controller");

const router = Router();

/**
 * @swagger
 * tags:
 *   name: Config
 *   description: Public limits and rules the frontend reads instead of hard-coding them
 */

/**
 * @swagger
 * /api/v1/config:
 *   get:
 *     summary: Get public app configuration
 *     description: |
 *       No authentication. Returns the escrow minimum and review-period limits, and the
 *       admin-controlled marketplace rules (budget minimum, deadline requirement, allowed
 *       pricing types, search switches, rating visibility). Marketplace values follow the
 *       admin settings and may change at any time, so read them when a form opens.
 *     tags: [Config]
 *     responses:
 *       200:
 *         description: Current configuration
 *         content:
 *           application/json:
 *             example:
 *               currency: "NGN"
 *               escrow:
 *                 minAmount: 1000
 *                 reviewPeriodDays: { min: 1, max: 30, default: 7 }
 *               marketplace:
 *                 enabled: true
 *                 minimumProjectBudget: 0
 *                 requireProjectBudget: false
 *                 requireProjectDeadline: false
 *                 allowFixedPriceProjects: true
 *                 allowHourlyProjects: true
 *                 searchEnabled: true
 *                 skillSearchEnabled: true
 *                 locationSearchEnabled: true
 *                 showCollaboratorRatings: true
 *                 showCollaboratorReviews: true
 *                 resultsPerPage: 20
 */
router.get("/", getConfig);

module.exports = router;
