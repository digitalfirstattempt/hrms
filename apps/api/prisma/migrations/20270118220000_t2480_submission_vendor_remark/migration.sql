-- AlterTable
ALTER TABLE "submissions" ADD COLUMN     "vendorRemark" TEXT;

-- The vendor's own Lineups remark (T-2480, D-22480): at most 500 characters; existing rows hold null.
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_vendor_remark_len" CHECK ("vendorRemark" IS NULL OR char_length("vendorRemark") <= 500);
