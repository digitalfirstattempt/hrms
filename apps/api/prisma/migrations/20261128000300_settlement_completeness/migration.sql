-- AlterTable
ALTER TABLE "deployment_settlements" ADD COLUMN     "earningLines" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "earningsPaise" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "incentiveIds" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "incentivesPaise" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tdsPaise" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tdsRegime" "TaxRegime";

-- T-1090, D-1131: the net identity now includes earnings, incentives and TDS.
ALTER TABLE "deployment_settlements"
  DROP CONSTRAINT "deployment_settlements_money_check",
  ADD CONSTRAINT "deployment_settlements_money_check" CHECK (
    "monthlySalaryPaise" > 0 AND "salaryDuePaise" >= 0 AND "unpaidLeavePaise" >= 0
    AND "deductionsPaise" >= 0 AND "netPaise" >= 0
    AND "earningsPaise" >= 0 AND "incentivesPaise" >= 0 AND "tdsPaise" >= 0
    AND "dailySalaryPaise" >= 0 AND "noticeShortDays" >= 0 AND "noticeShortfallPaise" >= 0
    AND "netPaise" = "salaryDuePaise" + "earningsPaise" + "incentivesPaise" - "unpaidLeavePaise" - "deductionsPaise" - "tdsPaise" - "noticeShortfallPaise"
    AND "workedDays" >= 0 AND "workingDays" >= 0 AND "workedDays" <= "workingDays"
  );
