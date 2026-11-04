-- CreateEnum
CREATE TYPE "RequirementApprovalStatus" AS ENUM ('NOT_SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'REQUIREMENT_APPROVAL_ASKED';
ALTER TYPE "NotificationKind" ADD VALUE 'REQUIREMENT_APPROVAL_DECIDED';

-- AlterTable
ALTER TABLE "requirements" ADD COLUMN     "approvalNote" TEXT,
ADD COLUMN     "approvalStatus" "RequirementApprovalStatus" NOT NULL DEFAULT 'APPROVED';

-- CreateTable
CREATE TABLE "requirement_approval_changes" (
    "id" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "fromStatus" "RequirementApprovalStatus" NOT NULL,
    "toStatus" "RequirementApprovalStatus" NOT NULL,
    "note" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requirement_approval_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "requirement_approval_changes_requirementId_idx" ON "requirement_approval_changes"("requirementId");

-- CreateIndex
CREATE INDEX "requirement_approval_changes_changedById_idx" ON "requirement_approval_changes"("changedById");

-- CreateIndex
CREATE INDEX "requirement_approval_changes_createdAt_idx" ON "requirement_approval_changes"("createdAt");

-- AddForeignKey
ALTER TABLE "requirement_approval_changes" ADD CONSTRAINT "requirement_approval_changes_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_approval_changes" ADD CONSTRAINT "requirement_approval_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
