-- AlterTable
ALTER TABLE "client_deposits" ADD COLUMN     "autoOffset" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "expiresOn" DATE;

-- Only an advance offsets invoices or expires (T-1154, D-1142)
ALTER TABLE "client_deposits" ADD CONSTRAINT "client_deposits_advance_offset_check"
  CHECK ("kind" = 'ADVANCE' OR ("autoOffset" = false AND "expiresOn" IS NULL));
