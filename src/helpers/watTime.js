/**
 * Nigerian time (WAT, UTC+1). Nigeria doesn't observe daylight saving,
 * so a fixed offset is exact.
 */
const WAT_OFFSET_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole-day number of the WAT calendar day a date falls on (days since 1970-01-01 WAT). */
const watDayNumber = (date) => Math.floor((new Date(date).getTime() + WAT_OFFSET_MS) / DAY_MS);

module.exports = {
  WAT_OFFSET_MS,
  DAY_MS,
  watDayNumber,
};
