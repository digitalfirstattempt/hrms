-- AlterEnum
ALTER TYPE "VendorIdentityField" ADD VALUE 'GSTIN';

-- AlterTable
ALTER TABLE "vendor_identities" ADD COLUMN     "gstinCipher" TEXT;
