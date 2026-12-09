-- Per-user "cleared" markers for the shared project activity log.
CREATE TABLE IF NOT EXISTS "ActivityLogHide" (
    "id" TEXT NOT NULL,
    "activityLogId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityLogHide_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ActivityLogHide_userId_idx" ON "ActivityLogHide"("userId");

CREATE UNIQUE INDEX IF NOT EXISTS "ActivityLogHide_activityLogId_userId_key" ON "ActivityLogHide"("activityLogId", "userId");

DO $$ BEGIN
    ALTER TABLE "ActivityLogHide" ADD CONSTRAINT "ActivityLogHide_activityLogId_fkey" FOREIGN KEY ("activityLogId") REFERENCES "ActivityLog"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    ALTER TABLE "ActivityLogHide" ADD CONSTRAINT "ActivityLogHide_userId_fkey" FOREIGN KEY ("userId") REFERENCES "UserProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;
