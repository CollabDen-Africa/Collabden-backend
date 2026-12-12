/**
 * Project marketplace filters that map straight onto Prisma. Text matching over
 * the required roles and skills arrays needs SQL and lives in the service.
 * Pure (no Prisma client), so it can be unit tested.
 */

const { buildDateRange } = require("./walletReports");

const MARKETPLACE_SORT_FIELDS = ["createdAt", "updatedAt", "name", "startDate", "endDate", "budget"];

// Stored pricing types (owners' projects use these, in any case).
const PRICING_TYPES = ["fixed", "hourly", "volunteer"];

/**
 * Prisma conditions (to AND together) for pricing type, budget and dates.
 * A date-only value means the whole day in WAT: startDate from the start of that
 * day, deadlineBefore up to the end of it. Budget filters leave out projects
 * without a budget.
 */
const buildMarketplaceConditions = ({ pricingType, minBudget, maxBudget, startDate, deadlineBefore } = {}) => {
  const conditions = [];

  if (pricingType?.length) {
    conditions.push({
      OR: pricingType.map((type) => ({ pricingType: { equals: type, mode: "insensitive" } })),
    });
  }

  if (minBudget !== undefined || maxBudget !== undefined) {
    const budget = {};
    if (minBudget !== undefined) budget.gte = minBudget;
    if (maxBudget !== undefined) budget.lte = maxBudget;
    conditions.push({ budget });
  }

  if (startDate) conditions.push({ startDate: buildDateRange(startDate) });
  if (deadlineBefore) conditions.push({ endDate: buildDateRange(undefined, deadlineBefore) });

  return conditions;
};

/** Prisma orderBy; budget and deadline sort projects without one last. */
const buildMarketplaceOrderBy = (sortBy = "createdAt", sortOrder = "desc") => {
  const primary =
    sortBy === "budget" || sortBy === "endDate"
      ? { [sortBy]: { sort: sortOrder, nulls: "last" } }
      : { [sortBy]: sortOrder };
  return sortBy === "createdAt" ? [primary, { id: "asc" }] : [primary, { createdAt: "desc" }, { id: "asc" }];
};

module.exports = {
  MARKETPLACE_SORT_FIELDS,
  PRICING_TYPES,
  buildMarketplaceConditions,
  buildMarketplaceOrderBy,
};
