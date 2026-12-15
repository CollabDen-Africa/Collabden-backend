const bcrypt = require("bcryptjs");
const prisma = require("../../../config/prismaClient");
const { hashSecret } = require("../../../helpers/adminBootstrap");

const httpError = (status, message) => Object.assign(new Error(message), { status });

/**
 * Create an admin with a bootstrap secret. The secret's hash is recorded in the same
 * transaction, and its unique index means a secret can only ever create one admin,
 * even with concurrent requests.
 */
const bootstrapAdmin = async ({ email, password, role }, secret, { ipAddress, userAgent } = {}) => {
  const secretHash = hashSecret(secret);

  const used = await prisma.adminBootstrapUse.findUnique({ where: { secretHash } });
  if (used) throw httpError(403, "This bootstrap secret has already been used. Set a new one to create another admin.");

  const existing = await prisma.adminUser.findUnique({ where: { email } });
  if (existing) throw httpError(409, "An admin with this email already exists.");

  const hashedPassword = await bcrypt.hash(password, 10);

  try {
    return await prisma.$transaction(async (tx) => {
      const admin = await tx.adminUser.create({
        data: { email, password: hashedPassword, role, accountStatus: "ACTIVE" },
        select: { id: true, email: true, role: true, accountStatus: true, isTwoFactorEnabled: true, createdAt: true },
      });

      await tx.adminBootstrapUse.create({
        data: { secretHash, adminId: admin.id, ipAddress, userAgent },
      });

      await tx.adminAuditLog.create({
        data: {
          adminId: admin.id,
          action: "ADMIN_BOOTSTRAPPED",
          details: { email: admin.email, role: admin.role },
          ipAddress,
          userAgent,
        },
      });

      return admin;
    });
  } catch (error) {
    // P2002: a concurrent request used the same secret (or email) first.
    if (error.code === "P2002") {
      const target = String(error.meta?.target || error.message);
      if (target.includes("secretHash")) {
        throw httpError(403, "This bootstrap secret has already been used. Set a new one to create another admin.");
      }
      throw httpError(409, "An admin with this email already exists.");
    }
    throw error;
  }
};

module.exports = { bootstrapAdmin };
