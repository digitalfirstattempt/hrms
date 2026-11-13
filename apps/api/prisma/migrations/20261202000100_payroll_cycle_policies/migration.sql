-- CreateTable
CREATE TABLE "payroll_cycle_policies" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "cycleStartDay" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_cycle_policies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payroll_cycle_policies_createdById_idx" ON "payroll_cycle_policies"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_cycle_policies_agencyId_version_key" ON "payroll_cycle_policies"("agencyId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_cycle_policies_agencyId_effectiveFrom_key" ON "payroll_cycle_policies"("agencyId", "effectiveFrom");

-- AddForeignKey
ALTER TABLE "payroll_cycle_policies" ADD CONSTRAINT "payroll_cycle_policies_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_cycle_policies" ADD CONSTRAINT "payroll_cycle_policies_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The day a cycle starts is 1 to 28, so every month has it.
ALTER TABLE "payroll_cycle_policies" ADD CONSTRAINT "payroll_cycle_policies_start_day" CHECK ("cycleStartDay" BETWEEN 1 AND 28);
