const { z } = require("zod");
const { searchQuery, termListQuery, booleanQuery } = require("./query.schema");
const { COLLABORATOR_SORTS } = require("../helpers/collaboratorCard");

/**
 * Query for the collaborator directory (GET /user/collaborators and /connected).
 * Paginated only when page or limit is sent; otherwise every match is returned
 * as a plain array, as before.
 */
const collaboratorListQuerySchema = z.object({
  name: searchQuery(100),
  skills: termListQuery("skills"),
  genres: termListQuery("genres"),
  role: termListQuery("role"),
  openToCollaborate: z
    .enum(["true", "false", "all"], { error: "openToCollaborate must be true, false or all." })
    .optional(),
  verified: booleanQuery("verified"),
  minRating: z
    .string()
    .optional()
    .transform((val) => (val === undefined || val === "" ? undefined : Number(val)))
    .pipe(
      z
        .number({ error: "minRating must be a number." })
        .min(1, { message: "minRating must be between 1 and 5." })
        .max(5, { message: "minRating must be between 1 and 5." })
        .optional()
    ),
  activeWithinDays: z
    .string()
    .optional()
    .transform((val) => (val === undefined || val === "" ? undefined : Number(val)))
    .pipe(
      z
        .number({ error: "activeWithinDays must be a number." })
        .int({ message: "activeWithinDays must be a whole number." })
        .min(1, { message: "activeWithinDays must be between 1 and 365." })
        .max(365, { message: "activeWithinDays must be between 1 and 365." })
        .optional()
    ),
  sort: z
    .enum(COLLABORATOR_SORTS, { error: `sort must be one of: ${COLLABORATOR_SORTS.join(", ")}.` })
    .optional()
    .default("newest"),
  page: z
    .string()
    .optional()
    .transform((val) => (val === undefined || val === "" ? undefined : Number(val)))
    .pipe(
      z.number({ error: "page must be a number." }).int({ message: "page must be a whole number." })
        .min(1, { message: "page must be 1 or more." }).optional()
    ),
  limit: z
    .string()
    .optional()
    .transform((val) => (val === undefined || val === "" ? undefined : Number(val)))
    .pipe(
      z.number({ error: "limit must be a number." }).int({ message: "limit must be a whole number." })
        .min(1, { message: "limit must be between 1 and 100." })
        .max(100, { message: "limit must be between 1 and 100." }).optional()
    ),
});

const updateAvailabilitySchema = z.object({
  openToCollaborate: z.boolean({
    required_error: "openToCollaborate status is required",
    invalid_type_error: "openToCollaborate must be a boolean",
  }),
});

module.exports = {
  collaboratorListQuerySchema,
  updateAvailabilitySchema,
};
