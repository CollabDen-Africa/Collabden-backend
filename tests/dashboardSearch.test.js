const test = require("node:test");
const assert = require("node:assert/strict");

const {
  SEARCH_TYPES,
  escapeLikePattern,
  buildAccessibleProjectWhere,
  buildSearchQueries,
} = require("../src/helpers/dashboardSearch");
const { dashboardSearchQuerySchema } = require("../src/schemas/dashboard.schema");

test("query defaults to every group and five results each, trimming q", () => {
  const result = dashboardSearchQuerySchema.safeParse({ q: "  demo " });
  assert.equal(result.success, true);
  assert.deepEqual(result.data, { q: "demo", limit: 5, types: SEARCH_TYPES });
});

test("types are parsed, normalised and de-duplicated", () => {
  const result = dashboardSearchQuerySchema.safeParse({ q: "demo", types: "Tasks, files,tasks", limit: "10" });
  assert.equal(result.success, true);
  assert.deepEqual(result.data.types, ["tasks", "files"]);
  assert.equal(result.data.limit, 10);
});

test("rejects a missing, short or long q", () => {
  assert.equal(dashboardSearchQuerySchema.safeParse({}).success, false);
  assert.equal(dashboardSearchQuerySchema.safeParse({ q: " a " }).success, false);
  assert.equal(dashboardSearchQuerySchema.safeParse({ q: "x".repeat(101) }).success, false);
});

test("rejects bad limits and unknown or empty types", () => {
  for (const limit of ["0", "21", "abc"]) {
    assert.equal(dashboardSearchQuerySchema.safeParse({ q: "demo", limit }).success, false, `limit ${limit}`);
  }
  assert.equal(dashboardSearchQuerySchema.safeParse({ q: "demo", types: "projects,users" }).success, false);
  assert.equal(dashboardSearchQuerySchema.safeParse({ q: "demo", types: " , " }).success, false);
});

test("accessible projects match requireProjectAccess: owner or active collaborator, not deleted", () => {
  assert.deepEqual(buildAccessibleProjectWhere("u1"), {
    isDeleted: false,
    OR: [{ ownerId: "u1" }, { collaborators: { some: { userId: "u1", isActive: true } } }],
  });
});

test("every group is scoped to the user's accessible projects", () => {
  const queries = buildSearchQueries("u1", "demo", 6);
  const accessible = buildAccessibleProjectWhere("u1");
  assert.deepEqual(Object.keys(queries).sort(), [...SEARCH_TYPES].sort());
  assert.deepEqual(queries.projects.where.AND[0], accessible);
  for (const type of ["agreements", "tasks", "files"]) {
    assert.deepEqual(queries[type].where.project, accessible, type);
    assert.equal(queries[type].take, 6);
  }
});

test("agreements hidden from the user by permission are excluded", () => {
  const { agreements } = buildSearchQueries("u1", "demo", 6);
  assert.deepEqual(agreements.where.NOT, { permissions: { some: { userId: "u1", canView: false } } });
});

test("collaborator search excludes the user and inactive accounts and exposes no private fields", () => {
  const { collaborators } = buildSearchQueries("u1", "demo", 6);
  assert.deepEqual(collaborators.where.id, { not: "u1" });
  assert.equal(collaborators.where.accountStatus, "ACTIVE");
  for (const field of ["email", "legalName", "phoneNumber", "password"]) {
    assert.equal(field in collaborators.select, false, field);
  }
});

test("file results never include the storage URL", () => {
  const { files } = buildSearchQueries("u1", "demo", 6);
  assert.equal("url" in files.select, false);
});

test("LIKE wildcards in the search text are escaped", () => {
  assert.equal(escapeLikePattern("100%_mix\\"), "100\\%\\_mix\\\\");
  assert.equal(escapeLikePattern("plain"), "plain");
  const { files } = buildSearchQueries("u1", "50%", 6);
  assert.deepEqual(files.where.name, { contains: "50\\%", mode: "insensitive" });
});
