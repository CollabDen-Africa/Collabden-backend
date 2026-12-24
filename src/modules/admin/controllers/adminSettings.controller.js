const service = require("../services/adminSettings.service");
const { sendError, badRequest } = require("../../../helpers/appError");

/**
 * Helper to build the standard audit context from a request.
 */
const buildAuditContext = (req) => ({
  performedBy: req.user.id,
  ipAddress: req.ip || req.connection?.remoteAddress,
  userAgent: req.headers["user-agent"],
});

/** 400 when the body has nothing to change (a lone `reason` is not a change). */
const assertHasChanges = (body) => {
  const keys = Object.keys(body || {}).filter((k) => k !== "reason");
  if (keys.length === 0) throw badRequest("No data provided to update.", "NO_CHANGES");
};

/**
 * Warnings for changes with platform-wide impact, keyed by setting.
 * Each is a function of the saved settings, returning a message or null.
 */
const SIGNIFICANT_WARNINGS = {
  // Account restrictions
  maxFailedLoginsBeforeLock: () => "Account lockout rules changed for every user.",
  accountLockDuration: () => "Account lockout duration changed for every user.",
  allowAdminsToSuspend: (s) => (s.allowAdminsToSuspend ? null : "Admins can no longer suspend accounts."),
  autoFlagUnusualActivity: (s) => (s.autoFlagUnusualActivity ? null : "Unusual activity will no longer be flagged automatically."),
  // General
  maintenanceMode: (s) => (s.maintenanceMode ? "Maintenance mode is now ENABLED. All users will be shown a maintenance page." : "Maintenance mode is now disabled."),
  allowNewRegistrations: (s) => (s.allowNewRegistrations ? null : "New user registrations are now DISABLED. Existing users are unaffected."),
  enableMarketplace: (s) => (s.enableMarketplace ? "The marketplace is enabled again." : "The marketplace is now DISABLED. Listings are hidden from every user."),
  // Notifications
  emailNotificationsEnabled: (s) => (s.emailNotificationsEnabled ? null : "All platform emails are now DISABLED."),
  inAppNotificationsEnabled: (s) => (s.inAppNotificationsEnabled ? null : "All in-app notifications are now DISABLED."),
  systemAnnouncementsEnabled: (s) => (s.systemAnnouncementsEnabled ? null : "System announcements are now DISABLED; the active announcement is no longer shown."),
  // Marketplace
  allowBuyerRegistrations: (s) => (s.allowBuyerRegistrations ? null : "Buyer registrations are now DISABLED. New users cannot register as buyers."),
  allowSellerRegistrations: (s) => (s.allowSellerRegistrations ? null : "Seller registrations are now DISABLED. New users cannot register as sellers."),
  listingApprovalRequired: (s) =>
    s.listingApprovalRequired
      ? "New marketplace listings now need admin approval before they are visible."
      : "Listing approval is now OFF. New listings go live without review.",
  searchEnabled: (s) => (s.searchEnabled ? null : "Marketplace search is now DISABLED. Users cannot discover listings via search."),
  // Payments
  platformFeePercent: (s) => `The platform fee is now ${Number(s.platformFeePercent)}%.`,
  escrowProcessingFeePercent: (s) => `The escrow processing fee is now ${Number(s.escrowProcessingFeePercent)}%.`,
  withdrawalApprovalThreshold: (s) =>
    s.withdrawalApprovalThreshold === null
      ? "Withdrawals no longer wait for admin approval."
      : `Withdrawals above ₦${Number(s.withdrawalApprovalThreshold).toLocaleString()} now wait for admin approval.`,
  minWithdrawalAmount: (s) => `The minimum withdrawal is now ₦${Number(s.minWithdrawalAmount).toLocaleString()}.`,
  maxWithdrawalAmount: (s) => (s.maxWithdrawalAmount === null ? "There is no longer a maximum withdrawal." : `The maximum withdrawal is now ₦${Number(s.maxWithdrawalAmount).toLocaleString()}.`),
  dailyWithdrawalLimit: (s) => (s.dailyWithdrawalLimit === null ? "There is no longer a daily withdrawal limit." : `The daily withdrawal limit is now ₦${Number(s.dailyWithdrawalLimit).toLocaleString()}.`),
  cardPaymentsEnabled: (s) => (s.cardPaymentsEnabled ? null : "Card payments are now DISABLED."),
  bankTransferPaymentsEnabled: (s) => (s.bankTransferPaymentsEnabled ? null : "Bank transfer payments are now DISABLED."),
  ussdPaymentsEnabled: (s) => (s.ussdPaymentsEnabled ? null : "USSD payments are now DISABLED."),
  walletPaymentsEnabled: (s) => (s.walletPaymentsEnabled ? null : "Wallet payments are now DISABLED."),
};

/** Response for an update: settings, significantChanges, warnings[] and warning (first one). */
const updateResponse = (message, { settings, significantChanges, changedFields }) => {
  const warnings = significantChanges
    .map((key) => SIGNIFICANT_WARNINGS[key]?.(settings))
    .filter(Boolean);
  const response = { message, settings, changedFields: Object.keys(changedFields || {}), significantChanges, warnings };
  if (warnings.length > 0) response.warning = warnings[0];
  return response;
};

const getter = (fn, failure) => async (req, res) => {
  try {
    res.status(200).json(await fn());
  } catch (error) {
    sendError(res, error, failure);
  }
};

const updater = (fn, message, failure) => async (req, res) => {
  try {
    assertHasChanges(req.body);
    const result = await fn(req.body, buildAuditContext(req));
    res.status(200).json(updateResponse(message, result));
  } catch (error) {
    sendError(res, error, failure);
  }
};

const getUserAccountSettingsController = getter(service.getUserAccountSettings, "Failed to fetch settings.");
const updateUserAccountSettingsController = updater(service.updateUserAccountSettings, "Settings updated successfully.", "Failed to update settings.");

const getGeneralPlatformSettingsController = getter(service.getGeneralPlatformSettings, "Failed to fetch settings.");
const updateGeneralPlatformSettingsController = updater(service.updateGeneralPlatformSettings, "General settings updated successfully.", "Failed to update settings.");

const getNotificationSettingsController = getter(service.getNotificationSettings, "Failed to fetch notification settings.");
const updateNotificationSettingsController = updater(service.updateNotificationSettings, "Notification settings updated successfully.", "Failed to update notification settings.");

const getMarketplaceSettingsController = getter(service.getMarketplaceSettings, "Failed to fetch marketplace settings.");
const updateMarketplaceSettingsController = updater(service.updateMarketplaceSettings, "Marketplace settings updated successfully.", "Failed to update marketplace settings.");

const getPaymentSettingsController = getter(service.getPaymentSettings, "Failed to fetch payment settings.");
const updatePaymentSettingsController = updater(service.updatePaymentSettings, "Payment settings updated successfully.", "Failed to update payment settings.");

const getSettingsAuditHistoryController = async (req, res) => {
  try {
    res.status(200).json(await service.getSettingsAuditHistory(req.query));
  } catch (error) {
    sendError(res, error, "Failed to fetch audit history.");
  }
};

const getSettingsCategoriesController = (req, res) => {
  res.status(200).json({ categories: service.getSettingsCategories() });
};

const publishAnnouncementController = async (req, res) => {
  try {
    const { title, body, type, reason } = req.body;
    res.status(200).json(await service.publishAnnouncement({ title, body, type, reason }, buildAuditContext(req)));
  } catch (error) {
    sendError(res, error, "Failed to publish announcement.");
  }
};

const clearAnnouncementController = async (req, res) => {
  try {
    res.status(200).json(await service.clearAnnouncement(req.body || {}, buildAuditContext(req)));
  } catch (error) {
    sendError(res, error, "Failed to remove announcement.");
  }
};

const previewNotificationController = (req, res) => {
  try {
    res.status(200).json(service.previewNotification(req.body));
  } catch (error) {
    sendError(res, error, "Failed to generate preview.");
  }
};

module.exports = {
  getUserAccountSettingsController,
  updateUserAccountSettingsController,
  getGeneralPlatformSettingsController,
  updateGeneralPlatformSettingsController,
  getNotificationSettingsController,
  updateNotificationSettingsController,
  publishAnnouncementController,
  clearAnnouncementController,
  previewNotificationController,
  getMarketplaceSettingsController,
  updateMarketplaceSettingsController,
  getPaymentSettingsController,
  updatePaymentSettingsController,
  getSettingsAuditHistoryController,
  getSettingsCategoriesController,
};
