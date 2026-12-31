const { z } = require('zod');

const createAdminNoteSchema = z.object({
  content: z.string().min(1, "Note content cannot be empty"),
});

const ADMIN_ROLES = ["SUPER_ADMIN", "SUPPORT_ADMIN", "FINANCE_ADMIN", "VERIFICATION_ADMIN", "MARKETPLACE_MODERATOR"];
const ADMIN_PASSWORD_MIN_LENGTH = 12;

const adminEmail = z
  .string({ error: "Email is required" })
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter a valid email address"));

const adminPassword = z
  .string({ error: "Password is required" })
  .min(ADMIN_PASSWORD_MIN_LENGTH, `Password must be at least ${ADMIN_PASSWORD_MIN_LENGTH} characters`)
  .max(128, "Password must be at most 128 characters");

const adminRole = z.enum(ADMIN_ROLES, { error: `Role must be one of ${ADMIN_ROLES.join(", ")}` });

const createAdminSchema = z.object({
  email: adminEmail,
  password: adminPassword,
  role: adminRole,
});

// Bootstrap defaults to SUPER_ADMIN: it's for when nobody can log in to create admins.
const bootstrapAdminSchema = z.object({
  email: adminEmail,
  password: adminPassword,
  role: adminRole.default("SUPER_ADMIN"),
});

const userModerationSchema = z.object({
  action: z.preprocess(
    (v) => (typeof v === "string" ? v.toUpperCase() : v),
    z.enum(['SUSPEND', 'RESTRICT', 'REACTIVATE', 'BAN'], {
      error: "Action must be SUSPEND, RESTRICT, REACTIVATE, or BAN",
    })
  ),
  reason: z.string({ error: "Reason is required" }).trim().min(1, "Reason is required").max(1000),
  notes: z.string().trim().max(2000).optional(),
});

module.exports = {
  ADMIN_ROLES,
  ADMIN_PASSWORD_MIN_LENGTH,
  createAdminSchema,
  bootstrapAdminSchema,
  createAdminNoteSchema,
  userModerationSchema,
};
