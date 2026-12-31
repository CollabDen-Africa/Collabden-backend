const { ProjectStatus } = require("@prisma/client");
const prisma = require("../../../config/prismaClient");
const { buildSearchQueries } = require("../../../helpers/dashboardSearch");
const { visibleActivityWhere } = require("../../projects/services/projectActivity.service");
const { withDeadline } = require("../../../helpers/projectDeadline");

const getUserActiveProjects = async (userId) => {
  const projects = await prisma.project.findMany({
    where: {
      isDeleted: false,
      OR: [
        { ownerId: userId },
        {
          collaborators: {
            some: { 
              userId: userId,
              isActive: true
            },
          },
        },
      ],
      status: ProjectStatus.ACTIVE,
    },
    include: {
      owner: {
        select: {
          id: true,
          email: true,
          displayName: true,
          legalName: true,
          avatarUrl: true,
        },
      },
      collaborators: {
        where: { isActive: true, role: { not: "OWNER" } },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              displayName: true,
              legalName: true,
              avatarUrl: true,
            },
          },
        },
      },
      activities: {
        where: visibleActivityWhere(userId),
        orderBy: { createdAt: "desc" },
        take: 5,
      },
    },
    orderBy: { updatedAt: "desc" },
  });

  return projects.map((project) => withDeadline(project));
};

// Prisma delegate for each search group
const searchDelegates = {
  projects: prisma.project,
  collaborators: prisma.userProfile,
  agreements: prisma.legalAgreement,
  tasks: prisma.projectTask,
  files: prisma.projectFile,
};

/**
 * Dashboard search bar: grouped results across the user's projects, the people
 * they work with, and the agreements, tasks and files in their projects.
 * Fetches one extra row per group to report whether more results exist.
 */
const searchDashboard = async (userId, { q, limit, types }) => {
  const queries = buildSearchQueries(userId, q, limit + 1);

  const rows = await Promise.all(types.map((type) => searchDelegates[type].findMany(queries[type])));

  const results = {};
  types.forEach((type, index) => {
    const items = rows[index];
    results[type] = {
      items: items.slice(0, limit),
      hasMore: items.length > limit,
    };
  });

  return { query: q, results };
};

const getUserNotifications = async (userId) => {
  return await prisma.notification.findMany({
    where: {
      userId: userId,
      isRead: false,
    },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
};

// Kept for backward compatibility
const getUserDashboardData = async (userId) => {
  const [activeProjects, notifications] = await Promise.all([
    getUserActiveProjects(userId),
    getUserNotifications(userId)
  ]);
  return { activeProjects, notifications };
};

// Admin widgets moved to adminDashboard.service.js (permission-based).
const adminDashboard = require("./adminDashboard.service");

module.exports = {
  getUserDashboardData,
  getUserActiveProjects,
  getUserNotifications,
  searchDashboard,
  getAdminDashboardData: adminDashboard.getAdminDashboardData,
  getAdminUserStats: adminDashboard.getAdminUserStats,
  getAdminProjectStats: adminDashboard.getAdminProjectStats,
  getAdminPendingStats: adminDashboard.getAdminPendingStats,
  getAdminFinanceStats: adminDashboard.getAdminFinanceStats,
  getRecentActivities: adminDashboard.getRecentActivities,
  getPendingActions: adminDashboard.getPendingActions,
  adminSearch: adminDashboard.adminSearch,
};


