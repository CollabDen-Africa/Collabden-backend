const prisma = require('../config/prismaClient');

/**
 * Whether an admin holds a permission. SUPER_ADMIN holds every permission.
 * Accepts a preloaded role config to avoid repeated lookups.
 */
const adminHasPermission = async (admin, permission, roleConfig) => {
  if (!admin) return false;
  if (admin.role === 'SUPER_ADMIN') return true;
  const config = roleConfig !== undefined
    ? roleConfig
    : await prisma.adminRoleConfig.findUnique({ where: { role: admin.role } });
  return Boolean(config?.permissions?.includes(permission));
};

/** All permissions an admin holds (SUPER_ADMIN: every known permission). */
const getAdminPermissions = async (admin) => {
  if (!admin) return [];
  if (admin.role === 'SUPER_ADMIN') {
    const { ADMIN_PERMISSIONS } = require('../config/constants');
    return Object.values(ADMIN_PERMISSIONS);
  }
  const config = await prisma.adminRoleConfig.findUnique({ where: { role: admin.role } });
  return config?.permissions || [];
};

/**
 * SUPER_ADMIN always has full access — no permission check needed
 * 
 * @param {string} requiredPermission
 */
const checkPermission = (requiredPermission) => async (req, res, next) => {
  try {
    const admin = req.user;

    if (!admin) {
      return res.status(401).json({ message: "Unauthorized: No admin context found" });
    }

    if (admin.role === 'SUPER_ADMIN') {
      return next();
    }

    // Look up the role's configured permissions
    const roleConfig = await prisma.adminRoleConfig.findUnique({
      where: { role: admin.role }
    });

    if (!roleConfig || !roleConfig.permissions.includes(requiredPermission)) {
      return res.status(403).json({
        error: "You do not have the required permission for this action",
        message: "Forbidden: You do not have the required permission for this action",
        code: "FORBIDDEN",
        requiredPermission
      });
    }

    next();
  } catch (error) {
    console.error("Permission check error:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

module.exports = { checkPermission, adminHasPermission, getAdminPermissions };
