const {
  getPlatformGeneralSettings,
  getPlatformMarketplaceSettings,
} = require("../../../services/platformSettings.service");
const { MIN_ESCROW_AMOUNT, ESCROW_CURRENCY, REVIEW_PERIOD_DAYS } = require("../../../helpers/escrowTerms");

/**
 * Limits and rules the frontend needs before it submits a form, so it doesn't
 * hard-code values the backend enforces. Public: nothing here is sensitive.
 */
const getPublicConfig = async () => {
  const [general, marketplace] = await Promise.all([
    getPlatformGeneralSettings(),
    getPlatformMarketplaceSettings(),
  ]);

  return {
    currency: ESCROW_CURRENCY,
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
