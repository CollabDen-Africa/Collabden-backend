const { z } = require("zod");
const { TRANSACTION_TYPES, TRANSACTION_STATUSES, buildDateRange } = require("../helpers/walletReports");

/**
 * Schema for initializing wallet funding via Flutterwave.
 * Minimum funding amount is ₦100.
 */
const initializeFundingSchema = z.object({
  amount: z
    .number({ required_error: "Amount is required" })
    .min(100, "Minimum funding amount is ₦100"),
  paymentMethod: z
    .enum(["card", "banktransfer", "ussd"], {
      required_error: "Payment method is required",
    }),
  redirectUrl: z
    .string()
    .url("Redirect URL must be a valid URL")
    .refine((value) => ["http:", "https:"].includes(new URL(value).protocol), {
      message: "Redirect URL must use HTTP or HTTPS",
    })
    .optional(),
});

/**
 * Schema for adding a bank account for withdrawals.
 */
const addBankAccountSchema = z.object({
  bankCode: z
    .string({ required_error: "Bank code is required" })
    .min(1, "Bank code is required"),
  accountNumber: z
    .string({ required_error: "Account number is required" })
    .length(10, "Account number must be 10 digits")
    .regex(/^\d+$/, "Account number must contain only digits"),
});

/**
 * Schema for requesting a withdrawal to a registered bank account.
 * Minimum withdrawal amount is ₦1,000.
 */
const requestWithdrawalSchema = z.object({
  bankAccountId: z
    .string({ required_error: "Bank account ID is required" })
    .min(1, "Bank account ID is required"),
  amount: z
    .number({ required_error: "Amount is required" })
    .min(1000, "Minimum withdrawal amount is ₦1,000"),
});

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

// A calendar date (YYYY-MM-DD, a whole day in WAT) or a full ISO date-time.
const dateQuery = (name) =>
  z
    .union([z.iso.date(), z.iso.datetime({ offset: true })], {
      error: `${name} must be a date (YYYY-MM-DD) or an ISO date-time.`,
    })
    .optional();

/**
 * GET /payments/transactions query: filters for the transaction history view.
 */
const transactionHistoryQuerySchema = z
  .object({
    type: enumListQuery(TRANSACTION_TYPES, "type"),
    status: enumListQuery(TRANSACTION_STATUSES, "status"),
    q: z
      .string()
      .trim()
      .max(100, { message: "Search query must be at most 100 characters." })
      .optional()
      .transform((val) => val || undefined),
    from: dateQuery("from"),
    to: dateQuery("to"),
    page: intQuery("page", { min: 1, max: 10000, fallback: 1 }),
    limit: intQuery("limit", { min: 1, max: 100, fallback: 20 }),
  })
  .refine(
    (query) => {
      if (!query.from || !query.to) return true;
      const range = buildDateRange(query.from, query.to);
      return range.lt ? range.gte < range.lt : range.gte <= range.lte;
    },
    { message: "from must be on or before to." }
  );

/**
 * GET /payments/earnings query: how many months the chart covers.
 */
const earningsQuerySchema = z.object({
  months: intQuery("months", { min: 1, max: 24, fallback: 6 }),
});

module.exports = {
  transactionHistoryQuerySchema,
  earningsQuerySchema,
  initializeFundingSchema,
  addBankAccountSchema,
  requestWithdrawalSchema,
};
