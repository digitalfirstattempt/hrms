-- AlterTable
ALTER TABLE "requirement_changes" ADD COLUMN     "fromReplacementDays" INTEGER,
ADD COLUMN     "toReplacementDays" INTEGER;

-- CreateTable
CREATE TABLE "requirement_replacement_days_requests" (
    "id" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "fromDays" INTEGER,
    "toDays" INTEGER,
    "reason" TEXT NOT NULL,
    "status" "RequirementStatusRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requirement_replacement_days_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "requirement_replacement_days_requests_requirementId_idx" ON "requirement_replacement_days_requests"("requirementId");

-- CreateIndex
CREATE INDEX "requirement_replacement_days_requests_requestedById_idx" ON "requirement_replacement_days_requests"("requestedById");

-- CreateIndex
CREATE INDEX "requirement_replacement_days_requests_decidedById_idx" ON "requirement_replacement_days_requests"("decidedById");

-- CreateIndex
CREATE INDEX "requirement_replacement_days_requests_createdAt_idx" ON "requirement_replacement_days_requests"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "requirement_replacement_days_requests_requirementId_key" ON "requirement_replacement_days_requests"("requirementId") WHERE ("status" = 'PENDING');

-- AddForeignKey
ALTER TABLE "requirement_replacement_days_requests" ADD CONSTRAINT "requirement_replacement_days_requests_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_replacement_days_requests" ADD CONSTRAINT "requirement_replacement_days_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_replacement_days_requests" ADD CONSTRAINT "requirement_replacement_days_requests_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Days like requirements.replacementDays (0 to 3650); a decision has a time and a person, like hold and close requests (T-1746).
ALTER TABLE "requirement_replacement_days_requests" ADD CONSTRAINT "requirement_replacement_days_requests_days_check"
  CHECK (("fromDays" IS NULL OR "fromDays" BETWEEN 0 AND 3650) AND ("toDays" IS NULL OR "toDays" BETWEEN 0 AND 3650));
ALTER TABLE "requirement_replacement_days_requests" ADD CONSTRAINT "requirement_replacement_days_requests_decided_check"
  CHECK (("status" = 'PENDING' AND "decidedAt" IS NULL AND "decidedById" IS NULL)
      OR ("status" = 'CANCELLED')
      OR ("status" IN ('APPROVED', 'REJECTED') AND "decidedAt" IS NOT NULL AND "decidedById" IS NOT NULL));
