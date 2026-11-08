-- The reason columns follow the status, as on payslip disbursements (T-1092, D-1105).
ALTER TABLE "settlement_disbursements" ADD CONSTRAINT "settlement_disbursements_amount_positive" CHECK ("amountPaise" > 0);
ALTER TABLE "settlement_disbursements" ADD CONSTRAINT "settlement_disbursements_failure_reason" CHECK (
  ("status" = 'FAILED') = ("failureReason" IS NOT NULL)
);
ALTER TABLE "settlement_disbursements" ADD CONSTRAINT "settlement_disbursements_reverse_columns" CHECK (
  ("status" = 'REVERSED') = ("reverseReason" IS NOT NULL AND "reversedAt" IS NOT NULL AND "reversedById" IS NOT NULL)
);
