-- The excess of a credit note over what its invoice owed is 0 to the note's total, and has a mode exactly when above 0;
-- only a credit note has one (T-9860, D-981).
ALTER TABLE "invoice_notes" ADD CONSTRAINT "invoice_notes_excess_range" CHECK (
  "excessPaise" >= 0 AND "excessPaise" <= "totalPaise"
);
ALTER TABLE "invoice_notes" ADD CONSTRAINT "invoice_notes_excess_mode" CHECK (
  ("excessPaise" > 0) = ("excessMode" IS NOT NULL)
);
ALTER TABLE "invoice_notes" ADD CONSTRAINT "invoice_notes_excess_credit_only" CHECK (
  "excessPaise" = 0 OR "kind" = 'CREDIT'
);
