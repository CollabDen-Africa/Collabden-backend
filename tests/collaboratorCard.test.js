const test = require("node:test");
const assert = require("node:assert/strict");
const { cardDisplayName, withCardDisplayName, FALLBACK_DISPLAY_NAME } = require("../src/helpers/collaboratorCard");

test("card name prefers displayName, then legal name, then first and last name", () => {
  assert.equal(cardDisplayName({ displayName: "Demo Keys", legalName: "Ada Obi" }), "Demo Keys");
  assert.equal(cardDisplayName({ displayName: "  ", legalName: "Ada Obi" }), "Ada Obi");
  assert.equal(cardDisplayName({ displayName: null, firstName: "Ada", lastName: "Obi" }), "Ada Obi");
  assert.equal(cardDisplayName({ firstName: "Ada" }), "Ada");
  assert.equal(cardDisplayName({}), FALLBACK_DISPLAY_NAME);
});

test("withCardDisplayName fills displayName and keeps other fields", () => {
  assert.deepEqual(withCardDisplayName({ id: "u1", displayName: null, firstName: "Ada" }), { id: "u1", displayName: "Ada", firstName: "Ada" });
  assert.equal(withCardDisplayName(null), null);
});
