const prisma = require("../../../config/prismaClient");
const { publishEvent } = require("../../../events/publisher");
const EVENT_TYPES = require("../../../events/eventTypes");
const { DAY_MS } = require("../../../helpers/watTime");
const {
  DUE_SOON_DAYS,
  DEADLINE_REMINDERS,
  getDaysLeft,
  getDueDeadlineReminder,
} = require("../../../helpers/projectDeadline");

/**
 * Send any deadline reminders that are due: "approaching" when an active project's
 * deadline is DUE_SOON_DAYS days away or fewer, and "passed" once it's overdue.
 * Each reminder is claimed with a conditional update before it's published, so it
 * goes out once even if two runs overlap, and not at all if the owner changed the
 * deadline in the meantime. Returns how many reminders were sent.
 */
const processProjectDeadlines = async (now = new Date()) => {
  const candidates = await prisma.project.findMany({
    where: {
      status: "ACTIVE",
      isDeleted: false,
      // Superset of "due within DUE_SOON_DAYS WAT days"; the helper decides exactly.
      endDate: { not: null, lte: new Date(now.getTime() + (DUE_SOON_DAYS + 2) * DAY_MS) },
      OR: [{ deadlineReminderSentAt: null }, { deadlinePassedNotifiedAt: null }],
    },
    select: {
      id: true,
      name: true,
      ownerId: true,
      status: true,
      isDeleted: true,
      endDate: true,
      deadlineReminderSentAt: true,
      deadlinePassedNotifiedAt: true,
      collaborators: { where: { isActive: true }, select: { userId: true } },
    },
  });

  let sent = 0;

  for (const project of candidates) {
    const reminder = getDueDeadlineReminder(project, now);
    if (!reminder) continue;

    const passed = reminder === DEADLINE_REMINDERS.PASSED;
    const { count } = await prisma.project.updateMany({
      where: {
        id: project.id,
        status: "ACTIVE",
        endDate: project.endDate,
        ...(passed ? { deadlinePassedNotifiedAt: null } : { deadlineReminderSentAt: null }),
      },
      // Once overdue, the "approaching" reminder is no longer useful.
      data: passed
        ? { deadlinePassedNotifiedAt: now, deadlineReminderSentAt: project.deadlineReminderSentAt || now }
        : { deadlineReminderSentAt: now },
    });
    if (count === 0) continue;

    const collaboratorIds = project.collaborators
      .map((c) => c.userId)
      .filter((id) => id !== project.ownerId);

    await publishEvent(
      passed ? EVENT_TYPES.PROJECT_DEADLINE_PASSED : EVENT_TYPES.PROJECT_DEADLINE_APPROACHING,
      {
        projectId: project.id,
        projectName: project.name,
        ownerId: project.ownerId,
        collaboratorIds,
        endDate: project.endDate.toISOString(),
        daysLeft: getDaysLeft(project.endDate, now),
      }
    );
    sent++;
  }

  return sent;
};

module.exports = {
  processProjectDeadlines,
};
