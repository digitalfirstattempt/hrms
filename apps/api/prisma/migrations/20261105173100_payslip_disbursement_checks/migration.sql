-- T-902 (D-339, D-340): rules the schema cannot say. A disbursement is 1 paisa or more; a failed one carries the bank's reason,
-- a reversed one who reversed it, when and why. A payslip never shows more paid than its net, and its state follows the sum.
ALTER TABLE "payslip_disbursements"
  ADD CONSTRAINT "payslip_disbursements_amount_positive" CHECK ("amountPaise" >= 1),
  ADD CONSTRAINT "payslip_disbursements_failure_reason" CHECK (("status" = 'FAILED') = ("failureReason" IS NOT NULL)),
  ADD CONSTRAINT "payslip_disbursements_reversal" CHECK (
    ("status" = 'REVERSED') = ("reverseReason" IS NOT NULL AND "reversedAt" IS NOT NULL AND "reversedById" IS NOT NULL)
  );

ALTER TABLE "payslips"
  ADD CONSTRAINT "payslips_disbursed_range" CHECK (
    "disbursedPaise" >= 0
    AND "disbursedPaise" <= "grossPaise" + "earningsPaise" - "unpaidLeavePaise" - "deductionsPaise"
  ),
  ADD CONSTRAINT "payslips_disbursement_counts" CHECK ("failedDisbursements" >= 0 AND "reversedDisbursements" >= 0),
  ADD CONSTRAINT "payslips_disbursement_state" CHECK (
    ("disbursementState" = 'PENDING') = ("disbursedPaise" = 0)
    AND ("disbursementState" <> 'PAID' OR "disbursedPaise" = "grossPaise" + "earningsPaise" - "unpaidLeavePaise" - "deductionsPaise")
  );
