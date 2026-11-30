const { z } = require("zod");
const { SEARCH_TYPES } = require("../helpers/dashboardSearch");

const dashboardSearchQuerySchema = z.object({
  q: z
    .string({ error: "Search query (q) is required." })
    .trim()
    .min(2, { message: "Search query must be at least 2 characters." })
    .max(100, { message: "Search query must be at most 100 characters." }),
  limit: z
    .string()
    .optional()
    .transform((val) => (val ? parseInt(val, 10) : 5))
    .pipe(
      z
        .number({ error: "Limit must be a number." })
        .int()
        .min(1, { message: "Limit must be between 1 and 20." })
        .max(20, { message: "Limit must be between 1 and 20." })
    ),
  types: z
    .string()
    .optional()
    .transform((val) =>
      val
        ? [...new Set(val.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))]
        : SEARCH_TYPES
    )
    .pipe(
      z
        .array(z.enum(SEARCH_TYPES, { error: `Types must be any of: ${SEARCH_TYPES.join(", ")}.` }))
        .min(1, { message: `Types must be any of: ${SEARCH_TYPES.join(", ")}.` })
    ),
});

module.exports = {
  dashboardSearchQuerySchema,
};
