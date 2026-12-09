const prisma = require("../../../config/prismaClient");

/**
 * Create a notification record in the database.
 */
const createNotification = async ({ userId, title, message, type, link }) => {
  const notification = await prisma.notification.create({
    data: {
      userId,
      title,
      message,
      type,
      link,
    },
  });
  return notification;
};

/**
 * Get all notifications for a user, ordered by most recent first.
 */
const getUserNotifications = async (userId) => {
  const notifications = await prisma.notification.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });
  return notifications;
};

const notFound = () => {
  const error = new Error("Notification not found.");
  error.status = 404;
  return error;
};

/**
 * Mark one of the user's notifications as read.
 * Scoped to the owner, so one user can't touch another user's notifications.
 */
const markAsRead = async (notificationId, userId) => {
  const { count } = await prisma.notification.updateMany({
    where: { id: notificationId, userId },
    data: { isRead: true },
  });
  if (count === 0) throw notFound();

  return prisma.notification.findUnique({ where: { id: notificationId } });
};

/**
 * Mark all notifications for a user as read.
 */
const markAllAsRead = async (userId) => {
  await prisma.notification.updateMany({
    where: { userId, isRead: false },
    data: { isRead: true },
  });
};

/**
 * Delete one of the user's notifications.
 */
const deleteNotification = async (notificationId, userId) => {
  const { count } = await prisma.notification.deleteMany({
    where: { id: notificationId, userId },
  });
  if (count === 0) throw notFound();
};

/**
 * Delete the selected notifications (`ids`) or all of them (`all: true`).
 * IDs that don't belong to the user are ignored. Returns how many were deleted.
 */
const clearNotifications = async (userId, { ids, all }) => {
  const where = all ? { userId } : { userId, id: { in: ids } };
  const { count } = await prisma.notification.deleteMany({ where });
  return count;
};

module.exports = {
  createNotification,
  getUserNotifications,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  clearNotifications,
};
