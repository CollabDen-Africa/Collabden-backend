/**
 * Rules for admin dispute handling, kept free of database access so they can be tested.
 */

const DISPUTE_STATUSES = ["OPEN", "UNDER_REVIEW", "AWAITING_RESPONSE", "RESOLVED", "CLOSED"];

/**
 * Status changes an admin may make through PATCH /admin/disputes/:id/status.
 * RESOLVED is reached only by recording a decision; a RESOLVED dispute can
 * only be CLOSED, and a CLOSED dispute is final.
 */
const DISPUTE_TRANSITIONS = {
  OPEN: ["UNDER_REVIEW", "AWAITING_RESPONSE", "CLOSED"],
  UNDER_REVIEW: ["OPEN", "AWAITING_RESPONSE", "CLOSED"],
  AWAITING_RESPONSE: ["UNDER_REVIEW", "OPEN", "CLOSED"],
  RESOLVED: ["CLOSED"],
  CLOSED: [],
};

/**
 * Check a status change. Returns null when allowed, otherwise
 * { code, message } describing why not.
 */
const checkDisputeTransition = (from, to, { hasDecision = false } = {}) => {
  if (!DISPUTE_STATUSES.includes(to)) {
    return { code: "INVALID_STATUS", message: `Status must be one of ${DISPUTE_STATUSES.join(", ")}` };
  }
  if (from === to) {
    return { code: "NO_CHANGE", message: `The dispute is already ${to}` };
  }
  if (to === "RESOLVED") {
    return hasDecision
      ? { code: "INVALID_TRANSITION", message: "The dispute was already resolved by its decision" }
      : { code: "DECISION_REQUIRED", message: "Record a decision to resolve a dispute" };
  }
  const allowed = DISPUTE_TRANSITIONS[from] || [];
  if (!allowed.includes(to)) {
    return {
      code: "INVALID_TRANSITION",
      message: `Cannot move a dispute from ${from} to ${to}. Allowed: ${allowed.join(", ") || "none"}`,
    };
  }
  return null;
};

const DECISION_OUTCOMES = ["CLIENT", "COLLABORATOR", "SPLIT", "NONE"];
const PARTY_RECIPIENTS = ["COMPLAINANT", "RESPONDENT", "BOTH"];

const toKobo = (value) => Math.round(Number(value || 0) * 100);
const fromKobo = (kobo) => kobo / 100;

/**
 * Work out what a decision on an ESCROW_MILESTONE dispute does with money.
 *
 * - COLLABORATOR: each milestone collaborator receives the full milestone amount
 *   (the same rule as a normal release); the milestone becomes PAYMENT_RELEASED.
 * - CLIENT without a refund amount: no money moves; the milestone goes back to
 *   PENDING so the collaborators can resubmit.
 * - CLIENT with clientRefundAmount: the whole milestone total goes back to the
 *   payer's wallet (ESCROW_REFUND); the milestone becomes REFUNDED. The amount
 *   must equal the milestone total.
 * - SPLIT: collaboratorPayoutAmount is shared equally between the milestone's
 *   collaborators and clientRefundAmount goes back to the payer. Together they
 *   must equal the milestone total, so nothing is left stranded in escrow.
 * - NONE: no money moves; the milestone goes back to PENDING.
 *
 * milestoneTotal = milestone.amount × collaboratorCount.
 * Returns { payoutPerCollaborator, totalPayout, refund, milestoneStatus } in naira,
 * or throws { code, message } (plain object) when the amounts don't fit.
 */
const planMilestoneDecision = ({
  outcome,
  milestoneAmount,
  collaboratorCount,
  escrowRemaining,
  clientRefundAmount,
  collaboratorPayoutAmount,
}) => {
  if (!DECISION_OUTCOMES.includes(outcome)) {
    throw { code: "INVALID_OUTCOME", message: `Outcome must be one of ${DECISION_OUTCOMES.join(", ")}` };
  }
  const count = Number(collaboratorCount) || 0;
  const perMilestoneKobo = toKobo(milestoneAmount);
  const totalKobo = perMilestoneKobo * count;
  const remainingKobo = toKobo(escrowRemaining);
  const refundKobo = toKobo(clientRefundAmount);
  const payoutKobo = toKobo(collaboratorPayoutAmount);

  if (refundKobo < 0 || payoutKobo < 0) {
    throw { code: "INVALID_AMOUNT", message: "Amounts cannot be negative" };
  }

  const ensureEscrowCovers = (kobo) => {
    if (kobo > remainingKobo) {
      throw {
        code: "INSUFFICIENT_ESCROW",
        message: `The escrow holds ₦${fromKobo(remainingKobo).toLocaleString()} but this decision needs ₦${fromKobo(kobo).toLocaleString()}`,
      };
    }
  };

  const needsCollaborators = () => {
    if (count === 0) {
      throw { code: "NO_COLLABORATORS", message: "The milestone has no collaborators to pay" };
    }
  };

  switch (outcome) {
    case "COLLABORATOR": {
      needsCollaborators();
      if (refundKobo > 0) {
        throw { code: "INVALID_AMOUNT", message: "A COLLABORATOR decision cannot refund the client; use SPLIT" };
      }
      ensureEscrowCovers(totalKobo);
      return {
        payoutPerCollaborator: fromKobo(perMilestoneKobo),
        totalPayout: fromKobo(totalKobo),
        refund: 0,
        milestoneStatus: "PAYMENT_RELEASED",
      };
    }
    case "CLIENT": {
      if (payoutKobo > 0) {
        throw { code: "INVALID_AMOUNT", message: "A CLIENT decision cannot pay collaborators; use SPLIT" };
      }
      if (refundKobo === 0) {
        return { payoutPerCollaborator: 0, totalPayout: 0, refund: 0, milestoneStatus: "PENDING" };
      }
      if (refundKobo !== totalKobo) {
        throw {
          code: "AMOUNT_MISMATCH",
          message: `A refund must return the whole milestone total of ₦${fromKobo(totalKobo).toLocaleString()}; use SPLIT for a partial refund`,
        };
      }
      ensureEscrowCovers(refundKobo);
      return { payoutPerCollaborator: 0, totalPayout: 0, refund: fromKobo(refundKobo), milestoneStatus: "REFUNDED" };
    }
    case "SPLIT": {
      needsCollaborators();
      if (payoutKobo + refundKobo !== totalKobo) {
        throw {
          code: "AMOUNT_MISMATCH",
          message: `collaboratorPayoutAmount + clientRefundAmount must equal the milestone total of ₦${fromKobo(totalKobo).toLocaleString()}`,
        };
      }
      if (payoutKobo % count !== 0) {
        throw {
          code: "AMOUNT_NOT_DIVISIBLE",
          message: `collaboratorPayoutAmount must split evenly between ${count} collaborators`,
        };
      }
      ensureEscrowCovers(totalKobo);
      return {
        payoutPerCollaborator: fromKobo(payoutKobo / count),
        totalPayout: fromKobo(payoutKobo),
        refund: fromKobo(refundKobo),
        milestoneStatus: payoutKobo > 0 ? "PAYMENT_RELEASED" : "REFUNDED",
      };
    }
    case "NONE":
    default: {
      if (payoutKobo > 0 || refundKobo > 0) {
        throw { code: "INVALID_AMOUNT", message: "A NONE decision moves no money" };
      }
      return { payoutPerCollaborator: 0, totalPayout: 0, refund: 0, milestoneStatus: "PENDING" };
    }
  }
};

/** A party's role on a dispute: COMPLAINANT (reporter), RESPONDENT (reported user) or null. */
const partyRoleOf = (dispute, userId) => {
  if (!dispute || !userId) return null;
  if (dispute.reporterId === userId) return "COMPLAINANT";
  if (dispute.reportedUserId === userId) return "RESPONDENT";
  return null;
};

/**
 * Whether a party may read a message. Internal messages are admin-only;
 * a user's own message (recipient ADMIN) is visible only to its sender;
 * admin messages go to COMPLAINANT, RESPONDENT or BOTH.
 */
const canPartyReadMessage = (message, role, viewerId) => {
  if (!role || message.isInternal) return false;
  if (message.senderUserId) return message.senderUserId === viewerId;
  const recipient = message.recipient || "BOTH";
  return recipient === "BOTH" || recipient === role;
};

module.exports = {
  DISPUTE_STATUSES,
  DISPUTE_TRANSITIONS,
  checkDisputeTransition,
  DECISION_OUTCOMES,
  PARTY_RECIPIENTS,
  planMilestoneDecision,
  partyRoleOf,
  canPartyReadMessage,
};
