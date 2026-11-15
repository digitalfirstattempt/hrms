-- CreateEnum
CREATE TYPE "RequirementStatusRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "requirement_status_requests" (
    "id" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "requestedStatus" "RequirementStatus" NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "RequirementStatusRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requirement_status_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "requirement_status_requests_requirementId_idx" ON "requirement_status_requests"("requirementId");

-- CreateIndex
CREATE INDEX "requirement_status_requests_requestedById_idx" ON "requirement_status_requests"("requestedById");

-- CreateIndex
CREATE INDEX "requirement_status_requests_decidedById_idx" ON "requirement_status_requests"("decidedById");

-- CreateIndex
CREATE INDEX "requirement_status_requests_createdAt_idx" ON "requirement_status_requests"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "requirement_status_requests_requirementId_key" ON "requirement_status_requests"("requirementId") WHERE ("status" = 'PENDING');

-- AddForeignKey
ALTER TABLE "requirement_status_requests" ADD CONSTRAINT "requirement_status_requests_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_status_requests" ADD CONSTRAINT "requirement_status_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_status_requests" ADD CONSTRAINT "requirement_status_requests_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Only hold and close need the Owner's approval; a rejection or cancellation is decided or closed with a time (T-1734).
ALTER TABLE "requirement_status_requests" ADD CONSTRAINT "requirement_status_requests_status_check"
  CHECK ("requestedStatus" IN ('ON_HOLD', 'CLOSED'));
ALTER TABLE "requirement_status_requests" ADD CONSTRAINT "requirement_status_requests_decided_check"
  CHECK (("status" = 'PENDING' AND "decidedAt" IS NULL AND "decidedById" IS NULL)
      OR ("status" = 'CANCELLED')
      OR ("status" IN ('APPROVED', 'REJECTED') AND "decidedAt" IS NOT NULL AND "decidedById" IS NOT NULL));
