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

const { effectiveCollaboratorSort, toActivityDay, visibleCardStats } = require("../src/helpers/collaboratorCard");
const { collaboratorListQuerySchema } = require("../src/schemas/collaborator.schema");

test("rating sorts fall back to newest while ratings are hidden", () => {
  assert.equal(effectiveCollaboratorSort("rating", true), "rating");
  assert.equal(effectiveCollaboratorSort("rating", false), "newest");
  assert.equal(effectiveCollaboratorSort("endorsements", false), "newest");
  assert.equal(effectiveCollaboratorSort("projects", false), "projects");
  assert.equal(effectiveCollaboratorSort(undefined, true), "newest");
});

test("last activity is reported to the day", () => {
  assert.equal(toActivityDay("2026-12-12T17:45:10Z").toISOString(), "2026-12-12T00:00:00.000Z");
  assert.equal(toActivityDay(null), null);
});

test("card stats follow the admin rating and review switches", () => {
  const stats = { averageRating: 4.666, testimonialCount: 3, endorsementCount: 5, projectCount: 2 };
  assert.deepEqual(visibleCardStats(stats, { showCollaboratorRatings: true, showCollaboratorReviews: true }), { averageRating: 4.7, testimonialCount: 3, endorsementCount: 5, projectCount: 2 });
  assert.deepEqual(visibleCardStats(stats, { showCollaboratorRatings: false, showCollaboratorReviews: false }), { averageRating: null, testimonialCount: null, endorsementCount: null, projectCount: 2 });
  assert.equal(visibleCardStats({ ...stats, averageRating: null }, { showCollaboratorRatings: true, showCollaboratorReviews: true }).averageRating, null);
});

test("directory query: term lists are lowercased and de-duplicated, bad values rejected", () => {
  const ok = collaboratorListQuerySchema.parse({ skills: "Mixing, mixing ,Vocals", role: " ", sort: "rating", minRating: "4.5", verified: "true", page: "2" });
  assert.deepEqual(ok.skills, ["mixing", "vocals"]);
  assert.equal(ok.role, undefined);
  assert.equal(ok.minRating, 4.5);
  assert.equal(ok.verified, true);
  assert.equal(ok.page, 2);
  assert.equal(collaboratorListQuerySchema.parse({}).sort, "newest");
  for (const bad of [{ sort: "x" }, { minRating: "6" }, { limit: "101" }, { page: "0" }, { verified: "yes" }, { activeWithinDays: "1.5" }, { openToCollaborate: "maybe" }]) {
    assert.equal(collaboratorListQuerySchema.safeParse(bad).success, false, JSON.stringify(bad));
  }
});
