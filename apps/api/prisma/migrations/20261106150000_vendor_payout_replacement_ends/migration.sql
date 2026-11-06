-- AlterTable
ALTER TABLE "vendor_payouts" ADD COLUMN "replacementEndsOn" DATE;

-- Backfill (T-995, D-390): joining date + the replacement days of the terms the row was raised under (its agreement
-- version, else the vendor's standard terms). A row whose terms have no replacement period stays null.
UPDATE "vendor_payouts" p
SET "replacementEndsOn" = j."joiningDate" + (
  CASE
    WHEN p."agreementId" IS NOT NULL THEN (SELECT a."replacementDays" FROM "vendor_commercial_agreements" a WHERE a."id" = p."agreementId")
    ELSE (SELECT v."replacementDays" FROM "vendors" v WHERE v."id" = p."vendorId")
  END
)
FROM "joinings" j
WHERE j."id" = p."joiningId"
  AND (
    CASE
      WHEN p."agreementId" IS NOT NULL THEN (SELECT a."replacementDays" FROM "vendor_commercial_agreements" a WHERE a."id" = p."agreementId")
      ELSE (SELECT v."replacementDays" FROM "vendors" v WHERE v."id" = p."vendorId")
    END
  ) IS NOT NULL;
