const { Router } = require("express");
const {
  getDashboardData,
  getUserActiveProjects,
  getUserNotifications,
  searchDashboardHandler,
  getAdminDashboardData,
  getAdminUserStats,
  getAdminProjectStats,
  getAdminPendingStats,
  getRecentActivities,
  getPendingActions,
  getAdminFinanceStats,
  adminSearchHandler,
} = require("../controllers/dashboard.controller");
const { authMiddleware } = require("../../../middleware/auth.middleware");
const { adminMiddleware } = require("../../../middleware/admin.middleware");

const router = Router();

/**
 * @swagger
 * /api/v1/dashboard/projects:
 *   get:
 *     summary: Fetch user active projects widget data
 *     description: Each project includes a computed `deadline` object (see the ProjectDeadline schema), and `activities` leaves out entries the caller has cleared.
 *     tags: [Dashboard]
 *     security:
 *       - bearerAuth: []
 */
router.get("/projects", authMiddleware, getUserActiveProjects);

/**
 * @swagger
 * /api/v1/dashboard/notifications:
 *   get:
 *     summary: Fetch user notifications widget data
 *     tags: [Dashboard]
 *     security:
 *       - bearerAuth: []
 */
router.get("/notifications", authMiddleware, getUserNotifications);

/**
 * @swagger
 * /api/v1/dashboard/search:
 *   get:
 *     summary: Search the user's projects, collaborators, agreements, tasks and files
 *     description: >
 *       Backs the dashboard search bar. Results are grouped by type and limited to what
 *       the user can open: projects they own or actively collaborate on (and the agreements,
 *       tasks and files in them), plus people they work with on those projects or are
 *       connected to. Agreements the owner has hidden from the user are excluded.
 *       Matching is a case-insensitive substring match. Collaborators include displayNameMode
 *       so the client can show the legal or stage name each person chose.
 *     tags: [Dashboard]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: q
 *         required: true
 *         schema:
 *           type: string
 *           minLength: 2
 *           maxLength: 100
 *         description: >
 *           Search text. Matches project name/description, collaborator display/first/last
 *           name, agreement title, task title/description and file name.
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 20
 *           default: 5
 *         description: Maximum results per group.
 *       - in: query
 *         name: types
 *         schema:
 *           type: string
 *           example: projects,tasks
 *         description: >
 *           Comma-separated groups to search (projects, collaborators, agreements, tasks, files).
 *           Defaults to all of them. Only the requested groups appear in the response.
 *     responses:
 *       200:
 *         description: Grouped search results, most recently updated first (collaborators by name)
 *         content:
 *           application/json:
 *             example:
 *               query: "demo"
 *               results:
 *                 projects:
 *                   items: [{ id: "cm1", name: "Demo EP", description: "Five-track EP", genre: "Afrobeats", status: "ACTIVE", coverImageUrl: null, ownerId: "u1", updatedAt: "2026-11-30T10:00:00.000Z" }]
 *                   hasMore: false
 *                 collaborators:
 *                   items: [{ id: "u2", displayName: "Demo Keys", displayNameMode: "STAGE", firstName: "Ada", lastName: "Obi", avatarUrl: null, role: "Producer" }]
 *                   hasMore: false
 *                 agreements:
 *                   items: [{ id: "a1", title: "Demo split sheet", status: "SIGNED", projectId: "cm1", project: { id: "cm1", name: "Demo EP" }, updatedAt: "2026-11-29T09:00:00.000Z" }]
 *                   hasMore: false
 *                 tasks:
 *                   items: [{ id: "t1", title: "Record demo vocals", status: "TODO", priority: "HIGH", dueDate: null, projectId: "cm1", project: { id: "cm1", name: "Demo EP" }, updatedAt: "2026-11-28T09:00:00.000Z" }]
 *                   hasMore: true
 *                 files:
 *                   items: [{ id: "f1", name: "demo-v2.wav", type: "audio/wav", size: 4200000, projectId: "cm1", project: { id: "cm1", name: "Demo EP" }, updatedAt: "2026-11-27T09:00:00.000Z" }]
 *                   hasMore: false
 *       400:
 *         description: Missing or invalid q, limit or types
 *       401:
 *         description: Unauthorized
 */
router.get("/search", authMiddleware, searchDashboardHandler);

/**
 * @swagger
 * /api/v1/dashboard:
 *   get:
 *     summary: (Legacy) Fetch user dashboard data
 *     description: Aggregates active projects and recent notifications. Deprecated in favor of individual widget endpoints.
 *     tags: [Dashboard]
 *     security:
 *       - bearerAuth: []
 */
router.get("/", authMiddleware, getDashboardData);


// ADMIN DASHBOARD ROUTES


/**
 * @swagger
 * /api/v1/dashboard/admin/stats/users:
 *   get:
 *     summary: Fetch admin user statistics widget data
 *     tags: [Dashboard]
 *     security:
 *       - bearerAuth: []
 */
router.get("/admin/stats/users", adminMiddleware(), getAdminUserStats);

/**
 * @swagger
 * /api/v1/dashboard/admin/stats/projects:
 *   get:
 *     summary: Fetch admin project statistics widget data
 *     tags: [Dashboard]
 *     security:
 *       - bearerAuth: []
 */
router.get("/admin/stats/projects", adminMiddleware(), getAdminProjectStats);

/**
 * @swagger
 * /api/v1/dashboard/admin/stats/pending:
 *   get:
 *     summary: Fetch admin pending actions counts widget data
 *     tags: [Dashboard]
 *     security:
 *       - bearerAuth: []
 */
router.get("/admin/stats/pending", adminMiddleware(), getAdminPendingStats);

/**
 * @swagger
 * /api/v1/dashboard/admin:
 *   get:
 *     summary: (Legacy) Fetch admin dashboard overview data
 *     description: Aggregates total and active counts. Deprecated in favor of individual widget endpoints.
 *     tags: [Dashboard]
 *     security:
 *       - bearerAuth: []
 */
router.get("/admin", adminMiddleware(), getAdminDashboardData);

/**
 * @swagger
 * /api/v1/dashboard/admin/activities:
 *   get:
 *     summary: Fetch recent platform activities
 *     description: Returns recent audit logs. Limit can be provided as a query parameter.
 *     tags: [Dashboard]
 *     security:
 *       - bearerAuth: []
 */
router.get("/admin/activities", adminMiddleware(), getRecentActivities);

/**
 * @swagger
 * /api/v1/dashboard/admin/pending-actions:
 *   get:
 *     summary: Fetch pending administrative actions
 *     description: Returns pending administrative actions customized by the admin's role.
 *     tags: [Dashboard]
 *     security:
 *       - bearerAuth: []
 */
router.get("/admin/pending-actions", adminMiddleware(), getPendingActions);

/**
 * @swagger
 * /api/v1/dashboard/admin/stats/finance:
 *   get:
 *     summary: Payment stats widget (payments.view or finance.view; empty object otherwise)
 *     description: Same numbers and definitions as GET /admin/payments/stats.
 *     tags: [Dashboard]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: dateFrom, schema: { type: string, format: date } }
 *       - { in: query, name: dateTo, schema: { type: string, format: date } }
 *     responses: { 200: { description: OK } }
 * /api/v1/dashboard/admin/search:
 *   get:
 *     summary: Admin global search, grouped by area, limited to areas the admin can view
 *     tags: [Dashboard]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: q, required: true, schema: { type: string, minLength: 2 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 5, maximum: 20 } }
 *     responses:
 *       200: { description: "{ query, results: { users?, projects?, supportTickets?, disputes?, reports?, transactions? } } each { items, hasMore }" }
 */
router.get("/admin/stats/finance", adminMiddleware(), getAdminFinanceStats);
router.get("/admin/search", adminMiddleware(), adminSearchHandler);

module.exports = router;
