-- AlterTable
ALTER TABLE "vendor_commercial_agreements" ADD COLUMN     "pdfFileName" TEXT,
ADD COLUMN     "pdfKey" TEXT,
ADD COLUMN     "pdfMimeType" TEXT,
ADD COLUMN     "pdfSizeBytes" INTEGER,
ADD COLUMN     "pdfUploadedAt" TIMESTAMP(3);
