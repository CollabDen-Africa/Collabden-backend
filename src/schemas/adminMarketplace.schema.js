const { z } = require("zod");

const moderateMarketplaceProfileSchema = z.object({
  action: z.preprocess((v) => (typeof v === "string" ? v.toUpperCase() : v), z.enum(["RESTRICT", "HIDE", "REMOVE", "RESTORE", "SUSPEND"], {
    error: "Action must be RESTRICT, HIDE, REMOVE or RESTORE",
  })),
  reason: z.string().min(1, "Reason is required"),
  notes: z.string().max(2000).optional(),
  notifyUser: z.boolean().optional().default(true),
});

const moderateMarketplaceProjectSchema = z.object({
  action: z.preprocess((v) => (typeof v === "string" ? v.toUpperCase() : v), z.enum(["RESTRICT", "HIDE", "REMOVE", "RESTORE", "APPROVE", "REJECT"], {
    error: "Action must be RESTRICT, HIDE, REMOVE, RESTORE, APPROVE or REJECT",
  })),
  reason: z.string().min(1, "Reason is required"),
  notes: z.string().max(2000).optional(),
  notifyOwner: z.boolean().optional().default(true),
});

const updateMarketplaceReportStatusSchema = z.object({
  status: z.enum(["OPEN", "REVIEWED", "ACTION_TAKEN", "DISMISSED"], {
    error: "Status must be OPEN, REVIEWED, ACTION_TAKEN, or DISMISSED",
  }),
});

const createMarketplaceNoteSchema = z.object({
  content: z.string().min(1, "Note content cannot be empty"),
  targetUserId: z.string().optional(),
  targetProjectId: z.string().optional(),
});

module.exports = {
  moderateMarketplaceProfileSchema,
  moderateMarketplaceProjectSchema,
  updateMarketplaceReportStatusSchema,
  createMarketplaceNoteSchema,
};
