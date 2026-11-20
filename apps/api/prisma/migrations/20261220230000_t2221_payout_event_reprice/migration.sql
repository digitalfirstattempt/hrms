-- T-2221 (D-22221): a percent-of-revenue job payout that is still due and unpaid follows the placement's new invoice
-- line after a void; the REPRICED event keeps the amount before and after. Existing rows have neither (CHECK holds).
-- Written from `prisma migrate diff` (the shadow database cannot replay 20261120160030 in order).

-- AlterEnum
ALTER TYPE "VendorPayoutEventKind" ADD VALUE 'REPRICED';

-- AlterTable
ALTER TABLE "vendor_payout_events" ADD COLUMN     "fromAmountPaise" INTEGER,
ADD COLUMN     "toAmountPaise" INTEGER;

-- Both amounts are set exactly on a REPRICED row, and never negative. `kind` is compared as text: the new enum value
-- cannot be used as a literal in the transaction that adds it.
ALTER TABLE "vendor_payout_events" ADD CONSTRAINT "vendor_payout_events_reprice_amounts" CHECK (
  ("kind"::text = 'REPRICED') = ("fromAmountPaise" IS NOT NULL AND "toAmountPaise" IS NOT NULL)
  AND ("fromAmountPaise" IS NULL) = ("toAmountPaise" IS NULL)
  AND ("fromAmountPaise" IS NULL OR "fromAmountPaise" >= 0)
  AND ("toAmountPaise" IS NULL OR "toAmountPaise" >= 0)
);
