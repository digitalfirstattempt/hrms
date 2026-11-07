-- CreateEnum
CREATE TYPE "SupportRequestCategory" AS ENUM ('ACCOUNT', 'BILLING', 'TECHNICAL', 'QUESTION', 'OTHER');

-- CreateEnum
CREATE TYPE "SupportRequestStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED');

-- CreateTable
CREATE TABLE "support_requests" (
    "id" TEXT NOT NULL,
    "code" SERIAL NOT NULL,
    "agencyId" TEXT NOT NULL,
    "raisedById" TEXT NOT NULL,
    "category" "SupportRequestCategory" NOT NULL,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "SupportRequestStatus" NOT NULL DEFAULT 'OPEN',
    "assignedToId" TEXT,
    "resolutionNote" TEXT,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "support_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_request_changes" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "fromStatus" "SupportRequestStatus",
    "toStatus" "SupportRequestStatus" NOT NULL,
    "fromAssigneeId" TEXT,
    "toAssigneeId" TEXT,
    "note" TEXT,
    "changedById" TEXT NOT NULL,
    "byAgency" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "support_request_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "support_requests_code_key" ON "support_requests"("code");

-- CreateIndex
CREATE INDEX "support_requests_agencyId_createdAt_idx" ON "support_requests"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "support_requests_status_createdAt_idx" ON "support_requests"("status", "createdAt");

-- CreateIndex
CREATE INDEX "support_requests_raisedById_idx" ON "support_requests"("raisedById");

-- CreateIndex
CREATE INDEX "support_requests_assignedToId_idx" ON "support_requests"("assignedToId");

-- CreateIndex
CREATE INDEX "support_requests_resolvedById_idx" ON "support_requests"("resolvedById");

-- CreateIndex
CREATE INDEX "support_request_changes_requestId_idx" ON "support_request_changes"("requestId");

-- CreateIndex
CREATE INDEX "support_request_changes_changedById_idx" ON "support_request_changes"("changedById");

-- CreateIndex
CREATE INDEX "support_request_changes_fromAssigneeId_idx" ON "support_request_changes"("fromAssigneeId");

-- CreateIndex
CREATE INDEX "support_request_changes_toAssigneeId_idx" ON "support_request_changes"("toAssigneeId");

-- AddForeignKey
ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_raisedById_fkey" FOREIGN KEY ("raisedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_request_changes" ADD CONSTRAINT "support_request_changes_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "support_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_request_changes" ADD CONSTRAINT "support_request_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_request_changes" ADD CONSTRAINT "support_request_changes_fromAssigneeId_fkey" FOREIGN KEY ("fromAssigneeId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_request_changes" ADD CONSTRAINT "support_request_changes_toAssigneeId_fkey" FOREIGN KEY ("toAssigneeId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
