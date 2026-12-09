const { z } = require("zod");
const { enumListQuery, intQuery, searchQuery } = require("./query.schema");

const FEEDBACK_CATEGORIES = ["GENERAL", "BUG", "USABILITY", "PAYMENTS", "OTHER"];
const FEEDBACK_STATUSES = ["NEW", "REVIEWED", "CLOSED"];
const FEATURE_REQUEST_STATUSES = ["OPEN", "UNDER_REVIEW", "PLANNED", "IN_PROGRESS", "DONE", "DECLINED"];

const text = (name, min, max) =>
  z
    .string({ error: `${name} is required.` })
    .trim()
    .min(min, { message: `${name} must be at least ${min} characters.` })
    .max(max, { message: `${name} must be at most ${max} characters.` });

const upperEnum = (values, name) =>
  z
    .string()
    .transform((val) => val.trim().toUpperCase())
    .pipe(z.enum(values, { error: `${name} must be one of: ${values.join(", ")}.` }));

const adminNote = z
  .string()
  .trim()
  .max(2000, { message: "adminNote must be at most 2000 characters." })
  .nullable()
  .optional()
  .transform((val) => (val === "" ? null : val));

// ─── User ───────────────────────────────────────────────────────────────────

const createFeedbackSchema = z.object({
  subject: text("Subject", 3, 150),
  message: text("Message", 10, 5000),
  rating: z
    .number({ error: "Rating must be a number from 1 to 5." })
    .int({ message: "Rating must be a whole number from 1 to 5." })
    .min(1, { message: "Rating must be from 1 to 5." })
    .max(5, { message: "Rating must be from 1 to 5." })
    .optional(),
  category: upperEnum(FEEDBACK_CATEGORIES, "category").optional(),
});

const myFeedbackQuerySchema = z.object({
  page: intQuery("page", { min: 1, max: 10000, fallback: 1 }),
  limit: intQuery("limit", { min: 1, max: 50, fallback: 20 }),
});

const createFeatureRequestSchema = z.object({
  title: text("Title", 5, 120),
  description: text("Description", 10, 3000),
});

const featureRequestListQuerySchema = z.object({
  sort: z
    .string()
    .optional()
    .transform((val) => (val ? val.trim().toLowerCase() : "top"))
    .pipe(z.enum(["top", "new"], { error: "sort must be top or new." })),
  status: enumListQuery(FEATURE_REQUEST_STATUSES, "status"),
  q: searchQuery(100),
  mine: z
    .enum(["true", "false"], { error: "mine must be true or false." })
    .optional()
    .transform((val) => val === "true"),
  page: intQuery("page", { min: 1, max: 10000, fallback: 1 }),
  limit: intQuery("limit", { min: 1, max: 50, fallback: 20 }),
});

// ─── Admin ──────────────────────────────────────────────────────────────────

const adminFeedbackListQuerySchema = z.object({
  status: enumListQuery(FEEDBACK_STATUSES, "status"),
  category: enumListQuery(FEEDBACK_CATEGORIES, "category"),
  q: searchQuery(100),
  page: intQuery("page", { min: 1, max: 10000, fallback: 1 }),
  limit: intQuery("limit", { min: 1, max: 100, fallback: 20 }),
});

const atLeastOne = (body) => body.status !== undefined || body.adminNote !== undefined;

const updateFeedbackSchema = z
  .object({
    status: upperEnum(FEEDBACK_STATUSES, "status").optional(),
    adminNote,
  })
  .refine(atLeastOne, { message: "Send a status, an adminNote, or both." });

const updateFeatureRequestSchema = z
  .object({
    status: upperEnum(FEATURE_REQUEST_STATUSES, "status").optional(),
    adminNote,
  })
  .refine(atLeastOne, { message: "Send a status, an adminNote, or both." });

module.exports = {
  FEEDBACK_CATEGORIES,
  FEEDBACK_STATUSES,
  FEATURE_REQUEST_STATUSES,
  createFeedbackSchema,
  myFeedbackQuerySchema,
  createFeatureRequestSchema,
  featureRequestListQuerySchema,
  adminFeedbackListQuerySchema,
  updateFeedbackSchema,
  updateFeatureRequestSchema,
};
