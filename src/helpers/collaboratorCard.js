/**
 * Pure helpers for collaborator and project-owner cards in public lists
 * (collaborator directory, marketplace). Kept free of Prisma so they can be unit tested.
 */

const FALLBACK_DISPLAY_NAME = "CollabDen member";
const DAY_MS = 24 * 60 * 60 * 1000;

// Directory sort orders. "rating" and "endorsements" fall back to "newest" while
// the admin hides collaborator ratings.
const COLLABORATOR_SORTS = ["newest", "rating", "projects", "endorsements", "active"];
const RATING_SORTS = ["rating", "endorsements"];
const DEFAULT_PAGE_LIMIT = 20;

/** The sort actually applied, given whether ratings are visible. */
const effectiveCollaboratorSort = (sort, showRatings) =>
  !showRatings && RATING_SORTS.includes(sort) ? "newest" : sort || "newest";

/** Start of the UTC day: the directory shows when someone was last active to the day, not the minute. */
const toActivityDay = (value) =>
  value ? new Date(Math.floor(new Date(value).getTime() / DAY_MS) * DAY_MS) : null;

/**
 * Card stats for a collaborator, hidden as the admin settings require:
 * ratings off hides averageRating and endorsementCount (as on the profile page),
 * reviews off hides testimonialCount. averageRating is null without rated testimonials.
 *
 * @param {{ averageRating: number|null, testimonialCount: number, endorsementCount: number, projectCount: number }} stats
 * @param {{ showCollaboratorRatings: boolean, showCollaboratorReviews: boolean }} settings
 */
const visibleCardStats = (stats, settings) => ({
  averageRating:
    settings.showCollaboratorRatings && stats.averageRating != null
      ? Math.round(Number(stats.averageRating) * 10) / 10
      : null,
  testimonialCount: settings.showCollaboratorReviews ? stats.testimonialCount : null,
  endorsementCount: settings.showCollaboratorRatings ? stats.endorsementCount : null,
  projectCount: stats.projectCount,
});

/**
 * A name that is never empty, for list cards. Lists don't return email
 * addresses, so the card can't fall back to one.
 *
 * @param {{ displayName?: string|null, legalName?: string|null, firstName?: string|null, lastName?: string|null }} profile
 * @returns {string}
 */
const cardDisplayName = (profile) => {
  const fullName = [profile.firstName, profile.lastName]
    .map((part) => (part || "").trim())
    .filter(Boolean)
    .join(" ");
  return (
    (profile.displayName || "").trim() ||
    (profile.legalName || "").trim() ||
    fullName ||
    FALLBACK_DISPLAY_NAME
  );
};

/** Copy of a profile with displayName always set. */
const withCardDisplayName = (profile) =>
  profile ? { ...profile, displayName: cardDisplayName(profile) } : profile;

module.exports = {
  COLLABORATOR_SORTS,
  DEFAULT_PAGE_LIMIT,
  effectiveCollaboratorSort,
  toActivityDay,
  visibleCardStats,
  FALLBACK_DISPLAY_NAME,
  cardDisplayName,
  withCardDisplayName,
};
