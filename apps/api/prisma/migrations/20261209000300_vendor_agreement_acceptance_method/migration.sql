-- CreateEnum
CREATE TYPE "VendorAgreementAcceptanceMethod" AS ENUM ('VENDOR_PORTAL', 'STAFF_RECORDED');

-- AlterTable: rows written before T-1718 were recorded by staff; everything since is the vendor's own portal acceptance.
ALTER TABLE "vendor_agreement_acceptances" ADD COLUMN "acceptanceMethod" "VendorAgreementAcceptanceMethod" NOT NULL DEFAULT 'VENDOR_PORTAL';
UPDATE "vendor_agreement_acceptances" SET "acceptanceMethod" = 'STAFF_RECORDED' WHERE "acceptedById" IS NOT NULL;
ALTER TABLE "vendor_agreement_acceptances" ALTER COLUMN "acceptanceMethod" DROP DEFAULT;
