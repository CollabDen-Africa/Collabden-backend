const test = require("node:test");
const assert = require("node:assert/strict");
const { clearItemsSchema, MAX_CLEAR_IDS } = require("../src/schemas/notification.schema");
const { visibleActivityWhere } = require("../src/modules/projects/services/projectActivity.service");

test("clear accepts selected ids and drops duplicates", () => {
  const result = clearItemsSchema.safeParse({ ids: ["a", "b", "a"] });
  assert.equal(result.success, true);
  assert.deepEqual(result.data, { ids: ["a", "b"] });
});

test("clear accepts all: true", () => {
  const result = clearItemsSchema.safeParse({ all: true });
  assert.equal(result.success, true);
  assert.deepEqual(result.data, { all: true });
});

test("clear rejects an empty body, both options, or all: false", () => {
  assert.equal(clearItemsSchema.safeParse({}).success, false);
  assert.equal(clearItemsSchema.safeParse({ ids: ["a"], all: true }).success, false);
  assert.equal(clearItemsSchema.safeParse({ all: false }).success, false);
});

test("clear rejects empty, blank or too many ids", () => {
  assert.equal(clearItemsSchema.safeParse({ ids: [] }).success, false);
  assert.equal(clearItemsSchema.safeParse({ ids: ["  "] }).success, false);
  assert.equal(clearItemsSchema.safeParse({ ids: "a" }).success, false);
  const tooMany = Array.from({ length: MAX_CLEAR_IDS + 1 }, (_, i) => `id${i}`);
  assert.equal(clearItemsSchema.safeParse({ ids: tooMany }).success, false);
});

test("activity filter only applies when there is a user", () => {
  assert.deepEqual(visibleActivityWhere("u1"), { hiddenBy: { none: { userId: "u1" } } });
  assert.deepEqual(visibleActivityWhere(undefined), {});
});
