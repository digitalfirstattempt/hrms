-- T-851 (F-118, D-351 to D-353): the shape of a replacement liability row, held by the database as well as the API.
ALTER TABLE "vendor_payout_liabilities" ADD CONSTRAINT "vendor_payout_liabilities_amount" CHECK ("amountPaise" > 0 AND "daysServed" >= 0 AND "periodDays" > 0);
-- Decided exactly when not PROPOSED; approved rows carry the split, others none.
ALTER TABLE "vendor_payout_liabilities" ADD CONSTRAINT "vendor_payout_liabilities_decided" CHECK (
  ("status" = 'PROPOSED') = ("decidedAt" IS NULL AND "decidedById" IS NULL)
  AND ("status" = 'APPROVED') = ("reducedPaise" IS NOT NULL AND "clawbackPaise" IS NOT NULL)
);
ALTER TABLE "vendor_payout_liabilities" ADD CONSTRAINT "vendor_payout_liabilities_split" CHECK (
  "reducedPaise" IS NULL OR ("reducedPaise" >= 0 AND "clawbackPaise" >= 0 AND "reducedPaise" + "clawbackPaise" = "amountPaise")
);
-- A recovery is only of an open claw-back, and is complete or absent.
ALTER TABLE "vendor_payout_liabilities" ADD CONSTRAINT "vendor_payout_liabilities_recovered" CHECK (
  ("recoveredAt" IS NULL) = ("recoveredById" IS NULL)
  AND ("recoveredAt" IS NULL OR ("status" = 'APPROVED' AND "clawbackPaise" > 0))
);
