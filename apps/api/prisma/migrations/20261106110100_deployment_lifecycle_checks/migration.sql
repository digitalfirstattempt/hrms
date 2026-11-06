-- T-904, D-354, D-355: money columns and the net identity of a settlement draft.
ALTER TABLE "deployment_settlements"
  ADD CONSTRAINT "deployment_settlements_money_check" CHECK (
    "monthlySalaryPaise" > 0 AND "salaryDuePaise" >= 0 AND "unpaidLeavePaise" >= 0
    AND "deductionsPaise" >= 0 AND "netPaise" >= 0
    AND "netPaise" = "salaryDuePaise" - "unpaidLeavePaise" - "deductionsPaise"
    AND "workedDays" >= 0 AND "workingDays" >= 0 AND "workedDays" <= "workingDays"
  ),
  ADD CONSTRAINT "deployment_settlements_approval_check" CHECK (
    ("status" = 'APPROVED') = ("approvedAt" IS NOT NULL AND "approvedById" IS NOT NULL)
  );
