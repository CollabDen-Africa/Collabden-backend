/**
 * Escrow funding deadline rules: the day by which the owner means to fund an
 * escrow. Like a project deadline it's a calendar day in WAT. Passing it only
 * notifies the owner; the escrow stays open and can still be funded.
 * Pure (no Prisma or Redis), so they can be unit tested.
 */

const { DUE_SOON_DAYS, DEADLINE_REMINDERS, getDaysLeft } = require("./projectDeadline");
const { watDayNumber } = require("./watTime");

const FUNDING_DEADLINE_STATES = {
  NONE: "NONE", // no funding deadline set
  ON_TRACK: "ON_TRACK",
  DUE_SOON: "DUE_SOON", // due within DUE_SOON_DAYS days (or today)
  OVERDUE: "OVERDUE", // passed and still not funded
  FUNDED: "FUNDED", // funded; the deadline no longer matters
};

/** Whether a funding deadline falls today or later in WAT (a past day is rejected). */
const isFundingDeadlineOnOrAfterToday = (value, now = new Date()) =>
  watDayNumber(new Date(value)) >= watDayNumber(now);

/** `{ state, daysLeft, dueDate }` for API responses. daysLeft is null without a deadline. */
const getFundingDeadlineInfo = (escrow, now = new Date()) => {
  if (!escrow?.fundingDeadline) {
    return { state: FUNDING_DEADLINE_STATES.NONE, daysLeft: null, dueDate: null };
  }

  const daysLeft = getDaysLeft(escrow.fundingDeadline, now);
  const dueDate = new Date(escrow.fundingDeadline).toISOString();

  let state = FUNDING_DEADLINE_STATES.ON_TRACK;
  if (escrow.status !== "PENDING_FUNDING") state = FUNDING_DEADLINE_STATES.FUNDED;
  else if (daysLeft < 0) state = FUNDING_DEADLINE_STATES.OVERDUE;
  else if (daysLeft <= DUE_SOON_DAYS) state = FUNDING_DEADLINE_STATES.DUE_SOON;

  return { state, daysLeft, dueDate };
};

/** Adds the computed `fundingDeadlineInfo` field to an escrow object for responses. */
const withFundingDeadline = (escrow, now = new Date()) =>
  escrow ? { ...escrow, fundingDeadlineInfo: getFundingDeadlineInfo(escrow, now) } : escrow;

/**
 * Which funding reminder is due, or null. Only for an unfunded escrow on an
 * active project. Each reminder goes out once per deadline (the sent-at fields
 * are cleared when the deadline changes); an escrow found already overdue gets
 * only the "passed" reminder.
 *
 * @param {{ status: string, fundingDeadline?: Date|null, fundingReminderSentAt?: Date|null, fundingDeadlinePassedNotifiedAt?: Date|null, project?: { status: string, isDeleted: boolean } }} escrow
 */
const getDueFundingReminder = (escrow, now = new Date()) => {
  if (!escrow?.fundingDeadline || escrow.status !== "PENDING_FUNDING") return null;
  if (!escrow.project || escrow.project.isDeleted || escrow.project.status !== "ACTIVE") return null;

  const daysLeft = getDaysLeft(escrow.fundingDeadline, now);
  if (daysLeft < 0) return escrow.fundingDeadlinePassedNotifiedAt ? null : DEADLINE_REMINDERS.PASSED;
  if (daysLeft <= DUE_SOON_DAYS && !escrow.fundingReminderSentAt) return DEADLINE_REMINDERS.APPROACHING;
  return null;
};

module.exports = {
  FUNDING_DEADLINE_STATES,
  isFundingDeadlineOnOrAfterToday,
  getFundingDeadlineInfo,
  withFundingDeadline,
  getDueFundingReminder,
};
