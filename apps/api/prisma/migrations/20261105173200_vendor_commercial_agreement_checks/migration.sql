-- A version's terms hold together: a percent kind has basis points and no flat amount, a flat kind the reverse (T-847, D-330).
ALTER TABLE "vendor_commercial_agreements" ADD CONSTRAINT "vendor_commercial_agreements_terms" CHECK (
  ("payoutKind" = 'PERCENT_OF_CTC' AND "payoutBasisPoints" BETWEEN 1 AND 10000 AND "payoutFlatPaise" IS NULL)
  OR ("payoutKind" = 'FLAT' AND "payoutFlatPaise" > 0 AND "payoutBasisPoints" IS NULL)
);
ALTER TABLE "vendor_commercial_agreements" ADD CONSTRAINT "vendor_commercial_agreements_days" CHECK (
  "payoutDays" BETWEEN 0 AND 3650 AND ("replacementDays" IS NULL OR "replacementDays" BETWEEN 0 AND 3650) AND "version" >= 1
);
ALTER TABLE "vendor_commercial_agreements" ADD CONSTRAINT "vendor_commercial_agreements_void_complete" CHECK (
  ("voidedAt" IS NULL) = ("voidedById" IS NULL) AND ("voidedAt" IS NULL) = ("voidReason" IS NULL)
);
