// Prisma passes `contains` straight into ILIKE, so escape LIKE wildcards to
// make "%" and "_" match literally instead of matching everything.
const escapeLikePattern = (value) => value.replace(/[\\%_]/g, "\\$&");

const containsInsensitive = (q) => ({ contains: escapeLikePattern(q), mode: "insensitive" });

module.exports = {
  escapeLikePattern,
  containsInsensitive,
};
