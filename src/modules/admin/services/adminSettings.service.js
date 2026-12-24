const prisma = require("../../../config/prismaClient");
const { SETTINGS_CATEGORY_MAP } = require("../../../config/constants");
const {
  invalidatePlatformUserSettingsCache,
  invalidatePlatformGeneralSettingsCache,
  invalidatePlatformMarketplaceSettingsCache,
  invalidatePlatformPaymentSettingsCache,
} = require("../../../services/platformSettings.service");
const { conflict } = require("../../../helpers/appError");

/**
 * Get current platform settings
 */
const getUserAccountSettings = async () => {
  let settings = await prisma.platformUserSettings.findUnique({
    where: { id: "singleton" },
  });

  if (!settings) {
    settings = await prisma.platformUserSettings.create({
      data: { id: "singleton" },
    });
  }

  return settings;
};

/**
 * Update one settings group (a singleton row) and write the audit trail:
 * one AdminAuditLog row for the request and one SettingsAuditLog row per
 * changed field, all carrying the optional `reason`. Values are compared as
 * strings in every group. Returns { settings, changedFields, significantChanges }.
 */
const updateSettingsGroup = async ({
  model,
  getCurrent,
  data,
  auditAction,
  defaultCategory,
  significantKeys = [],
  invalidate,
  auditContext = {},
}) => {
  const { reason, ...fields } = data;
  const currentSettings = await getCurrent();
  const cleanReason = reason ? String(reason).trim() || null : null;

  const result = await prisma.$transaction(async (tx) => {
    const updatedSettings = await tx[model].update({
      where: { id: "singleton" },
      data: { ...fields, updatedBy: auditContext.performedBy || null },
    });

    const changedFields = {};
    for (const key of Object.keys(fields)) {
      if (String(currentSettings[key]) !== String(updatedSettings[key])) {
        changedFields[key] = { old: currentSettings[key], new: updatedSettings[key] };
      }
    }

    if (Object.keys(changedFields).length > 0 && auditContext.performedBy) {
      await tx.adminAuditLog.create({
        data: {
          adminId: auditContext.performedBy,
          action: auditAction,
          reason: cleanReason,
          details: changedFields,
          ipAddress: auditContext.ipAddress || null,
          userAgent: auditContext.userAgent || null,
        },
      });

      for (const [key, { old: previousValue, new: newValue }] of Object.entries(changedFields)) {
        await tx.settingsAuditLog.create({
          data: {
            settingName: key,
            category: SETTINGS_CATEGORY_MAP[key] || defaultCategory,
            previousValue: String(previousValue ?? ""),
            newValue: String(newValue ?? ""),
            reason: cleanReason,
            adminId: auditContext.performedBy,
            ipAddress: auditContext.ipAddress || null,
            userAgent: auditContext.userAgent || null,
          },
        });
      }
    }

    return { updatedSettings, changedFields };
  });

  if (invalidate) invalidate();

  return {
    settings: result.updatedSettings,
    changedFields: result.changedFields,
    significantChanges: Object.keys(result.changedFields).filter((key) => significantKeys.includes(key)),
  };
};

/**
 * Update platform user/account settings and log audit trail
 */
const updateUserAccountSettings = (data, auditContext = {}) =>
  updateSettingsGroup({
    model: "platformUserSettings",
    getCurrent: getUserAccountSettings,
    data,
    auditAction: "USER_SETTINGS_UPDATED",
    defaultCategory: "General",
    significantKeys: ["maxFailedLoginsBeforeLock", "accountLockDuration", "allowAdminsToSuspend", "autoFlagUnusualActivity"],
    invalidate: invalidatePlatformUserSettingsCache,
    auditContext,
  });

const getSettingsAuditHistory = async (query = {}) => {
  const { page = 1, limit = 20, search, category, settingName, adminId, dateFrom, dateTo } = query;
  const skip = (page - 1) * limit;

  const where = {};

  if (category) {
    where.category = category;
  }
  
  if (settingName) {
    where.settingName = settingName;
  }

  if (adminId) {
    where.adminId = adminId;
  }

  if (dateFrom || dateTo) {
    where.performedAt = {};
    if (dateFrom) where.performedAt.gte = new Date(dateFrom);
    if (dateTo) where.performedAt.lte = new Date(dateTo);
  }

  if (search) {
    where.OR = [
      {
        admin: {
          email: {
            contains: search,
            mode: "insensitive",
          },
        },
      },
      {
        settingName: {
          contains: search,
          mode: "insensitive",
        }
      }
    ];
  }

  const [total, logs] = await Promise.all([
    prisma.settingsAuditLog.count({ where }),
    prisma.settingsAuditLog.findMany({
      where,
      skip: Number(skip),
      take: Number(limit),
      orderBy: { performedAt: "desc" },
      include: {
        admin: {
          select: {
            id: true,
            email: true,
            role: true,
          },
        },
      },
    }),
  ]);

  return {
    logs,
    total,
    page: Number(page),
    limit: Number(limit),
    totalPages: Math.ceil(total / limit),
  };
};


/**
 * Get current general platform settings
 */
const getGeneralPlatformSettings = async () => {
  let settings = await prisma.platformGeneralSettings.findUnique({
    where: { id: "singleton" },
  });

  if (!settings) {
    settings = await prisma.platformGeneralSettings.create({
      data: { id: "singleton" },
    });
  }

  return settings;
};

/**
 * Update general platform settings and log audit trail
 */
const updateGeneralPlatformSettings = (data, auditContext = {}) =>
  updateSettingsGroup({
    model: "platformGeneralSettings",
    getCurrent: getGeneralPlatformSettings,
    data,
    auditAction: "GENERAL_SETTINGS_UPDATED",
    defaultCategory: "General",
    significantKeys: ["maintenanceMode", "allowNewRegistrations", "enableMarketplace"],
    invalidate: invalidatePlatformGeneralSettingsCache,
    auditContext,
  });

/**
 * Get current notification settings (singleton, auto-created on first access)
 */
const getNotificationSettings = async () => {
  let settings = await prisma.platformNotificationSettings.findUnique({
    where: { id: "singleton" },
  });

  if (!settings) {
    settings = await prisma.platformNotificationSettings.create({
      data: { id: "singleton" },
    });
  }

  return settings;
};

/**
 * Partial-update notification settings and write per-field audit log entries
 */
const updateNotificationSettings = (data, auditContext = {}) =>
  updateSettingsGroup({
    model: "platformNotificationSettings",
    getCurrent: getNotificationSettings,
    data,
    auditAction: "NOTIFICATION_SETTINGS_UPDATED",
    defaultCategory: "Notification Settings",
    significantKeys: ["emailNotificationsEnabled", "inAppNotificationsEnabled", "systemAnnouncementsEnabled"],
    auditContext,
  });


const ANNOUNCEMENT_FIELDS = ["activeAnnouncementTitle", "activeAnnouncementBody", "activeAnnouncementType"];

const writeAnnouncementAudit = async (tx, { action, before, after, reason, auditContext }) => {
  if (!auditContext.performedBy) return;
  await tx.adminAuditLog.create({
    data: {
      adminId: auditContext.performedBy,
      action,
      reason: reason || null,
      details: { title: after.activeAnnouncementTitle, type: after.activeAnnouncementType },
      ipAddress: auditContext.ipAddress || null,
      userAgent: auditContext.userAgent || null,
    },
  });
  for (const key of ANNOUNCEMENT_FIELDS) {
    if (String(before[key] ?? "") === String(after[key] ?? "")) continue;
    await tx.settingsAuditLog.create({
      data: {
        settingName: key,
        category: "System Announcements",
        previousValue: String(before[key] ?? ""),
        newValue: String(after[key] ?? ""),
        reason: reason || null,
        adminId: auditContext.performedBy,
        ipAddress: auditContext.ipAddress || null,
        userAgent: auditContext.userAgent || null,
      },
    });
  }
};

const publishAnnouncement = async ({ title, body, type, reason }, auditContext = {}) => {
  const currentSettings = await getNotificationSettings();

  if (!currentSettings.systemAnnouncementsEnabled) {
    throw conflict(
      "System announcements are currently disabled. Enable them before publishing.",
      "ANNOUNCEMENTS_DISABLED"
    );
  }

  const result = await prisma.$transaction(async (tx) => {
    const updatedSettings = await tx.platformNotificationSettings.update({
      where: { id: "singleton" },
      data: {
        activeAnnouncementTitle: title,
        activeAnnouncementBody: body,
        activeAnnouncementType: type,
        announcementPublishedAt: new Date(),
        announcementPublishedBy: auditContext.performedBy || null,
        updatedBy: auditContext.performedBy || null,
      },
    });
    await writeAnnouncementAudit(tx, {
      action: "ANNOUNCEMENT_PUBLISHED",
      before: currentSettings,
      after: updatedSettings,
      reason,
      auditContext,
    });
    return updatedSettings;
  });

  return {
    message: "Announcement published successfully.",
    announcement: {
      title: result.activeAnnouncementTitle,
      body: result.activeAnnouncementBody,
      type: result.activeAnnouncementType,
      publishedAt: result.announcementPublishedAt,
    },
  };
};

/**
 * Remove the active announcement: clears title, body, publishedAt and
 * publishedBy, and writes an ANNOUNCEMENT_REMOVED audit row.
 */
const clearAnnouncement = async ({ reason } = {}, auditContext = {}) => {
  const currentSettings = await getNotificationSettings();
  if (!currentSettings.activeAnnouncementBody && !currentSettings.activeAnnouncementTitle) {
    throw conflict("There is no active announcement", "NO_ACTIVE_ANNOUNCEMENT");
  }

  await prisma.$transaction(async (tx) => {
    const updatedSettings = await tx.platformNotificationSettings.update({
      where: { id: "singleton" },
      data: {
        activeAnnouncementTitle: null,
        activeAnnouncementBody: null,
        announcementPublishedAt: null,
        announcementPublishedBy: null,
        updatedBy: auditContext.performedBy || null,
      },
    });
    await writeAnnouncementAudit(tx, {
      action: "ANNOUNCEMENT_REMOVED",
      before: currentSettings,
      after: updatedSettings,
      reason,
      auditContext,
    });
  });

  return { message: "Announcement removed.", announcement: null };
};


const previewNotification = (data) => {
  const { type, templateKey, variables = {} } = data;

  const TEMPLATE_DEFAULTS = {
    // Email templates
    notifyOnNewRegistration:  { subject: "Welcome to {{platformName}}!", body: "Hi {{userName}}, your account has been created." },
    notifyOnProjectInvite:    { subject: "You've been invited to a project", body: "Hi {{userName}}, {{inviterName}} has invited you to collaborate on {{projectName}}." },
    notifyOnPaymentReceived:  { subject: "Payment of {{amount}} received", body: "Hi {{userName}}, you've received a payment of {{amount}} for {{projectName}}." },
    notifyOnAccountFlagged:   { subject: "Account Notice", body: "Hi {{userName}}, your account has been flagged for review. Reason: {{reason}}." },
    // In-app templates
    notifyOnNewMessage:        { title: "New Message", body: "{{senderName}} sent you a message." },
    notifyOnConnectionRequest: { title: "Connection Request", body: "{{senderName}} wants to connect with you." },
    notifyOnProjectUpdate:     { title: "Project Updated", body: "{{projectName}} has been updated." },
    notifyOnMilestoneCompleted:{ title: "Milestone Completed", body: "Milestone '{{milestoneName}}' in {{projectName}} is complete." },
    // Announcement template
    announcement: { title: "{{announcementTitle}}", body: "{{announcementBody}}" },
  };

  const template = TEMPLATE_DEFAULTS[templateKey] || TEMPLATE_DEFAULTS["announcement"];

  const interpolate = (str) =>
    str.replace(/\{\{(\w+)\}\}/g, (_, key) => variables[key] ?? `{{${key}}}`);

  const rendered = {};
  for (const [k, v] of Object.entries(template)) {
    rendered[k] = interpolate(v);
  }

  return {
    channel: type,
    templateKey,
    preview: rendered,
    variables,
    note: "This is a preview only. No email or notification was sent.",
  };
};



const getMarketplaceSettings = async () => {
  let settings = await prisma.platformMarketplaceSettings.findUnique({
    where: { id: "singleton" },
  });

  if (!settings) {
    settings = await prisma.platformMarketplaceSettings.create({
      data: { id: "singleton" },
    });
  }

  return settings;
};


const updateMarketplaceSettings = (data, auditContext = {}) =>
  updateSettingsGroup({
    model: "platformMarketplaceSettings",
    getCurrent: getMarketplaceSettings,
    data,
    auditAction: "MARKETPLACE_SETTINGS_UPDATED",
    defaultCategory: "Marketplace Settings",
    significantKeys: ["allowBuyerRegistrations", "allowSellerRegistrations", "listingApprovalRequired", "searchEnabled"],
    invalidate: invalidatePlatformMarketplaceSettingsCache,
    auditContext,
  });

// ── Payment settings ─────────────────────────────────────────────────────────

const getPaymentSettings = async () =>
  prisma.platformPaymentSettings.upsert({ where: { id: "singleton" }, update: {}, create: { id: "singleton" } });

const updatePaymentSettings = (data, auditContext = {}) =>
  updateSettingsGroup({
    model: "platformPaymentSettings",
    getCurrent: getPaymentSettings,
    data,
    auditAction: "PAYMENT_SETTINGS_UPDATED",
    defaultCategory: "Payment Settings",
    significantKeys: [
      "platformFeePercent",
      "escrowProcessingFeePercent",
      "withdrawalApprovalThreshold",
      "minWithdrawalAmount",
      "maxWithdrawalAmount",
      "dailyWithdrawalLimit",
      "cardPaymentsEnabled",
      "bankTransferPaymentsEnabled",
      "ussdPaymentsEnabled",
      "walletPaymentsEnabled",
    ],
    invalidate: invalidatePlatformPaymentSettingsCache,
    auditContext,
  });

/** The fixed list of audit categories, with the settings in each. */
const getSettingsCategories = () => {
  const categories = {};
  for (const [setting, category] of Object.entries(SETTINGS_CATEGORY_MAP)) {
    (categories[category] = categories[category] || []).push(setting);
  }
  return Object.entries(categories).map(([name, settings]) => ({ name, settings }));
};

module.exports = {
  getUserAccountSettings,
  updateUserAccountSettings,
  getGeneralPlatformSettings,
  updateGeneralPlatformSettings,
  getNotificationSettings,
  updateNotificationSettings,
  publishAnnouncement,
  previewNotification,
  getMarketplaceSettings,
  updateMarketplaceSettings,
  getSettingsAuditHistory,
  clearAnnouncement,
  getPaymentSettings,
  updatePaymentSettings,
  getSettingsCategories,
};
