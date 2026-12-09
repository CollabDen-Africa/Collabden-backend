const { z } = require("zod");

/**
 * Building blocks for validating query strings (every value arrives as a string).
 */

/** Optional comma-separated list of enum values, case-insensitive ("funding,withdrawal"). */
const enumListQuery = (values, name) =>
  z
    .string()
    .optional()
    .transform((val) =>
      val ? [...new Set(val.split(",").map((v) => v.trim().toUpperCase()).filter(Boolean))] : undefined
    )
    .pipe(
      z
        .array(z.enum(values, { error: `${name} must be any of: ${values.join(", ")}.` }))
        .optional()
    );

/** Optional whole number within [min, max], defaulting to `fallback`. */
const intQuery = (name, { min, max, fallback }) =>
  z
    .string()
    .optional()
    .transform((val) => (val ? Number(val) : fallback))
    .pipe(
      z
        .number({ error: `${name} must be a number.` })
        .int({ message: `${name} must be a whole number.` })
        .min(min, { message: `${name} must be between ${min} and ${max}.` })
        .max(max, { message: `${name} must be between ${min} and ${max}.` })
    );

/** Optional trimmed search text; blank becomes undefined. */
const searchQuery = (max = 100) =>
  z
    .string()
    .trim()
    .max(max, { message: `Search query must be at most ${max} characters.` })
    .optional()
    .transform((val) => val || undefined);

/** Express query → { data } or { errors } in the same shape validateRequest uses. */
const parseQuery = (schema, query) => {
  const result = schema.safeParse(query);
  if (result.success) return { data: result.data };
  return { errors: result.error.issues.map((issue) => issue.message) };
};

module.exports = {
  enumListQuery,
  intQuery,
  searchQuery,
  parseQuery,
};
