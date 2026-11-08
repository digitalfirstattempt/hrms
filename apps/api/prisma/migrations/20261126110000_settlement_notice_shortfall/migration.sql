-- AlterTable
ALTER TABLE "deployment_settlements" ADD COLUMN     "dailySalaryPaise" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "noticeGivenOn" DATE,
ADD COLUMN     "noticePeriodDays" INTEGER,
ADD COLUMN     "noticeShortDays" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "noticeShortfallPaise" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "employee_deployments" ADD COLUMN     "noticeGivenOn" DATE;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "noticePeriodDays" INTEGER;

-- T-1091, D-965: the net identity now includes the notice shortfall; notice days are bounded.
ALTER TABLE "deployment_settlements"
  DROP CONSTRAINT "deployment_settlements_money_check",
  ADD CONSTRAINT "deployment_settlements_money_check" CHECK (
    "monthlySalaryPaise" > 0 AND "salaryDuePaise" >= 0 AND "unpaidLeavePaise" >= 0
    AND "deductionsPaise" >= 0 AND "netPaise" >= 0
    AND "dailySalaryPaise" >= 0 AND "noticeShortDays" >= 0 AND "noticeShortfallPaise" >= 0
    AND "netPaise" = "salaryDuePaise" - "unpaidLeavePaise" - "deductionsPaise" - "noticeShortfallPaise"
    AND "workedDays" >= 0 AND "workingDays" >= 0 AND "workedDays" <= "workingDays"
  );
ALTER TABLE "users"
  ADD CONSTRAINT "users_notice_period_days_check" CHECK ("noticePeriodDays" IS NULL OR ("noticePeriodDays" >= 0 AND "noticePeriodDays" <= 365));
