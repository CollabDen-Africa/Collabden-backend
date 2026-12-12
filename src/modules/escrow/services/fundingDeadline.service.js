const prisma = require("../../../config/prismaClient");
const { publishEvent } = require("../../../events/publisher");
const EVENT_TYPES = require("../../../events/eventTypes");
const { DAY_MS } = require("../../../helpers/watTime");
const { DUE_SOON_DAYS, DEADLINE_REMINDERS, getDaysLeft } = require("../../../helpers/projectDeadline");
const { getDueFundingReminder } = require("../../../helpers/fundingDeadline");

/**
 * Send any escrow funding reminders that are due to project owners: "approaching"
 * when an unfunded escrow's funding deadline is DUE_SOON_DAYS days away or fewer,
 * and "passed" once it's overdue. Passing the deadline changes nothing else: the
 * escrow stays open for funding.
 * Each reminder is claimed with a conditional update before it's published, so it
 * goes out once even if two runs overlap, and not at all if the escrow was funded
 * or the deadline changed in the meantime. Returns how many reminders were sent.
 */
const processEscrowFundingDeadlines = async (now = new Date()) => {
  const candidates = await prisma.escrow.findMany({
    where: {
      status: "PENDING_FUNDING",
      // Superset of "due within DUE_SOON_DAYS WAT days"; the helper decides exactly.
      fundingDeadline: { not: null, lte: new Date(now.getTime() + (DUE_SOON_DAYS + 2) * DAY_MS) },
      OR: [{ fundingReminderSentAt: null }, { fundingDeadlinePassedNotifiedAt: null }],
      project: { status: "ACTIVE", isDeleted: false },
    },
    select: {
      id: true,
      projectId: true,
      status: true,
      totalAmount: true,
      fundingDeadline: true,
      fundingReminderSentAt: true,
      fundingDeadlinePassedNotifiedAt: true,
      project: { select: { name: true, ownerId: true, status: true, isDeleted: true } },
    },
  });

  let sent = 0;

  for (const escrow of candidates) {
    const reminder = getDueFundingReminder(escrow, now);
    if (!reminder) continue;

    const passed = reminder === DEADLINE_REMINDERS.PASSED;
    const { count } = await prisma.escrow.updateMany({
      where: {
        id: escrow.id,
        status: "PENDING_FUNDING",
        fundingDeadline: escrow.fundingDeadline,
        ...(passed ? { fundingDeadlinePassedNotifiedAt: null } : { fundingReminderSentAt: null }),
      },
      // Once overdue, the "approaching" reminder is no longer useful.
      data: passed
        ? { fundingDeadlinePassedNotifiedAt: now, fundingReminderSentAt: escrow.fundingReminderSentAt || now }
        : { fundingReminderSentAt: now },
    });
    if (count === 0) continue;

    await publishEvent(
      passed ? EVENT_TYPES.ESCROW_FUNDING_DEADLINE_PASSED : EVENT_TYPES.ESCROW_FUNDING_DEADLINE_APPROACHING,
      {
        escrowId: escrow.id,
        projectId: escrow.projectId,
        projectName: escrow.project.name,
        ownerId: escrow.project.ownerId,
        totalAmount: Number(escrow.totalAmount),
        fundingDeadline: escrow.fundingDeadline.toISOString(),
        daysLeft: getDaysLeft(escrow.fundingDeadline, now),
      }
    );
    sent++;
  }

  return sent;
};

module.exports = {
  processEscrowFundingDeadlines,
};
