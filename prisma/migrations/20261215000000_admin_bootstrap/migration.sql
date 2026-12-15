-- One row per used admin bootstrap secret (SHA-256 hash), so each secret creates only one admin.
CREATE TABLE IF NOT EXISTS "AdminBootstrapUse" (
    "id" TEXT NOT NULL,
    "secretHash" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminBootstrapUse_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "AdminBootstrapUse_secretHash_key" ON "AdminBootstrapUse"("secretHash");
