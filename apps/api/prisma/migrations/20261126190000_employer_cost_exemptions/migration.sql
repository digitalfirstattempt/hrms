-- CreateEnum
CREATE TYPE "EmployerCostExemptionAction" AS ENUM ('CREATED', 'ARCHIVED');

-- CreateTable
CREATE TABLE "employer_cost_exemptions" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "componentName" TEXT NOT NULL,
    "reason" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employer_cost_exemptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employer_cost_exemption_changes" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "exemptionId" TEXT NOT NULL,
    "action" "EmployerCostExemptionAction" NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employer_cost_exemption_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employer_cost_exemptions_userId_idx" ON "employer_cost_exemptions"("userId");

-- CreateIndex
CREATE INDEX "employer_cost_exemptions_createdById_idx" ON "employer_cost_exemptions"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "employer_cost_exemptions_agencyId_userId_componentName_key" ON "employer_cost_exemptions"("agencyId", "userId", "componentName") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE INDEX "employer_cost_exemption_changes_exemptionId_createdAt_idx" ON "employer_cost_exemption_changes"("exemptionId", "createdAt");

-- CreateIndex
CREATE INDEX "employer_cost_exemption_changes_agencyId_createdAt_idx" ON "employer_cost_exemption_changes"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "employer_cost_exemption_changes_changedById_idx" ON "employer_cost_exemption_changes"("changedById");

-- AddForeignKey
ALTER TABLE "employer_cost_exemptions" ADD CONSTRAINT "employer_cost_exemptions_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employer_cost_exemptions" ADD CONSTRAINT "employer_cost_exemptions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employer_cost_exemptions" ADD CONSTRAINT "employer_cost_exemptions_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employer_cost_exemption_changes" ADD CONSTRAINT "employer_cost_exemption_changes_exemptionId_fkey" FOREIGN KEY ("exemptionId") REFERENCES "employer_cost_exemptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employer_cost_exemption_changes" ADD CONSTRAINT "employer_cost_exemption_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
