-- Collaborators are notified when the owner moves a funded milestone's due date.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'MILESTONE_DUE_DATE_CHANGED';
