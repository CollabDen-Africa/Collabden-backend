const test = require("node:test");
const assert = require("node:assert/strict");
const {
  checkDisputeTransition,
  planMilestoneDecision,
  partyRoleOf,
  canPartyReadMessage,
} = require("../src/helpers/disputeRules");

const codeOf = (fn) => {
  try {
    fn();
  } catch (e) {
    return e.code;
  }
  return null;
};

test("dispute transitions: allowed moves pass", () => {
  assert.equal(checkDisputeTransition("OPEN", "UNDER_REVIEW"), null);
  assert.equal(checkDisputeTransition("UNDER_REVIEW", "AWAITING_RESPONSE"), null);
  assert.equal(checkDisputeTransition("AWAITING_RESPONSE", "UNDER_REVIEW"), null);
  assert.equal(checkDisputeTransition("RESOLVED", "CLOSED"), null);
});

test("dispute transitions: rejected moves carry a code", () => {
  assert.equal(checkDisputeTransition("OPEN", "OPEN").code, "NO_CHANGE");
  assert.equal(checkDisputeTransition("CLOSED", "OPEN").code, "INVALID_TRANSITION");
  assert.equal(checkDisputeTransition("OPEN", "BOGUS").code, "INVALID_STATUS");
  assert.equal(checkDisputeTransition("UNDER_REVIEW", "RESOLVED").code, "DECISION_REQUIRED");
});

const base = { milestoneAmount: 50000, collaboratorCount: 2, escrowRemaining: 100000 };

test("decision COLLABORATOR pays each collaborator the milestone amount", () => {
  const plan = planMilestoneDecision({ ...base, outcome: "COLLABORATOR" });
  assert.deepEqual(plan, { payoutPerCollaborator: 50000, totalPayout: 100000, refund: 0, milestoneStatus: "PAYMENT_RELEASED" });
});

test("decision CLIENT without refund resets the milestone", () => {
  const plan = planMilestoneDecision({ ...base, outcome: "CLIENT" });
  assert.equal(plan.milestoneStatus, "PENDING");
  assert.equal(plan.refund, 0);
});

test("decision CLIENT with refund must refund the whole milestone total", () => {
  const plan = planMilestoneDecision({ ...base, outcome: "CLIENT", clientRefundAmount: 100000 });
  assert.equal(plan.milestoneStatus, "REFUNDED");
  assert.equal(plan.refund, 100000);
  assert.equal(codeOf(() => planMilestoneDecision({ ...base, outcome: "CLIENT", clientRefundAmount: 40000 })), "AMOUNT_MISMATCH");
});

test("decision SPLIT checks totals and even division", () => {
  const plan = planMilestoneDecision({ ...base, outcome: "SPLIT", collaboratorPayoutAmount: 60000, clientRefundAmount: 40000 });
  assert.deepEqual(plan, { payoutPerCollaborator: 30000, totalPayout: 60000, refund: 40000, milestoneStatus: "PAYMENT_RELEASED" });
  assert.equal(
    codeOf(() => planMilestoneDecision({ ...base, outcome: "SPLIT", collaboratorPayoutAmount: 60000, clientRefundAmount: 30000 })),
    "AMOUNT_MISMATCH"
  );
  assert.equal(
    codeOf(() =>
      planMilestoneDecision({ ...base, outcome: "SPLIT", collaboratorPayoutAmount: 0.01, clientRefundAmount: 99999.99 })
    ),
    "AMOUNT_NOT_DIVISIBLE"
  );
  const allRefund = planMilestoneDecision({ ...base, outcome: "SPLIT", collaboratorPayoutAmount: 0, clientRefundAmount: 100000 });
  assert.equal(allRefund.milestoneStatus, "REFUNDED");
});

test("decision money checks: escrow cover, negatives, NONE, collaborators", () => {
  assert.equal(codeOf(() => planMilestoneDecision({ ...base, escrowRemaining: 99999, outcome: "COLLABORATOR" })), "INSUFFICIENT_ESCROW");
  assert.equal(codeOf(() => planMilestoneDecision({ ...base, outcome: "SPLIT", clientRefundAmount: -1 })), "INVALID_AMOUNT");
  assert.equal(codeOf(() => planMilestoneDecision({ ...base, outcome: "NONE", clientRefundAmount: 1 })), "INVALID_AMOUNT");
  assert.equal(codeOf(() => planMilestoneDecision({ ...base, collaboratorCount: 0, outcome: "COLLABORATOR" })), "NO_COLLABORATORS");
  assert.equal(codeOf(() => planMilestoneDecision({ ...base, outcome: "MAYBE" })), "INVALID_OUTCOME");
  assert.equal(planMilestoneDecision({ ...base, outcome: "NONE" }).milestoneStatus, "PENDING");
});

test("kobo rounding avoids float drift", () => {
  const plan = planMilestoneDecision({
    milestoneAmount: 0.3,
    collaboratorCount: 3,
    escrowRemaining: 0.9,
    outcome: "SPLIT",
    collaboratorPayoutAmount: 0.6,
    clientRefundAmount: 0.3,
  });
  assert.equal(plan.payoutPerCollaborator, 0.2);
});

test("party roles and message visibility", () => {
  const dispute = { reporterId: "a", reportedUserId: "b" };
  assert.equal(partyRoleOf(dispute, "a"), "COMPLAINANT");
  assert.equal(partyRoleOf(dispute, "b"), "RESPONDENT");
  assert.equal(partyRoleOf(dispute, "c"), null);

  assert.equal(canPartyReadMessage({ isInternal: true }, "COMPLAINANT", "a"), false);
  assert.equal(canPartyReadMessage({ recipient: "BOTH" }, "RESPONDENT", "b"), true);
  assert.equal(canPartyReadMessage({ recipient: "COMPLAINANT" }, "RESPONDENT", "b"), false);
  assert.equal(canPartyReadMessage({ senderUserId: "a", recipient: "ADMIN" }, "COMPLAINANT", "a"), true);
  assert.equal(canPartyReadMessage({ senderUserId: "a", recipient: "ADMIN" }, "RESPONDENT", "b"), false);
  assert.equal(canPartyReadMessage({ recipient: "BOTH" }, null, "x"), false);
});
