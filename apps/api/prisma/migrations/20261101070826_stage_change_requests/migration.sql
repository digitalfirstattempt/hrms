-- CreateEnum
CREATE TYPE "StageRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationKind" ADD VALUE 'STAGE_CHANGE_ASKED';
ALTER TYPE "NotificationKind" ADD VALUE 'STAGE_CHANGE_DECIDED';

-- CreateTable
CREATE TABLE "stage_change_requests" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "fromStage" "Stage" NOT NULL,
    "toStage" "Stage" NOT NULL,
    "status" "StageRequestStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stage_change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stage_request_status_changes" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "fromStatus" "StageRequestStatus",
    "toStatus" "StageRequestStatus" NOT NULL,
    "changedById" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stage_request_status_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stage_change_requests_requestedById_idx" ON "stage_change_requests"("requestedById");

-- CreateIndex
CREATE INDEX "stage_change_requests_status_createdAt_idx" ON "stage_change_requests"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "stage_change_requests_submissionId_key" ON "stage_change_requests"("submissionId") WHERE ("status" = 'PENDING');

-- CreateIndex
CREATE INDEX "stage_request_status_changes_requestId_idx" ON "stage_request_status_changes"("requestId");

-- CreateIndex
CREATE INDEX "stage_request_status_changes_changedById_idx" ON "stage_request_status_changes"("changedById");

-- AddForeignKey
ALTER TABLE "stage_change_requests" ADD CONSTRAINT "stage_change_requests_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "submissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stage_change_requests" ADD CONSTRAINT "stage_change_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stage_request_status_changes" ADD CONSTRAINT "stage_request_status_changes_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "stage_change_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stage_request_status_changes" ADD CONSTRAINT "stage_request_status_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
