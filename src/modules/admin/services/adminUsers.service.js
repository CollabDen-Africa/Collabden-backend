const prisma = require("../../../config/prismaClient");
const bcrypt = require("bcryptjs");
const { publishEvent } = require("../../../events/publisher");
const EVENT_TYPES = require("../../../events/eventTypes");
const { badRequest, notFound, conflict } = require("../../../helpers/appError");
const { ADMIN_AUDIT_ACTIONS, ADMIN_AUDIT_TARGETS, logAdminAction } = require("../../../helpers/adminAudit");

const createAdmin = async ({ email, password, role }, auditContext = {}) => {
  const existingAdmin = await prisma.adminUser.findUnique({
    where: { email },
  });

  if (existingAdmin) {
    throw new Error("Admin user with this email already exists.");
  }

  const hashedPassword = await bcrypt.hash(password, 10);

  const newAdmin = await prisma.$transaction(async (tx) => {
    const admin = await tx.adminUser.create({
      data: {
        email,
        password: hashedPassword,
        role,
      },
      select: {
        id: true,
        email: true,
        role: true,
        accountStatus: true,
        createdAt: true,
      },
    });

    // Record admin creation in audit log
    if (auditContext.performedBy) {
      await tx.adminAuditLog.create({
        data: {
          adminId: auditContext.performedBy,
          action: "ADMIN_CREATED",
          details: {
            createdAdminId: admin.id,
            email: admin.email,
            role: admin.role,
          },
          ipAddress: auditContext.ipAddress || null,
          userAgent: auditContext.userAgent || null,
        },
      });
    }

    return admin;
  });

  return newAdmin;
};

const getAdmins = async () => {
  return await prisma.adminUser.findMany({
    select: {
      id: true,
      email: true,
      role: true,
      accountStatus: true,
      lastActiveAt: true,
      createdAt: true
    },
    orderBy: { createdAt: "desc" }
  });
};

const getAdminById = async (id) => {
  const admin = await prisma.adminUser.findUnique({
    where: { id },
    select: {
      id: true,
      email: true,
      role: true,
      accountStatus: true,
      lastActiveAt: true,
      createdAt: true
    }
  });

  if (!admin) {
    throw new Error("Admin user not found");
  }

  return admin;
};

const updateAdmin = async (id, updateData, auditContext = {}) => {
  const admin = await prisma.adminUser.findUnique({ where: { id } });
  if (!admin) {
    throw new Error("Admin user not found");
  }

  // Prevent an admin from changing their own role
  if (updateData.role && auditContext.performedBy === id) {
    throw new Error(
      "You cannot change your own role. Another SUPER_ADMIN must perform this action."
    );
  }

  // Prevent changing the last SUPER_ADMIN's role away from SUPER_ADMIN
  if (
    updateData.role &&
    admin.role === "SUPER_ADMIN" &&
    updateData.role !== "SUPER_ADMIN"
  ) {
    const activeSuperAdminCount = await prisma.adminUser.count({
      where: {
        role: "SUPER_ADMIN",
        accountStatus: "ACTIVE",
      },
    });

    if (activeSuperAdminCount <= 1) {
      throw new Error(
        "Cannot change role: This is the last active SUPER_ADMIN. Promote another admin first."
      );
    }
  }

  return await prisma.$transaction(async (tx) => {
    const updatedAdmin = await tx.adminUser.update({
      where: { id },
      data: updateData,
      select: {
        id: true,
        email: true,
        role: true,
        accountStatus: true,
        updatedAt: true,
      },
    });

    // Record role/status change in audit log
    if (auditContext.performedBy) {
      const changes = {};
      if (updateData.role && updateData.role !== admin.role) {
        changes.role = { from: admin.role, to: updateData.role };
      }
      if (
        updateData.accountStatus &&
        updateData.accountStatus !== admin.accountStatus
      ) {
        changes.accountStatus = {
          from: admin.accountStatus,
          to: updateData.accountStatus,
        };
      }

      if (Object.keys(changes).length > 0) {
        await tx.adminAuditLog.create({
          data: {
            adminId: auditContext.performedBy,
            action: "ADMIN_UPDATED",
            details: {
              targetAdminId: id,
              targetEmail: admin.email,
              changes,
            },
            ipAddress: auditContext.ipAddress || null,
            userAgent: auditContext.userAgent || null,
          },
        });
      }
    }

    return updatedAdmin;
  });
};

const deactivateAdmin = async (id, requestingAdminId, auditContext = {}) => {
  if (id === requestingAdminId) {
    throw new Error(
      "You cannot deactivate your own account. Another SUPER_ADMIN must perform this action."
    );
  }

  const admin = await prisma.adminUser.findUnique({ where: { id } });
  if (!admin) {
    throw new Error("Admin user not found");
  }

  // Prevent deactivating the last active SUPER_ADMIN
  if (admin.role === "SUPER_ADMIN") {
    const activeSuperAdminCount = await prisma.adminUser.count({
      where: {
        role: "SUPER_ADMIN",
        accountStatus: "ACTIVE",
      },
    });

    if (activeSuperAdminCount <= 1) {
      throw new Error(
        "Cannot deactivate: This is the last active SUPER_ADMIN. Promote another admin first."
      );
    }
  }

  return await prisma.$transaction(async (tx) => {
    const deactivatedAdmin = await tx.adminUser.update({
      where: { id },
      data: {
        accountStatus: "DEACTIVATED",
        tokenVersion: { increment: 1 }, // Invalidate current sessions
      },
      select: {
        id: true,
        email: true,
        role: true,
        accountStatus: true,
      },
    });

    // Record deactivation in audit log
    if (auditContext.performedBy) {
      await tx.adminAuditLog.create({
        data: {
          adminId: auditContext.performedBy,
          action: "ADMIN_DEACTIVATED",
          details: {
            targetAdminId: id,
            targetEmail: admin.email,
            targetRole: admin.role,
          },
          ipAddress: auditContext.ipAddress || null,
          userAgent: auditContext.userAgent || null,
        },
      });
    }

    return deactivatedAdmin;
  });
};

const getUsers = async (filters = {}) => {
  const { page = 1, limit = 10, search, accountStatus, isVerified, tier } = filters;
  const skip = (page - 1) * limit;

  const where = {};

  if (search) {
    where.OR = [
      { email: { contains: search, mode: "insensitive" } },
      { displayName: { contains: search, mode: "insensitive" } },
      { firstName: { contains: search, mode: "insensitive" } },
      { lastName: { contains: search, mode: "insensitive" } },
      { id: { contains: search, mode: "insensitive" } },
    ];
  }

  if (accountStatus) {
    where.accountStatus = accountStatus;
  }

  if (isVerified !== undefined) {
    where.isVerified = isVerified === 'true' || isVerified === true;
  }

  if (tier) {
    where.tier = tier;
  }

  const [total, users, statsTotal, statsActive, statsSuspended, statsBanned, statsPending] = await Promise.all([
    prisma.userProfile.count({ where }),
    prisma.userProfile.findMany({
      where,
      skip: Number(skip),
      take: Number(limit),
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        email: true,
        displayName: true,
        firstName: true,
        lastName: true,
        avatarUrl: true,
        isVerified: true,
        identityVerified: true,
        accountStatus: true,
        openToCollaborate: true,
        tier: true,
        createdAt: true,
      },
    }),
    prisma.userProfile.count(),
    prisma.userProfile.count({ where: { accountStatus: "ACTIVE" } }),
    prisma.userProfile.count({ where: { accountStatus: "SUSPENDED" } }),
    prisma.userProfile.count({ where: { accountStatus: "BANNED" } }),
    prisma.userProfile.count({ where: { isVerified: false } }),
  ]);

  return {
    users,
    total,
    page: Number(page),
    limit: Number(limit),
    totalPages: Math.ceil(total / limit),
    stats: {
      totalUsers: statsTotal,
      active: statsActive,
      suspended: statsSuspended,
      pendingVerif: statsPending,
      banned: statsBanned,
    }
  };
};

const getUserById = async (id) => {
  const user = await prisma.userProfile.findUnique({
    where: { id },
    include: {
      subscription: true,
      wallet: true,
      _count: {
        select: {
          ownedProjects: true,
          collaborations: true,
        }
      }
    }
  });

  if (!user) {
    throw new Error("User not found");
  }

  // Remove sensitive fields
  delete user.password;
  delete user.twoFactorSecret;
  
  return user;
};

const getUserActivity = async (id, query = {}) => {
  const { page = 1, limit = 10, search, type } = query;
  const skip = (page - 1) * limit;

  const where = { userId: id };
  if (type && type !== "All") {
    where.action = { contains: type, mode: 'insensitive' };
  }
  if (search) {
    where.OR = [
      { action: { contains: search, mode: "insensitive" } },
    ];
  }

  const [total, activities] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      skip: Number(skip),
      take: Number(limit),
      orderBy: { createdAt: "desc" },
    })
  ]);

  return {
    activities,
    total,
    page: Number(page),
    limit: Number(limit),
    totalPages: Math.ceil(total / limit),
  };
};

const getUserReports = async (id, query = {}) => {
  const { page = 1, limit = 10, search, type } = query;
  const skip = (page - 1) * limit;

  const where = { reportedUserId: id };
  if (type && type !== "All") {
    where.reason = { contains: type, mode: 'insensitive' };
  }
  if (search) {
    where.OR = [
      { reason: { contains: search, mode: "insensitive" } },
      { description: { contains: search, mode: "insensitive" } },
    ];
  }

  const [total, reports] = await Promise.all([
    prisma.report.count({ where }),
    prisma.report.findMany({
      where,
      skip: Number(skip),
      take: Number(limit),
      orderBy: { createdAt: "desc" },
    })
  ]);

  return {
    reports,
    total,
    page: Number(page),
    limit: Number(limit),
    totalPages: Math.ceil(total / limit),
  };
};

/**
 * Admin actions taken on a user (AdminAuditLog rows targeting them), newest first.
 * Includes rows written before targetUserId was stored, which only had it in details.
 */
const getUserAuditHistory = async (id, query = {}) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 10));
  const skip = (page - 1) * limit;

  const where = {
    OR: [
      { targetUserId: id },
      { details: { path: ["targetUserId"], equals: id } },
    ],
  };

  const [total, audits] = await Promise.all([
    prisma.adminAuditLog.count({ where }),
    prisma.adminAuditLog.findMany({
      where,
      skip,
      take: limit,
      orderBy: { createdAt: "desc" },
      include: { admin: { select: { id: true, email: true, role: true } } },
    }),
  ]);

  return {
    audits: audits.map((a) => ({
      id: a.id,
      action: a.action,
      reason: a.reason ?? a.details?.reason ?? null,
      details: a.details,
      adminId: a.adminId,
      adminName: a.admin?.email ?? null,
      adminRole: a.admin?.role ?? null,
      ipAddress: a.ipAddress,
      createdAt: a.createdAt,
    })),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
};

const getUserNotes = async (id, query = {}) => {
  const { page = 1, limit = 10 } = query;
  const skip = (page - 1) * limit;

  const where = {
    targetUserId: id
  };

  const [total, notes] = await Promise.all([
    prisma.adminNote.count({ where }),
    prisma.adminNote.findMany({
      where,
      skip: Number(skip),
      take: Number(limit),
      orderBy: { createdAt: "desc" },
      include: {
        admin: {
          select: {
            id: true,
            email: true,
            role: true
          }
        }
      }
    })
  ]);

  return {
    notes,
    total,
    page: Number(page),
    limit: Number(limit),
    totalPages: Math.ceil(total / limit),
  };
};

const addAdminNote = async (adminId, targetUserId, content) => {
  return await prisma.adminNote.create({
    data: {
      adminId,
      targetUserId,
      content
    },
    include: {
      admin: {
        select: {
          id: true,
          email: true,
          role: true
        }
      }
    }
  });
};

/**
 * Account moderation: which statuses each action moves to, and from which
 * statuses it may be applied. REACTIVATE never touches DELETED or
 * self-DEACTIVATED accounts.
 */
const MODERATION_ACTIONS = {
  SUSPEND: { newStatus: "SUSPENDED", from: ["ACTIVE", "RESTRICTED"], audit: ADMIN_AUDIT_ACTIONS.USER_SUSPENDED, revokeSessions: true },
  BAN: { newStatus: "BANNED", from: ["ACTIVE", "RESTRICTED", "SUSPENDED"], audit: ADMIN_AUDIT_ACTIONS.USER_BANNED, revokeSessions: true },
  RESTRICT: { newStatus: "RESTRICTED", from: ["ACTIVE"], audit: ADMIN_AUDIT_ACTIONS.USER_RESTRICTED, revokeSessions: true },
  REACTIVATE: { newStatus: "ACTIVE", from: ["SUSPENDED", "RESTRICTED", "BANNED"], audit: ADMIN_AUDIT_ACTIONS.USER_REACTIVATED, revokeSessions: false },
};

/**
 * Change a user's account status inside a transaction. Validates the
 * transition, revokes sessions on suspend/ban/restrict, and writes the audit
 * row (with targetUserId and reason) and optional admin note.
 * Returns { user, previousStatus, newStatus }. Notify after the commit.
 */
const applyUserModeration = async (tx, { userId, adminId, action, reason, notes, ipAddress, userAgent, details = {} }) => {
  const key = String(action || "").toUpperCase();
  const rule = MODERATION_ACTIONS[key];
  if (!rule) {
    throw badRequest(`Action must be one of ${Object.keys(MODERATION_ACTIONS).join(", ")}`, "INVALID_ACTION");
  }
  if (!reason || !String(reason).trim()) {
    throw badRequest("A reason is required", "REASON_REQUIRED");
  }

  const user = await tx.userProfile.findUnique({
    where: { id: userId },
    select: { id: true, accountStatus: true },
  });
  if (!user) throw notFound("User not found", "USER_NOT_FOUND");

  if (user.accountStatus === rule.newStatus) {
    throw conflict(`The account is already ${rule.newStatus}`, "NO_CHANGE");
  }
  if (!rule.from.includes(user.accountStatus)) {
    throw conflict(
      `Cannot ${key.toLowerCase()} an account that is ${user.accountStatus}`,
      "INVALID_TRANSITION"
    );
  }

  const data = { accountStatus: rule.newStatus };
  if (rule.revokeSessions) data.tokenVersion = { increment: 1 };

  const updatedUser = await tx.userProfile.update({
    where: { id: userId },
    data,
    select: { id: true, email: true, displayName: true, accountStatus: true, updatedAt: true },
  });

  await logAdminAction(
    {
      adminId,
      action: rule.audit,
      targetUserId: userId,
      targetType: ADMIN_AUDIT_TARGETS.USER,
      targetId: userId,
      reason: String(reason).trim(),
      details: { previousStatus: user.accountStatus, newStatus: rule.newStatus, notes: notes || null, ...details },
      ipAddress,
      userAgent,
    },
    tx
  );

  if (notes) {
    await tx.adminNote.create({ data: { adminId, targetUserId: userId, content: notes } });
  }

  return { user: updatedUser, previousStatus: user.accountStatus, newStatus: rule.newStatus };
};

/** Tell the user about a moderation change (after the commit). Never throws. */
const publishUserModerated = async (userId, action, reason) => {
  try {
    await publishEvent(EVENT_TYPES.USER_MODERATED, { userId, action, reason });
  } catch (error) {
    console.error("Failed to publish USER_MODERATED:", error.message);
  }
};

const moderateUser = async (userId, adminId, action, reason, notes, ipAddress, userAgent) => {
  const result = await prisma.$transaction((tx) =>
    applyUserModeration(tx, { userId, adminId, action, reason, notes, ipAddress, userAgent })
  );
  await publishUserModerated(userId, result.newStatus, reason);
  return { ...result.user, previousStatus: result.previousStatus };
};

module.exports = {
  createAdmin,
  getAdmins,
  getAdminById,
  updateAdmin,
  deactivateAdmin,
  getUsers,
  getUserById,
  getUserActivity,
  getUserReports,
  getUserAuditHistory,
  getUserNotes,
  addAdminNote,
  moderateUser,
  applyUserModeration,
  publishUserModerated,
  MODERATION_ACTIONS,
};
