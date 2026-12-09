-- AlterEnum: notify collaborators when the owner marks a project as completed
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'PROJECT_COMPLETED';
