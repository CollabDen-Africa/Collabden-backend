-- Collaborators are notified when the owner moves or removes a project deadline.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'PROJECT_DEADLINE_CHANGED';
