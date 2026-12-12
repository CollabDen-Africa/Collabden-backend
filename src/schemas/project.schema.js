const { z } = require("zod");
const { searchQuery, termListQuery } = require("./query.schema");
const { MARKETPLACE_SORT_FIELDS, PRICING_TYPES } = require("../helpers/marketplaceFilters");

const dateQuery = (name) =>
  z
    .union([z.iso.date(), z.iso.datetime({ offset: true })], {
      error: `${name} must be an ISO 8601 date (2027-01-31) or date-time.`,
    })
    .optional();

const amountQuery = (name) =>
  z
    .string()
    .optional()
    .transform((val) => (val === undefined || val === "" ? undefined : Number(val)))
    .pipe(z.number({ error: `${name} must be a number.` }).min(0, { message: `${name} can't be negative.` }).optional());

const wholeNumberQuery = (name, { min, max }) =>
  z
    .string()
    .optional()
    .transform((val) => (val === undefined || val === "" ? undefined : Number(val)))
    .pipe(
      z
        .number({ error: `${name} must be a number.` })
        .int({ message: `${name} must be a whole number.` })
        .min(min, { message: `${name} must be ${max ? `between ${min} and ${max}` : `${min} or more`}.` })
        .max(max ?? Number.MAX_SAFE_INTEGER, { message: `${name} must be between ${min} and ${max}.` })
        .optional()
    );

/**
 * Query for GET /projects/marketplace. Unknown parameters are ignored.
 * `requirements` is the older name for `skills`, and `endDate` the older name for `deadlineBefore`.
 */
const marketplaceQuerySchema = z
  .object({
    page: wholeNumberQuery("page", { min: 1 }),
    limit: wholeNumberQuery("limit", { min: 1, max: 100 }),
    genre: searchQuery(60),
    role: termListQuery("role"),
    skills: termListQuery("skills"),
    requirements: termListQuery("requirements"),
    search: searchQuery(100),
    pricingType: termListQuery("pricingType").pipe(
      z
        .array(z.enum(PRICING_TYPES, { error: `pricingType must be any of: ${PRICING_TYPES.join(", ")}.` }))
        .optional()
    ),
    minBudget: amountQuery("minBudget"),
    maxBudget: amountQuery("maxBudget"),
    startDate: dateQuery("startDate"),
    deadlineBefore: dateQuery("deadlineBefore"),
    endDate: dateQuery("endDate"),
    sortBy: z
      .enum(MARKETPLACE_SORT_FIELDS, { error: `sortBy must be one of: ${MARKETPLACE_SORT_FIELDS.join(", ")}.` })
      .optional()
      .default("createdAt"),
    sortOrder: z
      .string()
      .optional()
      .transform((val) => (val ? val.toLowerCase() : "desc"))
      .pipe(z.enum(["asc", "desc"], { error: "sortOrder must be asc or desc." })),
  })
  .refine((q) => q.minBudget === undefined || q.maxBudget === undefined || q.minBudget <= q.maxBudget, {
    error: "minBudget can't be more than maxBudget.",
  })
  .transform(({ requirements, endDate, skills, deadlineBefore, ...rest }) => ({
    ...rest,
    skills: skills || requirements,
    deadlineBefore: deadlineBefore || endDate,
  }));

module.exports = {
  marketplaceQuerySchema,
};
