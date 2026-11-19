-- CreateEnum
CREATE TYPE "PolicyScopeKind" AS ENUM ('EMPLOYEE', 'EMPLOYEE_TYPE', 'DEPARTMENT', 'AGENCY');

-- DropIndex
DROP INDEX "payroll_cycle_policies_agencyId_effectiveFrom_key";

-- AlterTable
ALTER TABLE "payroll_cycle_policies" ADD COLUMN     "scopeKind" "PolicyScopeKind" NOT NULL DEFAULT 'AGENCY',
ADD COLUMN     "scopeLabel" TEXT,
ADD COLUMN     "scopeUserId" TEXT,
ADD COLUMN     "scopeValue" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "attendance_rule_overrides" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "scopeKind" "PolicyScopeKind" NOT NULL,
    "scopeValue" TEXT NOT NULL,
    "scopeLabel" TEXT,
    "scopeUserId" TEXT,
    "activeHoursTargetMinutes" INTEGER,
    "lunchAllowanceMinutes" INTEGER,
    "teaAllowanceMinutes" INTEGER,
    "lateGraceMinutes" INTEGER,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "archivedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_rule_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "attendance_rule_overrides_agencyId_archivedAt_idx" ON "attendance_rule_overrides"("agencyId", "archivedAt");

-- CreateIndex
CREATE INDEX "attendance_rule_overrides_scopeUserId_idx" ON "attendance_rule_overrides"("scopeUserId");

-- CreateIndex
CREATE INDEX "attendance_rule_overrides_createdById_idx" ON "attendance_rule_overrides"("createdById");

-- CreateIndex
CREATE INDEX "attendance_rule_overrides_archivedById_idx" ON "attendance_rule_overrides"("archivedById");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_rule_overrides_agencyId_scopeKind_scopeValue_key" ON "attendance_rule_overrides"("agencyId", "scopeKind", "scopeValue") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE INDEX "payroll_cycle_policies_scopeUserId_idx" ON "payroll_cycle_policies"("scopeUserId");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_cycle_policies_agencyId_scopeKind_scopeValue_effect_key" ON "payroll_cycle_policies"("agencyId", "scopeKind", "scopeValue", "effectiveFrom");

-- AddForeignKey
ALTER TABLE "payroll_cycle_policies" ADD CONSTRAINT "payroll_cycle_policies_scopeUserId_fkey" FOREIGN KEY ("scopeUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_rule_overrides" ADD CONSTRAINT "attendance_rule_overrides_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_rule_overrides" ADD CONSTRAINT "attendance_rule_overrides_scopeUserId_fkey" FOREIGN KEY ("scopeUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_rule_overrides" ADD CONSTRAINT "attendance_rule_overrides_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_rule_overrides" ADD CONSTRAINT "attendance_rule_overrides_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- T-2149 (D-2149): the scope columns agree with the kind. An EMPLOYEE scope names its person; the FK may later clear
-- scopeUserId (a deleted user), so for it only "set for EMPLOYEE alone" is checked.
ALTER TABLE "payroll_cycle_policies" ADD CONSTRAINT "payroll_cycle_policies_scope_check" CHECK (
  ("scopeKind" = 'AGENCY' AND "scopeValue" = '' AND "scopeUserId" IS NULL)
  OR ("scopeKind" <> 'AGENCY' AND "scopeValue" <> '' AND ("scopeKind" = 'EMPLOYEE' OR "scopeUserId" IS NULL))
);

ALTER TABLE "attendance_rule_overrides" ADD CONSTRAINT "attendance_rule_overrides_scope_check" CHECK (
  "scopeKind" <> 'AGENCY' AND "scopeValue" <> '' AND ("scopeKind" = 'EMPLOYEE' OR "scopeUserId" IS NULL)
);

-- Each value within its agency setting's limits, and a rule set names at least one value.
ALTER TABLE "attendance_rule_overrides" ADD CONSTRAINT "attendance_rule_overrides_values_check" CHECK (
  ("activeHoursTargetMinutes" IS NULL OR "activeHoursTargetMinutes" BETWEEN 0 AND 1440)
  AND ("lunchAllowanceMinutes" IS NULL OR "lunchAllowanceMinutes" BETWEEN 0 AND 240)
  AND ("teaAllowanceMinutes" IS NULL OR "teaAllowanceMinutes" BETWEEN 0 AND 240)
  AND ("lateGraceMinutes" IS NULL OR "lateGraceMinutes" BETWEEN 0 AND 240)
  AND num_nonnulls("activeHoursTargetMinutes", "lunchAllowanceMinutes", "teaAllowanceMinutes", "lateGraceMinutes") > 0
);

