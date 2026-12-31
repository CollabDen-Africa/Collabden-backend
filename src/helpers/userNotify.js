const prisma = require("../config/prismaClient");
const { notifySafely } = require("../modules/notifications/services/notification.service");
const { shouldSend } = require("../modules/notifications/services/notificationSetting.service");
const { sendToUser } = require("../config/websocket");
const { sendEmail } = require("../utils/sendEmail");
const { getNotificationEmailTemplate } = require("../utils/emailTemplates");

const appUrl = () => {
  const url =
    process.env.NODE_ENV === "production"
      ? process.env.PROD_FRONTEND_URL || process.env.FRONTEND_URL || process.env.NEXT_APP_URL || "https://collabden.com"
      : process.env.FRONTEND_URL || process.env.NEXT_APP_URL || "http://localhost:3000";
  return url.replace(/\/$/, "");
};

/**
 * Notify a user from an admin action: an in-app notification (pushed over the
 * websocket) and, when `email` is true and the user allows email, an email.
 * Call after the database transaction commits. Never throws.
 */
const notifyUser = async ({ userId, title, message, type, link, email = false }) => {
  if (!userId) return;
  try {
    const notification = await notifySafely({ userId, title, message, type, link });
    if (notification) {
      try {
        sendToUser(userId, { type: "NOTIFICATION", data: notification });
      } catch (_) {
        // websocket push is best effort
      }
    }

    if (!email) return;
    if (!(await shouldSend(userId, "email"))) return;
    const user = await prisma.userProfile.findUnique({ where: { id: userId }, select: { email: true } });
    if (!user?.email) return;

    const template = getNotificationEmailTemplate({
      heading: title,
      message,
      actionLabel: "View details",
      actionUrl: link ? `${appUrl()}${link.startsWith("/") ? link : `/${link}`}` : undefined,
    });
    await sendEmail({ to: user.email, subject: title, text: template.text, html: template.html });
  } catch (error) {
    console.error(`[notifyUser] Failed to notify ${userId} (${type}):`, error.message);
  }
};

/** notifyUser for several users; duplicates and empty ids are skipped. */
const notifyUsers = async (userIds, payload) => {
  const unique = [...new Set((userIds || []).filter(Boolean))];
  for (const userId of unique) {
    await notifyUser({ ...payload, userId });
  }
};

module.exports = { notifyUser, notifyUsers };
