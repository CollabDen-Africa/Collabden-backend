const test = require("node:test");
const assert = require("node:assert/strict");
const { buildMarketplaceConditions, buildMarketplaceOrderBy } = require("../src/helpers/marketplaceFilters");
const { marketplaceQuerySchema } = require("../src/schemas/project.schema");

test("marketplace query: old names map to new ones, lists normalised, unknown params ignored", () => {
  const q = marketplaceQuerySchema.parse({ requirements: "Mixing", endDate: "2027-01-31", pricingType: "Fixed,VOLUNTEER", sortOrder: "DESC", excludeJoined: "true" });
  assert.deepEqual(q.skills, ["mixing"]);
  assert.equal(q.deadlineBefore, "2027-01-31");
  assert.deepEqual(q.pricingType, ["fixed", "volunteer"]);
  assert.equal(q.sortBy, "createdAt");
  assert.equal(q.sortOrder, "desc");
  assert.equal("excludeJoined" in q, false);
  assert.equal(marketplaceQuerySchema.parse({ skills: "a", requirements: "b" }).skills[0], "a");
});

test("marketplace query rejects bad values", () => {
  for (const bad of [{ sortBy: "relevance" }, { pricingType: "royalty" }, { minBudget: "-1" }, { minBudget: "10", maxBudget: "5" }, { limit: "101" }, { page: "0" }, { deadlineBefore: "soon" }, { sortOrder: "up" }]) {
    assert.equal(marketplaceQuerySchema.safeParse(bad).success, false, JSON.stringify(bad));
  }
});

test("marketplace conditions: pricing any-of ignoring case, budget range, WAT days", () => {
  const conditions = buildMarketplaceConditions({ pricingType: ["fixed", "volunteer"], minBudget: 1000, maxBudget: 5000, startDate: "2027-01-01", deadlineBefore: "2027-01-31" });
  assert.deepEqual(conditions[0], { OR: [{ pricingType: { equals: "fixed", mode: "insensitive" } }, { pricingType: { equals: "volunteer", mode: "insensitive" } }] });
  assert.deepEqual(conditions[1], { budget: { gte: 1000, lte: 5000 } });
  assert.equal(conditions[2].startDate.gte.toISOString(), "2026-12-31T23:00:00.000Z");
  assert.equal(conditions[3].endDate.lt.toISOString(), "2027-01-31T23:00:00.000Z");
  assert.deepEqual(buildMarketplaceConditions({}), []);
});

test("budget and deadline sorts put missing values last", () => {
  assert.deepEqual(buildMarketplaceOrderBy("budget", "desc")[0], { budget: { sort: "desc", nulls: "last" } });
  assert.deepEqual(buildMarketplaceOrderBy("endDate", "asc")[0], { endDate: { sort: "asc", nulls: "last" } });
  assert.deepEqual(buildMarketplaceOrderBy("name", "asc")[0], { name: "asc" });
});
