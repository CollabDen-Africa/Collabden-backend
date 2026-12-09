const test = require("node:test");
const assert = require("node:assert/strict");

const {
  getEscrowCompletionBlocker,
  assertProjectNotCompleted,
} = require("../src/helpers/projectCompletion");

const escrow = (status, milestoneStatuses) => ({
  status,
  milestones: milestoneStatuses.map((s) => ({ status: s })),
});

test("a project without an escrow can always be completed", () => {
  assert.equal(getEscrowCompletionBlocker(null), null);
  assert.equal(getEscrowCompletionBlocker(undefined), null);
});

test("an unfunded escrow proposal never blocks completion", () => {
  assert.equal(getEscrowCompletionBlocker(escrow("PENDING_FUNDING", ["PENDING", "PENDING"])), null);
});

test("a funded escrow with every milestone paid out allows completion", () => {
  for (const status of ["FUNDED", "LOCKED", "COMPLETED"]) {
    assert.equal(getEscrowCompletionBlocker(escrow(status, ["PAYMENT_RELEASED", "PAYMENT_RELEASED"])), null, status);
  }
});

test("unpaid milestones on a funded escrow block completion, with a count", () => {
  assert.match(
    getEscrowCompletionBlocker(escrow("FUNDED", ["PAYMENT_RELEASED", "APPROVED"])),
    /^1 escrow milestone has not been paid out yet\./
  );
  assert.match(
    getEscrowCompletionBlocker(escrow("LOCKED", ["SUBMITTED", "IN_PROGRESS", "PAYMENT_RELEASED"])),
    /^2 escrow milestones have not been paid out yet\./
  );
});

test("a disputed milestone blocks completion and is reported first", () => {
  assert.match(
    getEscrowCompletionBlocker(escrow("FUNDED", ["DISPUTED", "PENDING"])),
    /is disputed/
  );
});

test("assertProjectNotCompleted throws a 409 only for completed projects", () => {
  for (const status of ["ACTIVE", "INACTIVE"]) {
    assert.doesNotThrow(() => assertProjectNotCompleted({ status }, "New tasks can't be added."));
  }
  assert.throws(
    () => assertProjectNotCompleted({ status: "COMPLETED" }, "New tasks can't be added."),
    (error) => error.status === 409 && error.message === "This project has been completed. New tasks can't be added."
  );
});
