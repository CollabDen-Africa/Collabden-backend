const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MIN_SECRET_LENGTH,
  hashSecret,
  configuredBootstrapSecret,
  secretMatches,
} = require("../src/helpers/adminBootstrap");
const { createAdminSchema, bootstrapAdminSchema } = require("../src/schemas/adminUser.schema");

const SECRET = "s".repeat(MIN_SECRET_LENGTH);

test("bootstrap is off unless a long enough secret is set", () => {
  assert.equal(configuredBootstrapSecret({}), null);
  assert.equal(configuredBootstrapSecret({ ADMIN_BOOTSTRAP_SECRET: "" }), null);
  assert.equal(configuredBootstrapSecret({ ADMIN_BOOTSTRAP_SECRET: "x".repeat(MIN_SECRET_LENGTH - 1) }), null);
  assert.equal(configuredBootstrapSecret({ ADMIN_BOOTSTRAP_SECRET: "  " + "x".repeat(MIN_SECRET_LENGTH - 1) + "  " }), null);
  assert.equal(configuredBootstrapSecret({ ADMIN_BOOTSTRAP_SECRET: ` ${SECRET} ` }), SECRET);
});

test("secretMatches", () => {
  assert.equal(secretMatches(SECRET, SECRET), true);
  assert.equal(secretMatches(SECRET + "x", SECRET), false);
  assert.equal(secretMatches("short", SECRET), false);
  assert.equal(secretMatches(undefined, SECRET), false);
  assert.equal(secretMatches("", SECRET), false);
  assert.equal(secretMatches(SECRET, null), false);
});

test("hashSecret is stable and not the secret", () => {
  assert.equal(hashSecret(SECRET), hashSecret(SECRET));
  assert.notEqual(hashSecret(SECRET), hashSecret(SECRET + "x"));
  assert.match(hashSecret(SECRET), /^[0-9a-f]{64}$/);
});

test("admin schemas", () => {
  const boot = bootstrapAdminSchema.safeParse({ email: "  Ops@Example.COM ", password: "p".repeat(12) });
  assert.equal(boot.success, true);
  assert.equal(boot.data.email, "ops@example.com");
  assert.equal(boot.data.role, "SUPER_ADMIN");

  assert.equal(createAdminSchema.safeParse({ email: "a@b.io", password: "p".repeat(12) }).success, false, "role required");
  assert.equal(createAdminSchema.safeParse({ email: "a@b.io", password: "p".repeat(12), role: "BOSS" }).success, false);
  assert.equal(createAdminSchema.safeParse({ email: "a@b.io", password: "p".repeat(11), role: "SUPPORT_ADMIN" }).success, false);
  assert.equal(createAdminSchema.safeParse({ email: "nope", password: "p".repeat(12), role: "SUPPORT_ADMIN" }).success, false);
  assert.equal(createAdminSchema.safeParse({ email: "a@b.io", password: "p".repeat(12), role: "FINANCE_ADMIN" }).success, true);
});
