const {
  getUserNotifications,
  markAsRead,
  markAllAsRead,
  deleteNotification: deleteNotificationService,
  clearNotifications: clearNotificationsService,
} = require("../services/notification.service");

const getNotifications = async (req, res) => {
  try {
    const userId = req.user.id;
    const notifications = await getUserNotifications(userId);
    res.status(200).json(notifications);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

const markNotificationRead = async (req, res) => {
  try {
    const { id } = req.params;
    const notification = await markAsRead(id, req.user.id);
    res.status(200).json({
      message: "Notification marked as read",
      notification,
    });
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message });
  }
};

const markAllNotificationsRead = async (req, res) => {
  try {
    const userId = req.user.id;
    await markAllAsRead(userId);
    res.status(200).json({ message: "All notifications marked as read" });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

const deleteNotification = async (req, res) => {
  try {
    await deleteNotificationService(req.params.id, req.user.id);
    res.status(200).json({ message: "Notification deleted" });
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message });
  }
};

const clearNotifications = async (req, res) => {
  try {
    const deleted = await clearNotificationsService(req.user.id, req.body);
    res.status(200).json({ message: "Notifications cleared", deleted });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

module.exports = {
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  clearNotifications,
};
