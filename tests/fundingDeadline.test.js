const test = require("node:test");
const assert = require("node:assert/strict");
const {
  FUNDING_DEADLINE_STATES: S,
  isFundingDeadlineOnOrAfterToday,
  getFundingDeadlineInfo,
  getDueFundingReminder,
} = require("../src/helpers/fundingDeadline");

const now = new Date("2026-12-12T12:00:00Z"); // 13:00 WAT, Dec 12
const escrow = (fundingDeadline, extra = {}) => ({
  status: "PENDING_FUNDING",
  fundingDeadline: fundingDeadline ? new Date(fundingDeadline) : null,
  project: { status: "ACTIVE", isDeleted: false },
  ...extra,
});

test("funding deadline must be today (WAT) or later", () => {
  assert.equal(isFundingDeadlineOnOrAfterToday("2026-12-12", now), true);
  assert.equal(isFundingDeadlineOnOrAfterToday("2026-12-11T23:30:00Z", now), true); // 00:30 WAT Dec 12
  assert.equal(isFundingDeadlineOnOrAfterToday("2026-12-11", now), false);
});

test("funding deadline states", () => {
  assert.deepEqual(getFundingDeadlineInfo(null, now), { state: S.NONE, daysLeft: null, dueDate: null });
  assert.equal(getFundingDeadlineInfo(escrow("2027-01-20"), now).state, S.ON_TRACK);
  assert.equal(getFundingDeadlineInfo(escrow("2026-12-14"), now).state, S.DUE_SOON);
  assert.equal(getFundingDeadlineInfo(escrow("2026-12-12"), now).daysLeft, 0);
  assert.equal(getFundingDeadlineInfo(escrow("2026-12-10"), now).state, S.OVERDUE);
  assert.equal(getFundingDeadlineInfo(escrow("2026-12-10", { status: "LOCKED" }), now).state, S.FUNDED);
});

test("funding reminders: approaching once, passed once, only while unfunded on an active project", () => {
  assert.equal(getDueFundingReminder(escrow("2026-12-14"), now), "APPROACHING");
  assert.equal(getDueFundingReminder(escrow("2026-12-14", { fundingReminderSentAt: now }), now), null);
  assert.equal(getDueFundingReminder(escrow("2027-01-20"), now), null);
  assert.equal(getDueFundingReminder(escrow("2026-12-10"), now), "PASSED");
  assert.equal(getDueFundingReminder(escrow("2026-12-10", { fundingDeadlinePassedNotifiedAt: now }), now), null);
  assert.equal(getDueFundingReminder(escrow("2026-12-10", { status: "LOCKED" }), now), null);
  assert.equal(getDueFundingReminder(escrow("2026-12-10", { project: { status: "COMPLETED", isDeleted: false } }), now), null);
  assert.equal(getDueFundingReminder(escrow("2026-12-10", { project: { status: "ACTIVE", isDeleted: true } }), now), null);
  assert.equal(getDueFundingReminder(escrow(null), now), null);
});
