const { z } = require("zod");

const DISPUTE_STATUSES = ["OPEN", "UNDER_REVIEW", "AWAITING_RESPONSE", "RESOLVED", "CLOSED"];
const PARTY_RECIPIENTS = ["COMPLAINANT", "RESPONDENT", "BOTH"];
const DECISION_OUTCOMES = ["CLIENT", "COLLABORATOR", "SPLIT", "NONE"];

const upper = (v) => (typeof v === "string" ? v.toUpperCase() : v);

const getDisputesQuerySchema = z.object({
  page: z.string().optional().transform((val) => (val ? parseInt(val, 10) : 1)),
  limit: z.string().optional().transform((val) => (val ? parseInt(val, 10) : 10)),
  search: z.string().optional(),
  status: z.enum([...DISPUTE_STATUSES, "All"]).optional(),
  category: z
    .enum(["PAYMENT", "ESCROW_MILESTONE", "AGREEMENT_RELATED", "PROJECT_COLLABORATION", "USER_CONDUCT", "All"])
    .optional(),
  dateStart: z.string().optional(),
  dateEnd: z.string().optional(),
  // an admin id, "unassigned" or "me"
  assignedAdminId: z.string().optional(),
  sortBy: z.enum(["createdAt", "status", "reason", "category", "amount"]).optional().default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
});

const updateDisputeStatusSchema = z.object({
  status: z.preprocess(upper, z.enum(DISPUTE_STATUSES, { error: `Status must be one of ${DISPUTE_STATUSES.join(", ")}` })),
  reason: z.string().trim().max(1000).optional(),
});

const assignDisputeSchema = z.object({
  adminId: z.string().nullable().optional(),
});

// The frontend sends { content }; { note } is accepted from older clients.
const createDisputeNoteSchema = z
  .object({
    content: z.string().trim().min(1).max(5000).optional(),
    note: z.string().trim().min(1).max(5000).optional(),
  })
  .refine((v) => v.content || v.note, { message: "Note content cannot be empty" })
  .transform((v) => ({ content: v.content || v.note }));

const createDisputeMessageSchema = z.object({
  message: z.string().trim().min(1, "Message content cannot be empty").max(5000),
  recipient: z
    .preprocess(upper, z.enum(PARTY_RECIPIENTS, { error: "recipient must be COMPLAINANT, RESPONDENT or BOTH" }))
    .optional()
    .default("BOTH"),
  attachments: z.array(z.any()).optional().default([]),
  isInternal: z.boolean().optional().default(false),
});

// New shape { requestedFrom: COMPLAINANT|RESPONDENT|BOTH, deadline, description };
// the older { requestedFrom: <userId>, requestDetails, dueDate } still works.
const requestEvidenceSchema = z
  .object({
    requestedFrom: z.string().min(1, "requestedFrom is required"),
    description: z.string().trim().max(5000).optional(),
    requestDetails: z.string().trim().max(5000).optional(),
    deadline: z.string().optional(),
    dueDate: z.string().optional(),
  })
  .refine((v) => (v.description || v.requestDetails || "").length > 0, { message: "description is required" })
  .transform((v) => ({
    requestedFrom: PARTY_RECIPIENTS.includes(String(v.requestedFrom).toUpperCase())
      ? String(v.requestedFrom).toUpperCase()
      : v.requestedFrom,
    description: v.description || v.requestDetails,
    deadline: v.deadline || v.dueDate || null,
  }));

const amount = z.coerce.number().min(0, "Amounts cannot be negative").optional().nullable();

const createDisputeDecisionSchema = z
  .object({
    favoredParty: z.preprocess(upper, z.enum(DECISION_OUTCOMES)).optional(),
    outcome: z.preprocess(upper, z.enum(DECISION_OUTCOMES)).optional(),
    resolutionSummary: z.string().trim().min(1, "Resolution summary is required").max(5000),
    supportingNotes: z.string().trim().max(5000).optional(),
    notifyParties: z.boolean().optional().default(true),
    clientRefundAmount: amount,
    collaboratorPayoutAmount: amount,
    financialAdjustment: z.record(z.string(), z.any()).optional().default({}),
  })
  .refine((v) => v.favoredParty || v.outcome, {
    message: `favoredParty must be one of ${DECISION_OUTCOMES.join(", ")}`,
  });

module.exports = {
  DISPUTE_STATUSES,
  PARTY_RECIPIENTS,
  DECISION_OUTCOMES,
  getDisputesQuerySchema,
  updateDisputeStatusSchema,
  assignDisputeSchema,
  createDisputeNoteSchema,
  createDisputeMessageSchema,
  requestEvidenceSchema,
  createDisputeDecisionSchema,
};
