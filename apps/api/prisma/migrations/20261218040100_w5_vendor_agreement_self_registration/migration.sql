-- T-1702 (D-2201): a vendor accepts the agreement on its own registration form, before it has a login.
ALTER TYPE "VendorAgreementAcceptanceMethod" ADD VALUE 'SELF_REGISTRATION';

-- Exactly one accepter, except on a registration-form row, which has none (the name and email then are kept).
-- The method is compared as text: a new enum value cannot be used in the transaction that adds it.
ALTER TABLE "vendor_agreement_acceptances" DROP CONSTRAINT "vendor_agreement_acceptances_one_accepter";

ALTER TABLE "vendor_agreement_acceptances"
  ADD CONSTRAINT "vendor_agreement_acceptances_one_accepter"
  CHECK (
    CASE WHEN "acceptanceMethod"::text = 'SELF_REGISTRATION'
      THEN "acceptedById" IS NULL AND "acceptedByVendorUserId" IS NULL AND "acceptedByName" IS NOT NULL
      ELSE ("acceptedById" IS NOT NULL) <> ("acceptedByVendorUserId" IS NOT NULL)
    END
  );
