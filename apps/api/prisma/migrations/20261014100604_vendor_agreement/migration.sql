-- AlterTable
ALTER TABLE "vendors" ADD COLUMN     "agreementFileName" TEXT,
ADD COLUMN     "agreementKey" TEXT,
ADD COLUMN     "agreementMimeType" TEXT,
ADD COLUMN     "agreementSizeBytes" INTEGER,
ADD COLUMN     "agreementUploadedAt" TIMESTAMP(3),
ADD COLUMN     "replacementDays" INTEGER;

-- The replacement period is a whole number of days, at most ten years.
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_replacement_days_range" CHECK ("replacementDays" >= 0 AND "replacementDays" <= 3650);

-- The agreement columns describe one file: all set together, or all empty.
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_agreement_complete" CHECK (
  ("agreementKey" IS NULL AND "agreementFileName" IS NULL AND "agreementMimeType" IS NULL AND "agreementSizeBytes" IS NULL AND "agreementUploadedAt" IS NULL)
  OR ("agreementKey" IS NOT NULL AND "agreementFileName" IS NOT NULL AND "agreementMimeType" IS NOT NULL AND "agreementSizeBytes" > 0 AND "agreementUploadedAt" IS NOT NULL)
);
