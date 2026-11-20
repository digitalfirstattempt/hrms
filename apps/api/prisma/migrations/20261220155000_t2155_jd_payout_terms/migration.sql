-- AlterTable
ALTER TABLE "incentive_rules" ADD COLUMN     "onReceipts" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "vendor_payouts" ADD COLUMN     "jdTermKind" "PayoutTermKind";

-- T-2155, D-22155b: only a percent-of-fee rule can be paid on the fee received.
ALTER TABLE "incentive_rules" ADD CONSTRAINT "incentive_rules_on_receipts_percent" CHECK (NOT "onReceipts" OR "kind" = 'PERCENT_OF_FEE');

-- T-2155, D-22155: a row priced by the job's term is stored as a flat row of the term's amount.
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_jd_term_flat" CHECK ("jdTermKind" IS NULL OR "kind" = 'FLAT');
