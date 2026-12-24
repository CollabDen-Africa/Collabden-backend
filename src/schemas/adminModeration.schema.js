const { z } = require("zod");

const upper = (v) => (typeof v === "string" ? v.trim().toUpperCase() : v);

const assignReportSchema = z.object({
  assignedAdminId: z.string().trim().min(1).nullable(),
});

const updateReportStatusSchema = z.object({
  status: z.preprocess(upper, z.enum(["OPEN", "REVIEWED"], { error: "status must be OPEN or REVIEWED (use /action to resolve)" })),
  reason: z.string().trim().max(1000).optional(),
});

const reportActionSchema = z.object({
  action: z.preprocess(
    upper,
    z.enum(["WARN_USER", "RESTRICT_USER", "SUSPEND_USER", "BAN_USER", "HIDE_CONTENT", "REMOVE_CONTENT", "DISMISS"], {
      error: "action must be WARN_USER, RESTRICT_USER, SUSPEND_USER, BAN_USER, HIDE_CONTENT, REMOVE_CONTENT or DISMISS",
    })
  ),
  reason: z.string({ error: "A reason is required" }).trim().min(1, "A reason is required").max(1000),
  notes: z.string().trim().max(2000).optional(),
  notifyTarget: z.boolean().optional().default(true),
  notifyReporter: z.boolean().optional().default(true),
  resolveRelated: z.boolean().optional().default(false),
});

module.exports = { assignReportSchema, updateReportStatusSchema, reportActionSchema };
