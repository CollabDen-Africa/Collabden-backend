const { 
  getUserDashboardData, 
  getAdminDashboardData: getAdminData,
  getUserActiveProjects: getActiveProjects,
  getUserNotifications: getNotifications,
  searchDashboard,
  getAdminUserStats: getUserStats,
  getAdminProjectStats: getProjectStats,
  getAdminPendingStats: getPendingStats,
  getAdminFinanceStats: getFinanceStats,
  adminSearch,
  getRecentActivities: getActivities,
  getPendingActions: getActions
} = require("../services/dashboard.service");
const { dashboardSearchQuerySchema } = require("../../../schemas/dashboard.schema");
const { sendValidationError, zodIssueMessages } = require("../../../helpers/validationError");
const { sendError } = require("../../../helpers/appError");

// Legacy monolithic user dashboard
const getDashboardData = async (req, res) => {
  try {
    const userId = req.user.id;
    if (!userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const data = await getUserDashboardData(userId);
    res.status(200).json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// User dashboard individual widgets
const getUserActiveProjects = async (req, res) => {
  try {
    const userId = req.user.id;
    if (!userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const data = await getActiveProjects(userId);
    res.status(200).json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

const getUserNotifications = async (req, res) => {
  try {
    const userId = req.user.id;
    if (!userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const data = await getNotifications(userId);
    res.status(200).json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// Dashboard search bar
const searchDashboardHandler = async (req, res) => {
  try {
    const userId = req.user.id;
    if (!userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const result = dashboardSearchQuerySchema.safeParse(req.query);
    if (!result.success) {
      return sendValidationError(res, zodIssueMessages(result.error));
    }

    const data = await searchDashboard(userId, result.data);
    res.status(200).json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// Admin widgets. Failures answer a generic 500 (details are logged, never sent).
const adminHandler = (fn, label) => async (req, res) => {
  try {
    const data = await fn(req);
    res.status(200).json(data);
  } catch (error) {
    return sendError(res, error, `Failed to load ${label}`);
  }
};

const getAdminDashboardData = adminHandler((req) => getAdminData(req.user), "admin dashboard");
const getAdminUserStats = adminHandler((req) => getUserStats(req.user), "user stats");
const getAdminProjectStats = adminHandler((req) => getProjectStats(req.user), "project stats");
const getAdminPendingStats = adminHandler((req) => getPendingStats(req.user), "pending stats");
const getAdminFinanceStats = adminHandler((req) => getFinanceStats(req.user, req.query), "finance stats");
const getRecentActivities = adminHandler(
  (req) => getActivities(req.user, { limit: req.query.limit, source: req.query.source }),
  "recent activity"
);
const getPendingActions = adminHandler((req) => getActions(req.user, { limit: req.query.limit }), "pending actions");
const adminSearchHandler = adminHandler((req) => adminSearch(req.user, req.query), "search results");

module.exports = {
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
};
