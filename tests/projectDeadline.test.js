const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getDaysLeft,
  getDeadlineInfo,
  withDeadline,
  getDueDeadlineReminder,
  describeDueIn,
  formatDeadlineDate,
} = require("../src/helpers/projectDeadline");

const now = new Date("2026-12-09T12:00:00Z"); // 13:00 WAT, Dec 9
const active = (endDate, extra = {}) => ({ endDate, status: "ACTIVE", isDeleted: false, ...extra });

test("days left are counted in WAT calendar days", () => {
  assert.equal(getDaysLeft("2026-12-09T00:00:00Z", now), 0);
  assert.equal(getDaysLeft("2026-12-12T00:00:00Z", now), 3);
  assert.equal(getDaysLeft("2026-12-08T00:00:00Z", now), -1);
  // 23:30 UTC on Dec 9 is already Dec 10 in Lagos.
  assert.equal(getDaysLeft("2026-12-09T23:30:00Z", now), 1);
  // A date picked as local midnight in Lagos (Dec 10 00:00 WAT) is Dec 10.
  assert.equal(getDaysLeft("2026-12-09T23:00:00Z", now), 1);
});

test("deadline states", () => {
  assert.deepEqual(getDeadlineInfo({ endDate: null, status: "ACTIVE" }, now), { state: "NONE", daysLeft: null, dueDate: null });
  assert.equal(getDeadlineInfo(active("2026-12-20T00:00:00Z"), now).state, "ON_TRACK");
  assert.equal(getDeadlineInfo(active("2026-12-12T00:00:00Z"), now).state, "DUE_SOON");
  assert.equal(getDeadlineInfo(active("2026-12-09T00:00:00Z"), now).state, "DUE_SOON");
  assert.equal(getDeadlineInfo(active("2026-12-08T00:00:00Z"), now).state, "OVERDUE");
  assert.equal(getDeadlineInfo(active("2026-12-08T00:00:00Z", { status: "COMPLETED" }), now).state, "COMPLETED");
  assert.deepEqual(withDeadline(active("2026-12-13T00:00:00Z"), now).deadline, {
    state: "ON_TRACK",
    daysLeft: 4,
    dueDate: "2026-12-13T00:00:00.000Z",
  });
  assert.equal(withDeadline(null), null);
});

test("which reminder is due", () => {
  assert.equal(getDueDeadlineReminder(active("2026-12-20T00:00:00Z"), now), null);
  assert.equal(getDueDeadlineReminder(active("2026-12-12T00:00:00Z"), now), "APPROACHING");
  assert.equal(getDueDeadlineReminder(active("2026-12-12T00:00:00Z", { deadlineReminderSentAt: now }), now), null);
  assert.equal(getDueDeadlineReminder(active("2026-12-08T00:00:00Z"), now), "PASSED");
  assert.equal(getDueDeadlineReminder(active("2026-12-08T00:00:00Z", { deadlineReminderSentAt: now }), now), "PASSED");
  assert.equal(getDueDeadlineReminder(active("2026-12-08T00:00:00Z", { deadlinePassedNotifiedAt: now }), now), null);
  assert.equal(getDueDeadlineReminder(active("2026-12-08T00:00:00Z", { status: "COMPLETED" }), now), null);
  assert.equal(getDueDeadlineReminder(active("2026-12-08T00:00:00Z", { status: "INACTIVE" }), now), null);
  assert.equal(getDueDeadlineReminder(active("2026-12-08T00:00:00Z", { isDeleted: true }), now), null);
  assert.equal(getDueDeadlineReminder(active(null), now), null);
});

test("reminder wording", () => {
  assert.equal(describeDueIn(0), "today");
  assert.equal(describeDueIn(1), "tomorrow");
  assert.equal(describeDueIn(3), "in 3 days");
  assert.equal(formatDeadlineDate("2026-12-09T23:30:00Z"), "10 Dec 2026");
});

const { assertValidProjectDates } = require("../src/helpers/projectDeadline");

test("project dates: end must be after start, either may be missing", () => {
  assert.doesNotThrow(() => assertValidProjectDates("2026-01-01", "2026-02-01"));
  assert.doesNotThrow(() => assertValidProjectDates(new Date("2026-01-01"), null));
  assert.doesNotThrow(() => assertValidProjectDates(null, "2026-02-01"));
  assert.doesNotThrow(() => assertValidProjectDates(undefined, undefined));
  for (const [start, end] of [["2026-02-01", "2026-01-01"], ["2026-02-01", "2026-02-01"]]) {
    assert.throws(() => assertValidProjectDates(start, end), (e) => e.status === 400 && /after the start date/.test(e.message));
  }
  assert.throws(() => assertValidProjectDates(new Date("nope"), null), (e) => e.status === 400 && /start date/.test(e.message));
  assert.throws(() => assertValidProjectDates("2026-01-01", new Date("nope")), (e) => e.status === 400 && /end date/.test(e.message));
});
