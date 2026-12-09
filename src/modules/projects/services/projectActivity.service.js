const prisma = require("../../../config/prismaClient");

/**
 * Prisma `where` for the activity entries a user hasn't cleared.
 * Without a user there is nothing to filter by, so every entry is visible.
 */
const visibleActivityWhere = (userId) => (userId ? { hiddenBy: { none: { userId } } } : {});

/**
 * Clear entries from the user's view of a project's activity feed: the selected
 * `ids`, or `all: true` for everything currently visible. The log is shared by the
 * whole project, so entries are hidden for this user only, never deleted.
 * IDs from other projects (or already cleared) are ignored. Returns how many were cleared.
 * Project access is checked by the route (requireProjectAccess).
 */
const clearProjectActivities = async (projectId, userId, { ids, all }) => {
  const where = { projectId, ...visibleActivityWhere(userId) };
  if (!all) where.id = { in: ids };

  const entries = await prisma.activityLog.findMany({ where, select: { id: true } });
  if (entries.length === 0) return 0;

  const { count } = await prisma.activityLogHide.createMany({
    data: entries.map((entry) => ({ activityLogId: entry.id, userId })),
    skipDuplicates: true,
  });
  return count;
};

module.exports = {
  visibleActivityWhere,
  clearProjectActivities,
};
