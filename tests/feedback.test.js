const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createFeedbackSchema,
  createFeatureRequestSchema,
  featureRequestListQuerySchema,
  updateFeedbackSchema,
  updateFeatureRequestSchema,
  adminFeedbackListQuerySchema,
} = require("../src/schemas/feedback.schema");
const { publicUserSelect } = require("../src/utils/publicProfile");

test("feedback: trims, uppercases category, rating optional", () => {
  const r = createFeedbackSchema.safeParse({ subject: "  Great app ", message: "The task board is really useful.", category: "bug" });
  assert.equal(r.success, true);
  assert.deepEqual(r.data, { subject: "Great app", message: "The task board is really useful.", category: "BUG" });
});

test("feedback: rejects short text, bad rating, unknown category", () => {
  assert.equal(createFeedbackSchema.safeParse({ subject: "Hi", message: "The task board is useful." }).success, false);
  assert.equal(createFeedbackSchema.safeParse({ subject: "Hello", message: "short" }).success, false);
  assert.equal(createFeedbackSchema.safeParse({ subject: "Hello", message: "Long enough message", rating: 6 }).success, false);
  assert.equal(createFeedbackSchema.safeParse({ subject: "Hello", message: "Long enough message", rating: 4.5 }).success, false);
  assert.equal(createFeedbackSchema.safeParse({ subject: "Hello", message: "Long enough message", category: "SPAM" }).success, false);
});

test("feature request body", () => {
  assert.equal(createFeatureRequestSchema.safeParse({ title: "Dark mode", description: "Please add a dark theme option." }).success, true);
  assert.equal(createFeatureRequestSchema.safeParse({ title: "Dark", description: "Please add a dark theme option." }).success, false);
  assert.equal(createFeatureRequestSchema.safeParse({ title: "Dark mode" }).success, false);
});

test("feature request list query defaults and filters", () => {
  assert.deepEqual(featureRequestListQuerySchema.safeParse({}).data, { sort: "top", mine: false, page: 1, limit: 20 });
  const r = featureRequestListQuerySchema.safeParse({ sort: "NEW", status: "open,planned", mine: "true", q: " dark " });
  assert.deepEqual(r.data, { sort: "new", status: ["OPEN", "PLANNED"], mine: true, q: "dark", page: 1, limit: 20 });
  assert.equal(featureRequestListQuerySchema.safeParse({ sort: "hot" }).success, false);
  assert.equal(featureRequestListQuerySchema.safeParse({ status: "SHIPPED" }).success, false);
  assert.equal(featureRequestListQuerySchema.safeParse({ limit: "51" }).success, false);
});

test("admin updates need a field; empty note clears it", () => {
  assert.equal(updateFeedbackSchema.safeParse({}).success, false);
  assert.deepEqual(updateFeedbackSchema.safeParse({ status: "reviewed" }).data, { status: "REVIEWED" });
  assert.deepEqual(updateFeatureRequestSchema.safeParse({ adminNote: "" }).data, { adminNote: null });
  assert.deepEqual(updateFeatureRequestSchema.safeParse({ adminNote: null }).data, { adminNote: null });
  assert.equal(updateFeatureRequestSchema.safeParse({ status: "SHIPPED" }).success, false);
  assert.equal(updateFeedbackSchema.safeParse({ status: "PLANNED" }).success, false);
});

test("admin feedback list query", () => {
  assert.deepEqual(adminFeedbackListQuerySchema.safeParse({ status: "new", category: "bug,payments" }).data, {
    status: ["NEW"],
    category: ["BUG", "PAYMENTS"],
    page: 1,
    limit: 20,
  });
});

test("feature request authors use the public allowlist", () => {
  // An undefined select makes Prisma return every column, credentials included.
  assert.equal(typeof publicUserSelect, "object");
  for (const field of ["email", "password", "twoFactorSecret", "ninHash", "phoneNumber", "resetToken"]) {
    assert.equal(publicUserSelect[field], undefined, field);
  }
});
