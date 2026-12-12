/**
 * Project deadline rules: what state a project's deadline is in, and which
 * reminder (if any) is due. Pure (no Prisma or Redis), so they can be unit tested.
 *
 * A deadline is a calendar day in Nigerian time (WAT): the project is due on
 * that day and overdue from the next day.
 */

const { watDayNumber } = require("./watTime");

// Reminder goes out when the deadline is this many days away or fewer.
const DUE_SOON_DAYS = 3;

const DEADLINE_STATES = {
  NONE: "NONE", // no deadline set
  ON_TRACK: "ON_TRACK",
  DUE_SOON: "DUE_SOON", // due within DUE_SOON_DAYS days (or today)
  OVERDUE: "OVERDUE",
  COMPLETED: "COMPLETED", // project completed; the deadline no longer matters
};

const DEADLINE_REMINDERS = {
  APPROACHING: "APPROACHING",
  PASSED: "PASSED",
};

/** Calendar days from today (WAT) to the due day: 0 = due today, -1 = due yesterday. */
const getDaysLeft = (endDate, now = new Date()) => watDayNumber(endDate) - watDayNumber(now);

/**
 * `{ state, daysLeft, dueDate }` for API responses. daysLeft is null without a deadline.
 */
const getDeadlineInfo = (project, now = new Date()) => {
  if (!project?.endDate) return { state: DEADLINE_STATES.NONE, daysLeft: null, dueDate: null };

  const daysLeft = getDaysLeft(project.endDate, now);
  const dueDate = new Date(project.endDate).toISOString();

  let state = DEADLINE_STATES.ON_TRACK;
  if (project.status === "COMPLETED") state = DEADLINE_STATES.COMPLETED;
  else if (daysLeft < 0) state = DEADLINE_STATES.OVERDUE;
  else if (daysLeft <= DUE_SOON_DAYS) state = DEADLINE_STATES.DUE_SOON;

  return { state, daysLeft, dueDate };
};

/** Adds the computed `deadline` field to a project object for responses. */
const withDeadline = (project, now = new Date()) =>
  project ? { ...project, deadline: getDeadlineInfo(project, now) } : project;

/**
 * Which reminder is due for an active project, or null. Each reminder goes out once
 * per deadline (the sent-at fields are cleared when the deadline changes). A project
 * found already overdue gets only the "passed" reminder.
 */
const getDueDeadlineReminder = (project, now = new Date()) => {
  if (!project?.endDate || project.isDeleted || project.status !== "ACTIVE") return null;

  const daysLeft = getDaysLeft(project.endDate, now);
  if (daysLeft < 0) return project.deadlinePassedNotifiedAt ? null : DEADLINE_REMINDERS.PASSED;
  if (daysLeft <= DUE_SOON_DAYS && !project.deadlineReminderSentAt) return DEADLINE_REMINDERS.APPROACHING;
  return null;
};

/** "today", "tomorrow" or "in N days". */
const describeDueIn = (daysLeft) => {
  if (daysLeft <= 0) return "today";
  if (daysLeft === 1) return "tomorrow";
  return `in ${daysLeft} days`;
};

/** e.g. "9 Dec 2026", in WAT. */
const formatDeadlineDate = (endDate) =>
  new Date(endDate).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Africa/Lagos",
  });

const badRequest = (message) => {
  const error = new Error(message);
  error.status = 400;
  return error;
};

const isInvalidDate = (value) => value instanceof Date && Number.isNaN(value.getTime());

/**
 * Check a project's start and end dates after an update is applied: either may
 * come from the update or from the stored project. Throws a 400 error.
 *
 * @param {Date|string|null|undefined} startDate
 * @param {Date|string|null|undefined} endDate - null/undefined means no deadline
 */
const assertValidProjectDates = (startDate, endDate) => {
  const start = startDate ? new Date(startDate) : null;
  const end = endDate ? new Date(endDate) : null;
  if (isInvalidDate(start)) throw badRequest("Invalid project start date.");
  if (isInvalidDate(end)) throw badRequest("Invalid project end date.");
  if (start && end && end.getTime() <= start.getTime()) {
    throw badRequest("Project end date must be after the start date.");
  }
};

module.exports = {
  assertValidProjectDates,
  DUE_SOON_DAYS,
  DEADLINE_STATES,
  DEADLINE_REMINDERS,
  getDaysLeft,
  getDeadlineInfo,
  withDeadline,
  getDueDeadlineReminder,
  describeDueIn,
  formatDeadlineDate,
};
