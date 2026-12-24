/**
 * Rules for completing a project, and for what a completed project still allows.
 * Pure (no Prisma or Redis), so they can be unit tested.
 */

const COMPLETED_PROJECT_STATUS = "COMPLETED";

/**
 * Why the project's escrow stops it from being completed, or null if it doesn't.
 * An unfunded proposal (PENDING_FUNDING) holds no money, so it never blocks;
 * once funded, every milestone must be paid out and none may be disputed.
 */
const getEscrowCompletionBlocker = (escrow) => {
  if (!escrow || escrow.status === "PENDING_FUNDING") return null;

  const milestones = escrow.milestones || [];

  if (milestones.some((m) => m.status === "DISPUTED")) {
    return "An escrow milestone on this project is disputed. Resolve the dispute before marking the project as completed.";
  }

  // REFUNDED: a dispute decision returned the milestone money to the payer, so it is settled.
  const unpaid = milestones.filter((m) => !["PAYMENT_RELEASED", "REFUNDED"].includes(m.status)).length;
  if (unpaid > 0) {
    return `${unpaid} escrow milestone${unpaid === 1 ? " has" : "s have"} not been paid out yet. Release every milestone before marking the project as completed.`;
  }

  return null;
};

/**
 * Throw a 409 when the project is completed. `blocked` names what is refused,
 * e.g. "New tasks can't be added."
 */
const assertProjectNotCompleted = (project, blocked) => {
  if (project?.status === COMPLETED_PROJECT_STATUS) {
    const error = new Error(`This project has been completed. ${blocked}`);
    error.status = 409;
    throw error;
  }
};

module.exports = {
  COMPLETED_PROJECT_STATUS,
  getEscrowCompletionBlocker,
  assertProjectNotCompleted,
};
