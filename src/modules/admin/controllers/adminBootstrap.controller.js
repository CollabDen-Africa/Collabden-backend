const { bootstrapAdmin } = require("../services/adminBootstrap.service");
const {
  SECRET_HEADER,
  configuredBootstrapSecret,
  secretMatches,
} = require("../../../helpers/adminBootstrap");

/** Runs before body validation, so callers without the secret learn nothing about the payload. */
const requireBootstrapSecret = (req, res, next) => {
  const configured = configuredBootstrapSecret();
  // Off unless the secret is configured: look like any unknown route.
  if (!configured) return res.status(404).json({ error: "Not found" });

  if (!secretMatches(req.get(SECRET_HEADER), configured)) {
    return res.status(401).json({ error: "Invalid bootstrap secret." });
  }

  req.bootstrapSecret = configured;
  return next();
};

const bootstrapAdminController = async (req, res) => {
  try {
    const admin = await bootstrapAdmin(req.body, req.bootstrapSecret, {
      ipAddress: req.ip || req.socket?.remoteAddress,
      userAgent: req.get("user-agent"),
    });
    console.warn(`[AdminBootstrap] Created ${admin.role} ${admin.email} (${admin.id}). Remove ADMIN_BOOTSTRAP_SECRET.`);
    return res.status(201).json({
      message: "Admin created. Remove ADMIN_BOOTSTRAP_SECRET from the environment now.",
      admin,
    });
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.status ? error.message : "Failed to create admin." });
  }
};

module.exports = { requireBootstrapSecret, bootstrapAdminController };
