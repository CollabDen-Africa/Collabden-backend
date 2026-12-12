-- When the funding deadline reminders for an escrow went out (cleared when its fundingDeadline changes).
ALTER TABLE "Escrow" ADD COLUMN IF NOT EXISTS "fundingReminderSentAt" TIMESTAMP(3);
ALTER TABLE "Escrow" ADD COLUMN IF NOT EXISTS "fundingDeadlinePassedNotifiedAt" TIMESTAMP(3);

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'ESCROW_FUNDING_DEADLINE_APPROACHING';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'ESCROW_FUNDING_DEADLINE_PASSED';
