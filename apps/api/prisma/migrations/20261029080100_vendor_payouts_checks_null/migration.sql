-- Fix forward of vendor_payouts_checks (T-702): a CHECK passes when it evaluates to NULL, and
-- `NULL BETWEEN 1 AND 10000` is NULL, so a kind with its amount missing slipped through. Every
-- column a kind needs is now tested with IS NOT NULL.

ALTER TABLE "vendors" DROP CONSTRAINT "vendors_payout_terms";
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_payout_terms" CHECK (
  (
    "payoutKind" IS NULL
    AND "payoutBasisPoints" IS NULL
    AND "payoutFlatPaise" IS NULL
    AND "payoutDays" IS NULL
  )
  OR (
    "payoutKind" = 'PERCENT_OF_CTC'
    AND "payoutBasisPoints" IS NOT NULL
    AND "payoutBasisPoints" BETWEEN 1 AND 10000
    AND "payoutFlatPaise" IS NULL
    AND "payoutDays" IS NOT NULL
    AND "payoutDays" BETWEEN 0 AND 3650
  )
  OR (
    "payoutKind" = 'FLAT'
    AND "payoutFlatPaise" IS NOT NULL
    AND "payoutFlatPaise" > 0
    AND "payoutBasisPoints" IS NULL
    AND "payoutDays" IS NOT NULL
    AND "payoutDays" BETWEEN 0 AND 3650
  )
);

ALTER TABLE "vendor_payouts" DROP CONSTRAINT "vendor_payouts_terms_snapshot";
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_terms_snapshot" CHECK (
  (
    "kind" = 'PERCENT_OF_CTC'
    AND "basisPoints" IS NOT NULL
    AND "basisPoints" BETWEEN 1 AND 10000
    AND "flatPaise" IS NULL
    AND "ctcPaise" IS NOT NULL
    AND "ctcPaise" > 0
  )
  OR (
    "kind" = 'FLAT'
    AND "flatPaise" IS NOT NULL
    AND "flatPaise" > 0
    AND "basisPoints" IS NULL
    AND ("ctcPaise" IS NULL OR "ctcPaise" > 0)
  )
);

ALTER TABLE "vendor_payouts" DROP CONSTRAINT "vendor_payouts_payment_complete";
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_payment_complete" CHECK (
  (
    "status" = 'PAID'
    AND "paidOn" IS NOT NULL
    AND "method" IS NOT NULL
    AND "paidById" IS NOT NULL
    AND "tdsPaise" IS NOT NULL
    AND "tdsPaise" BETWEEN 0 AND "amountPaise"
  )
  OR (
    "status" <> 'PAID'
    AND "paidOn" IS NULL
    AND "method" IS NULL
    AND "reference" IS NULL
    AND "tdsPaise" IS NULL
    AND "vendorInvoiceNo" IS NULL
    AND "paidById" IS NULL
  )
);
