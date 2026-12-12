/**
 * Pure helpers for collaborator and project-owner cards in public lists
 * (collaborator directory, marketplace). Kept free of Prisma so they can be unit tested.
 */

const FALLBACK_DISPLAY_NAME = "CollabDen member";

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
  FALLBACK_DISPLAY_NAME,
  cardDisplayName,
  withCardDisplayName,
};
