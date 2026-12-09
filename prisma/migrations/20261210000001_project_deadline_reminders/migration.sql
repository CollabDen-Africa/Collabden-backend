-- When the deadline reminders for a project went out (cleared when its endDate changes).
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "deadlineReminderSentAt" TIMESTAMP(3);
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "deadlinePassedNotifiedAt" TIMESTAMP(3);

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'PROJECT_DEADLINE_APPROACHING';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'PROJECT_DEADLINE_PASSED';
