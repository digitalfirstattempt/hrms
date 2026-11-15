-- T-1718 (D-1718): the vendor accepts the agreement itself; the row keeps which vendor login and the name then.
ALTER TABLE "vendor_agreement_acceptances"
  ALTER COLUMN "acceptedById" DROP NOT NULL,
  ADD COLUMN "acceptedByVendorUserId" TEXT,
  ADD COLUMN "acceptedByName" TEXT;

CREATE INDEX "vendor_agreement_acceptances_acceptedByVendorUserId_idx" ON "vendor_agreement_acceptances"("acceptedByVendorUserId");

ALTER TABLE "vendor_agreement_acceptances"
  ADD CONSTRAINT "vendor_agreement_acceptances_acceptedByVendorUserId_fkey"
  FOREIGN KEY ("acceptedByVendorUserId") REFERENCES "vendor_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Exactly one accepter.
ALTER TABLE "vendor_agreement_acceptances"
  ADD CONSTRAINT "vendor_agreement_acceptances_one_accepter"
  CHECK (("acceptedById" IS NOT NULL) <> ("acceptedByVendorUserId" IS NOT NULL));
