-- Vendor payout terms, the joining's offered CTC and the payout rows (T-702, D-100).

-- A vendor has no terms, or a kind with exactly its own amount and the days until it falls due.
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_payout_terms" CHECK (
  (
    "payoutKind" IS NULL
    AND "payoutBasisPoints" IS NULL
    AND "payoutFlatPaise" IS NULL
    AND "payoutDays" IS NULL
  )
  OR (
    "payoutKind" = 'PERCENT_OF_CTC'
    AND "payoutBasisPoints" BETWEEN 1 AND 10000
    AND "payoutFlatPaise" IS NULL
    AND "payoutDays" BETWEEN 0 AND 3650
  )
  OR (
    "payoutKind" = 'FLAT'
    AND "payoutFlatPaise" > 0
    AND "payoutBasisPoints" IS NULL
    AND "payoutDays" BETWEEN 0 AND 3650
  )
);

ALTER TABLE "joinings" ADD CONSTRAINT "joinings_annual_ctc_positive" CHECK ("annualCtcPaise" IS NULL OR "annualCtcPaise" > 0);

-- A payout's snapshot: the kind sets exactly its own rate, a percent payout has the CTC it came from.
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_terms_snapshot" CHECK (
  (
    "kind" = 'PERCENT_OF_CTC'
    AND "basisPoints" BETWEEN 1 AND 10000
    AND "flatPaise" IS NULL
    AND "ctcPaise" > 0
  )
  OR (
    "kind" = 'FLAT'
    AND "flatPaise" > 0
    AND "basisPoints" IS NULL
    AND ("ctcPaise" IS NULL OR "ctcPaise" > 0)
  )
);

ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_amount_range" CHECK ("amountPaise" >= 0);

-- The payment columns are all set exactly when the payout is PAID, and TDS is part of the amount.
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_payment_complete" CHECK (
  (
    "status" = 'PAID'
    AND "paidOn" IS NOT NULL
    AND "method" IS NOT NULL
    AND "paidById" IS NOT NULL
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

-- A cancelled payout says why, and only a cancelled one does.
ALTER TABLE "vendor_payouts" ADD CONSTRAINT "vendor_payouts_cancel_reason" CHECK (("status" = 'CANCELLED') = ("cancelledReason" IS NOT NULL));
