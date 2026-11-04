-- CreateEnum
CREATE TYPE "ClientApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterTable: clients that exist now stay APPROVED (T-831, D-222); new rows start PENDING.
ALTER TABLE "clients" ADD COLUMN     "approvalDecidedAt" TIMESTAMP(3),
ADD COLUMN     "approvalDecidedById" TEXT,
ADD COLUMN     "approvalReason" TEXT,
ADD COLUMN     "approvalStatus" "ClientApprovalStatus" NOT NULL DEFAULT 'APPROVED';
ALTER TABLE "clients" ALTER COLUMN "approvalStatus" SET DEFAULT 'PENDING';

-- A pending client has no decision; a rejection always has a reason.
ALTER TABLE "clients" ADD CONSTRAINT "clients_approval_decision_check" CHECK (
  ("approvalStatus" = 'PENDING' AND "approvalDecidedById" IS NULL AND "approvalDecidedAt" IS NULL AND "approvalReason" IS NULL)
  OR ("approvalStatus" = 'APPROVED')
  OR ("approvalStatus" = 'REJECTED' AND "approvalReason" IS NOT NULL)
);

-- CreateTable
CREATE TABLE "client_approval_changes" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "fromStatus" "ClientApprovalStatus" NOT NULL,
    "toStatus" "ClientApprovalStatus" NOT NULL,
    "reason" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_approval_changes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "client_approval_changes_reason_check" CHECK ("toStatus" <> 'REJECTED' OR "reason" IS NOT NULL)
);

-- CreateIndex
CREATE INDEX "client_approval_changes_clientId_idx" ON "client_approval_changes"("clientId");

-- CreateIndex
CREATE INDEX "client_approval_changes_changedById_idx" ON "client_approval_changes"("changedById");

-- CreateIndex
CREATE INDEX "client_approval_changes_createdAt_idx" ON "client_approval_changes"("createdAt");

-- CreateIndex
CREATE INDEX "clients_approvalStatus_idx" ON "clients"("approvalStatus");

-- CreateIndex
CREATE INDEX "clients_approvalDecidedById_idx" ON "clients"("approvalDecidedById");

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_approvalDecidedById_fkey" FOREIGN KEY ("approvalDecidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_approval_changes" ADD CONSTRAINT "client_approval_changes_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_approval_changes" ADD CONSTRAINT "client_approval_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
