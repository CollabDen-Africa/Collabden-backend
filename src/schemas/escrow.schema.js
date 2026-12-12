const { z } = require("zod");
const { MIN_ESCROW_AMOUNT, REVIEW_PERIOD_DAYS } = require("../helpers/escrowTerms");
const { isFundingDeadlineOnOrAfterToday } = require("../helpers/fundingDeadline");

// The day the owner plans to fund by: an ISO date or date-time, today (WAT) or later.
const fundingDeadlineField = z
  .union([z.iso.datetime({ offset: true }), z.iso.date()], {
    error: "fundingDeadline must be an ISO 8601 date (2027-01-20) or date-time",
  })
  .refine((value) => isFundingDeadlineOnOrAfterToday(value), {
    error: "fundingDeadline can't be in the past",
  });

const minEscrowMessage = `Minimum escrow amount is ₦${MIN_ESCROW_AMOUNT.toLocaleString("en-NG")}`;

/**
 * Schema for configuring a new escrow on a project.
 * Validates total amount, collaborator allocations, milestones, and agreement linkage.
 * Milestones support multiple collaboratorIds — each collaborator tied to a milestone
 * receives the full milestone amount when approved.
 */
const configureEscrowSchema = z.object({
  totalAmount: z
    .number({ required_error: "Total escrow amount is required" })
    .min(MIN_ESCROW_AMOUNT, minEscrowMessage),
  agreementId: z
    .string({ required_error: "Agreement ID is required" })
    .min(1, "Agreement ID is required"),
  reviewPeriodDays: z
    .number()
    .int()
    .min(REVIEW_PERIOD_DAYS.min, `Review period must be at least ${REVIEW_PERIOD_DAYS.min} day`)
    .max(REVIEW_PERIOD_DAYS.max, `Review period cannot exceed ${REVIEW_PERIOD_DAYS.max} days`)
    .optional()
    .default(REVIEW_PERIOD_DAYS.default),
  fundingDeadline: fundingDeadlineField.optional(),
  milestones: z
    .array(
      z.object({
        title: z
          .string({ required_error: "Milestone title is required" })
          .min(1, "Milestone title is required"),
        description: z.string().optional(),
        amount: z
          .number({ required_error: "Milestone amount is required" })
          .min(1, "Milestone amount must be positive"),
        dueDate: z.string().datetime().optional(),
        collaboratorIds: z
          .array(
            z.string({ required_error: "Collaborator ID is required" })
              .min(1, "Collaborator ID cannot be empty")
          )
          .min(1, "At least one collaborator must be assigned to each milestone"),
      })
    )
    .min(1, "At least one milestone is required"),
});

/**
 * Schema for editing escrow terms before funding. Milestones and totalAmount
 * replace the existing terms wholesale; reviewPeriodDays, agreementId and
 * fundingDeadline keep their current values when omitted.
 */
const updateEscrowSchema = configureEscrowSchema.extend({
  agreementId: z.string().min(1, "Agreement ID cannot be empty").optional(),
  // Omit to keep the current deadline, null to remove it.
  fundingDeadline: fundingDeadlineField.nullable().optional(),
  reviewPeriodDays: z
    .number()
    .int()
    .min(REVIEW_PERIOD_DAYS.min, `Review period must be at least ${REVIEW_PERIOD_DAYS.min} day`)
    .max(REVIEW_PERIOD_DAYS.max, `Review period cannot exceed ${REVIEW_PERIOD_DAYS.max} days`)
    .optional(),
});

/**
 * Schema for approving, requesting changes, or rejecting an escrow proposal.
 */
const approveEscrowSchema = z.object({
  status: z.enum(["APPROVED", "CHANGES_REQUESTED", "REJECTED"], {
    required_error: "Approval status is required",
  }),
  comment: z.string().optional(),
});

/**
 * Schema for submitting a milestone with supporting evidence.
 */
const submitMilestoneSchema = z.object({
  evidence: z.object({
    files: z.array(z.string()).optional().default([]),
    links: z.array(z.string().url("Each link must be a valid URL")).optional().default([]),
    documents: z.array(z.string()).optional().default([]),
    comment: z.string().optional().default(""),
  }),
});

/**
 * Schema for moving a funded milestone's due date. Must be in the future.
 */
const updateMilestoneDueDateSchema = z.object({
  dueDate: z
    .union([z.iso.datetime({ offset: true }), z.iso.date()], {
      error: "dueDate must be an ISO 8601 date (2027-01-20) or date-time",
    })
    .refine((value) => new Date(value).getTime() > Date.now(), {
      error: "dueDate must be in the future",
    }),
});

/**
 * Schema for disputing a milestone.
 */
const disputeMilestoneSchema = z.object({
  reason: z
    .string({ required_error: "Dispute reason is required" })
    .min(10, "Dispute reason must be at least 10 characters"),
});

/**
 * Schema for admin resolution of an escrow dispute.
 */
const resolveDisputeSchema = z.object({
  resolution: z.enum(["APPROVE_RELEASE", "REJECT"], {
    required_error: "Resolution action is required",
  }),
  adminComment: z
    .string({ required_error: "Admin comment is required" })
    .min(5, "Admin comment must be at least 5 characters"),
});

module.exports = {
  configureEscrowSchema,
  updateEscrowSchema,
  approveEscrowSchema,
  submitMilestoneSchema,
  updateMilestoneDueDateSchema,
  disputeMilestoneSchema,
  resolveDisputeSchema,
};
