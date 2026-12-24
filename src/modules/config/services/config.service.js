const prisma = require("../../../config/prismaClient");
const {
  getPlatformGeneralSettings,
  getPlatformMarketplaceSettings,
  getPlatformPaymentSettings,
} = require("../../../services/platformSettings.service");
const { MIN_ESCROW_AMOUNT, ESCROW_CURRENCY, REVIEW_PERIOD_DAYS } = require("../../../helpers/escrowTerms");

/**
 * Limits and rules the frontend needs before it submits a form, so it doesn't
 * hard-code values the backend enforces. Public: nothing here is sensitive.
 */
const getPublicConfig = async () => {
  const [general, marketplace, payments, notifications] = await Promise.all([
    getPlatformGeneralSettings(),
    getPlatformMarketplaceSettings(),
    getPlatformPaymentSettings(),
    prisma.platformNotificationSettings.findUnique({ where: { id: "singleton" } }),
  ]);

  const num = (v) => (v === null || v === undefined ? null : Number(v));
  const announcement =
    notifications?.systemAnnouncementsEnabled && notifications.activeAnnouncementBody
      ? {
          title: notifications.activeAnnouncementTitle,
          body: notifications.activeAnnouncementBody,
          type: notifications.activeAnnouncementType,
          publishedAt: notifications.announcementPublishedAt,
        }
      : null;

  return {
    currency: ESCROW_CURRENCY,
    platform: {
      name: general.platformName,
      tagline: general.tagline,
      website: general.platformWebsite,
      supportEmail: general.supportEmail,
      dateFormat: general.dateFormat,
      timezone: general.timezone,
      maintenanceMode: general.maintenanceMode,
    },
    // Active system announcement for the user-facing banner, or null.
    announcement,
    fees: {
      // Percentages of the amount. 0 means not charged (no fee is charged yet).
      platformFeePercent: num(payments.platformFeePercent),
      escrowProcessingFeePercent: num(payments.escrowProcessingFeePercent),
      disputeFeeAmount: num(payments.disputeFeeAmount),
    },
    withdrawals: {
      minAmount: num(payments.minWithdrawalAmount),
      maxAmount: num(payments.maxWithdrawalAmount),
      dailyLimit: num(payments.dailyWithdrawalLimit),
      approvalThreshold: num(payments.withdrawalApprovalThreshold),
      processingTime: payments.withdrawalProcessingTime,
    },
    paymentMethods: {
      card: payments.cardPaymentsEnabled,
      bankTransfer: payments.bankTransferPaymentsEnabled,
      ussd: payments.ussdPaymentsEnabled,
      wallet: payments.walletPaymentsEnabled,
    },
    escrow: {
      minAmount: MIN_ESCROW_AMOUNT,
      reviewPeriodDays: { ...REVIEW_PERIOD_DAYS },
    },
    marketplace: {
      enabled: general.enableMarketplace,
      minimumProjectBudget: marketplace.minimumProjectBudget,
      requireProjectBudget: marketplace.requireProjectBudget,
      requireProjectDeadline: marketplace.requireProjectDeadline,
      allowFixedPriceProjects: marketplace.allowFixedPriceProjects,
      allowHourlyProjects: marketplace.allowHourlyProjects,
      searchEnabled: marketplace.searchEnabled,
      skillSearchEnabled: marketplace.enableSkillBasedSearch,
      locationSearchEnabled: marketplace.enableLocationBasedSearch,
      showCollaboratorRatings: marketplace.showCollaboratorRatings,
      showCollaboratorReviews: marketplace.showCollaboratorReviews,
      resultsPerPage: marketplace.searchResultsPerPage,
    },
  };
};

module.exports = { getPublicConfig };
