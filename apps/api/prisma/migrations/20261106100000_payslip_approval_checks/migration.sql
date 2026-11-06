-- T-902 (D-339, D-340): approval is both-or-neither; a payslip with no net pay is PAID from the start, so the state rule
-- is PENDING exactly when nothing was paid and something is owed.
ALTER TABLE "payslips" DROP CONSTRAINT "payslips_disbursement_state";
UPDATE "payslips" SET "disbursementState" = 'PAID'
  WHERE "grossPaise" + "earningsPaise" - "unpaidLeavePaise" - "deductionsPaise" <= 0 AND "disbursedPaise" = 0;
ALTER TABLE "payslips"
  ADD CONSTRAINT "payslips_approval_pair" CHECK (("approvedAt" IS NULL) = ("approvedById" IS NULL)),
  ADD CONSTRAINT "payslips_disbursement_state" CHECK (
    ("disbursementState" = 'PENDING') = ("disbursedPaise" = 0 AND "grossPaise" + "earningsPaise" - "unpaidLeavePaise" - "deductionsPaise" > 0)
    AND ("disbursementState" <> 'PAID' OR "disbursedPaise" = "grossPaise" + "earningsPaise" - "unpaidLeavePaise" - "deductionsPaise"
         OR "grossPaise" + "earningsPaise" - "unpaidLeavePaise" - "deductionsPaise" <= 0)
  );
