/**
 * Admin bootstrap: create an admin without an admin token, using a secret set in
 * the ADMIN_BOOTSTRAP_SECRET environment variable. Pure helpers (no Prisma client).
 *
 * - Off unless the secret is set and at least MIN_SECRET_LENGTH characters.
 * - Each secret creates one admin (the service records its hash).
 */

const crypto = require("node:crypto");

const MIN_SECRET_LENGTH = 32;
const SECRET_HEADER = "x-bootstrap-secret";

const hashSecret = (secret) => crypto.createHash("sha256").update(String(secret)).digest("hex");

/** The configured secret, or null when bootstrap is off (unset or too short). */
const configuredBootstrapSecret = (env = process.env) => {
  const secret = (env.ADMIN_BOOTSTRAP_SECRET || "").trim();
  return secret.length >= MIN_SECRET_LENGTH ? secret : null;
};

/** Constant-time comparison (hashing first makes the lengths equal). */
const secretMatches = (provided, configured) => {
  if (typeof provided !== "string" || !provided || !configured) return false;
  return crypto.timingSafeEqual(
    Buffer.from(hashSecret(provided), "hex"),
    Buffer.from(hashSecret(configured), "hex")
  );
};

module.exports = {
  MIN_SECRET_LENGTH,
  SECRET_HEADER,
  hashSecret,
  configuredBootstrapSecret,
  secretMatches,
};
