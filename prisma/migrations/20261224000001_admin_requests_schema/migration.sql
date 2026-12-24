-- Admin pages backend requests: disputes, payments, moderation, support, settings.
-- CreateEnum
CREATE TYPE "ReportCategory" AS ENUM ('SPAM', 'HARASSMENT', 'FRAUD', 'COPYRIGHT', 'OTHER');

-- CreateEnum
CREATE TYPE "ReportAction" AS ENUM ('NONE', 'WARNED', 'SUSPENDED', 'RESTRICTED', 'BANNED', 'CONTENT_HIDDEN');

-- CreateEnum
CREATE TYPE "SupportTicketPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "ModerationStatus" AS ENUM ('ACTIVE', 'RESTRICTED', 'HIDDEN', 'REMOVED');

-- DropForeignKey
ALTER TABLE "SupportTicketMessage" DROP CONSTRAINT "SupportTicketMessage_adminId_fkey";

-- AlterTable
ALTER TABLE "AdminAuditLog" ADD COLUMN     "reason" TEXT,
ADD COLUMN     "targetId" TEXT,
ADD COLUMN     "targetType" TEXT;

-- AlterTable
ALTER TABLE "Escrow" ADD COLUMN     "refundedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "currency" TEXT NOT NULL DEFAULT 'NGN',
ADD COLUMN     "disputeId" TEXT,
ADD COLUMN     "escrowId" TEXT,
ADD COLUMN     "flaggedAt" TIMESTAMP(3),
ADD COLUMN     "flaggedByAdminId" TEXT,
ADD COLUMN     "flaggedReason" TEXT,
ADD COLUMN     "milestoneId" TEXT,
ADD COLUMN     "projectId" TEXT;

-- AlterTable
ALTER TABLE "PaymentRecord" ADD COLUMN     "reviewDecision" TEXT,
ADD COLUMN     "reviewReason" TEXT,
ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedByAdminId" TEXT;

-- AlterTable
ALTER TABLE "SettingsAuditLog" ADD COLUMN     "reason" TEXT;

-- AlterTable
ALTER TABLE "PlatformGeneralSettings" ADD COLUMN     "dateFormat" TEXT NOT NULL DEFAULT 'DD/MM/YYYY',
ADD COLUMN     "platformWebsite" TEXT,
ADD COLUMN     "tagline" TEXT;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "moderatedAt" TIMESTAMP(3),
ADD COLUMN     "moderatedByAdminId" TEXT,
ADD COLUMN     "moderationReason" TEXT,
ADD COLUMN     "moderationStatus" "ModerationStatus" NOT NULL DEFAULT 'ACTIVE';

-- AlterTable
ALTER TABLE "SupportTicket" ADD COLUMN     "priority" "SupportTicketPriority" NOT NULL DEFAULT 'MEDIUM';

-- AlterTable
ALTER TABLE "SupportTicketMessage" ADD COLUMN     "userId" TEXT,
ALTER COLUMN "adminId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Dispute" ADD COLUMN     "amount" DECIMAL(12,2),
ADD COLUMN     "milestoneId" TEXT;

-- AlterTable
ALTER TABLE "DisputeDecision" ADD COLUMN     "clientRefundAmount" DECIMAL(12,2),
ADD COLUMN     "collaboratorPayoutAmount" DECIMAL(12,2),
ADD COLUMN     "execution" JSONB DEFAULT '{}',
ADD COLUMN     "notifyParties" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "DisputeEvidenceRequest" ADD COLUMN     "groupId" TEXT,
ADD COLUMN     "partyRole" TEXT;

-- AlterTable
ALTER TABLE "DisputeMessage" ADD COLUMN     "recipient" TEXT NOT NULL DEFAULT 'BOTH';

-- AlterTable
ALTER TABLE "DisputeAuditLog" ADD COLUMN     "reason" TEXT;

-- AlterTable
ALTER TABLE "Report" ADD COLUMN     "actionTaken" "ReportAction",
ADD COLUMN     "assignedAdminId" TEXT,
ADD COLUMN     "category" "ReportCategory" NOT NULL DEFAULT 'OTHER',
ADD COLUMN     "resolution" TEXT,
ADD COLUMN     "resolvedAt" TIMESTAMP(3),
ADD COLUMN     "resolvedByAdminId" TEXT;

-- AlterTable
ALTER TABLE "UserProfile" ADD COLUMN     "marketplaceModeratedAt" TIMESTAMP(3),
ADD COLUMN     "marketplaceStatus" "ModerationStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "marketplaceStatusReason" TEXT;

-- AlterTable
ALTER TABLE "LegalAgreement" ADD COLUMN     "moderatedAt" TIMESTAMP(3),
ADD COLUMN     "moderatedByAdminId" TEXT,
ADD COLUMN     "moderationReason" TEXT,
ADD COLUMN     "moderationStatus" "ModerationStatus" NOT NULL DEFAULT 'ACTIVE';

-- CreateTable
CREATE TABLE "PlatformPaymentSettings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "platformFeePercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "escrowProcessingFeePercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "disputeFeeAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "minWithdrawalAmount" DECIMAL(12,2) NOT NULL DEFAULT 1000,
    "maxWithdrawalAmount" DECIMAL(12,2),
    "dailyWithdrawalLimit" DECIMAL(12,2),
    "withdrawalApprovalThreshold" DECIMAL(12,2),
    "withdrawalProcessingTime" TEXT NOT NULL DEFAULT '1-3 business days',
    "newSellerPayoutHoldDays" INTEGER NOT NULL DEFAULT 0,
    "cardPaymentsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "bankTransferPaymentsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "ussdPaymentsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "walletPaymentsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "PlatformPaymentSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DisputeEvidence" (
    "id" TEXT NOT NULL,
    "disputeId" TEXT NOT NULL,
    "requestId" TEXT,
    "submittedByUserId" TEXT,
    "submittedByAdminId" TEXT,
    "type" TEXT NOT NULL,
    "title" TEXT,
    "description" TEXT,
    "url" TEXT,
    "storagePath" TEXT,
    "fileName" TEXT,
    "mimeType" TEXT,
    "size" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DisputeEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DisputeEvidence_disputeId_idx" ON "DisputeEvidence"("disputeId");

-- CreateIndex
CREATE INDEX "DisputeEvidence_requestId_idx" ON "DisputeEvidence"("requestId");

-- CreateIndex
CREATE INDEX "AdminAuditLog_adminId_idx" ON "AdminAuditLog"("adminId");

-- CreateIndex
CREATE INDEX "AdminAuditLog_targetUserId_idx" ON "AdminAuditLog"("targetUserId");

-- CreateIndex
CREATE INDEX "AdminAuditLog_targetType_targetId_idx" ON "AdminAuditLog"("targetType", "targetId");

-- CreateIndex
CREATE INDEX "AdminAuditLog_action_idx" ON "AdminAuditLog"("action");

-- CreateIndex
CREATE INDEX "AdminAuditLog_createdAt_idx" ON "AdminAuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "Transaction_projectId_idx" ON "Transaction"("projectId");

-- CreateIndex
CREATE INDEX "Transaction_escrowId_idx" ON "Transaction"("escrowId");

-- CreateIndex
CREATE INDEX "Transaction_milestoneId_idx" ON "Transaction"("milestoneId");

-- CreateIndex
CREATE INDEX "Transaction_disputeId_idx" ON "Transaction"("disputeId");

-- CreateIndex
CREATE INDEX "Transaction_createdAt_idx" ON "Transaction"("createdAt");

-- CreateIndex
CREATE INDEX "PaymentRecord_type_status_idx" ON "PaymentRecord"("type", "status");

-- CreateIndex
CREATE INDEX "SupportTicket_priority_idx" ON "SupportTicket"("priority");

-- CreateIndex
CREATE INDEX "Dispute_milestoneId_idx" ON "Dispute"("milestoneId");

-- CreateIndex
CREATE INDEX "Dispute_transactionId_idx" ON "Dispute"("transactionId");

-- CreateIndex
CREATE INDEX "DisputeEvidenceRequest_requestedFrom_idx" ON "DisputeEvidenceRequest"("requestedFrom");

-- CreateIndex
CREATE INDEX "Report_status_idx" ON "Report"("status");

-- CreateIndex
CREATE INDEX "Report_category_idx" ON "Report"("category");

-- CreateIndex
CREATE INDEX "Report_reporterId_idx" ON "Report"("reporterId");

-- CreateIndex
CREATE INDEX "Report_reportedUserId_idx" ON "Report"("reportedUserId");

-- CreateIndex
CREATE INDEX "Report_projectId_idx" ON "Report"("projectId");

-- CreateIndex
CREATE INDEX "Report_agreementId_idx" ON "Report"("agreementId");

-- CreateIndex
CREATE INDEX "Report_assignedAdminId_idx" ON "Report"("assignedAdminId");

-- CreateIndex
CREATE INDEX "Report_createdAt_idx" ON "Report"("createdAt");

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_escrowId_fkey" FOREIGN KEY ("escrowId") REFERENCES "Escrow"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "EscrowMilestone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicketMessage" ADD CONSTRAINT "SupportTicketMessage_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicketMessage" ADD CONSTRAINT "SupportTicketMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "UserProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dispute" ADD CONSTRAINT "Dispute_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "EscrowMilestone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisputeEvidence" ADD CONSTRAINT "DisputeEvidence_disputeId_fkey" FOREIGN KEY ("disputeId") REFERENCES "Dispute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisputeEvidence" ADD CONSTRAINT "DisputeEvidence_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "DisputeEvidenceRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisputeEvidence" ADD CONSTRAINT "DisputeEvidence_submittedByUserId_fkey" FOREIGN KEY ("submittedByUserId") REFERENCES "UserProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisputeEvidence" ADD CONSTRAINT "DisputeEvidence_submittedByAdminId_fkey" FOREIGN KEY ("submittedByAdminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_assignedAdminId_fkey" FOREIGN KEY ("assignedAdminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_resolvedByAdminId_fkey" FOREIGN KEY ("resolvedByAdminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

