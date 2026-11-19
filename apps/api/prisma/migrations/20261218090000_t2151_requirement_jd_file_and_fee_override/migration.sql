-- CreateEnum
CREATE TYPE "RequirementCommercialStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "joinings" ADD COLUMN     "rateFeeSlabs" JSONB,
ADD COLUMN     "ratePaymentTermsDays" INTEGER;

-- AlterTable
ALTER TABLE "requirements" ADD COLUMN     "commercialNote" TEXT,
ADD COLUMN     "commercialStatus" "RequirementCommercialStatus" NOT NULL DEFAULT 'APPROVED',
ADD COLUMN     "feeCtcBasis" "RequirementSalaryBasis",
ADD COLUMN     "feeSlabs" JSONB,
ADD COLUMN     "jdFileKey" TEXT,
ADD COLUMN     "jdFileMimeType" TEXT,
ADD COLUMN     "jdFileName" TEXT,
ADD COLUMN     "jdFileSizeBytes" INTEGER,
ADD COLUMN     "jdFileUploadedAt" TIMESTAMP(3),
ADD COLUMN     "paymentTermsDays" INTEGER;

-- CreateTable
CREATE TABLE "requirement_commercial_changes" (
    "id" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "fromStatus" "RequirementCommercialStatus",
    "toStatus" "RequirementCommercialStatus" NOT NULL,
    "note" TEXT,
    "feePaise" INTEGER,
    "feePercentBp" INTEGER,
    "feeCtcBasis" "RequirementSalaryBasis",
    "feeSlabs" JSONB,
    "paymentTermsDays" INTEGER,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "requirement_commercial_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "requirement_commercial_changes_requirementId_idx" ON "requirement_commercial_changes"("requirementId");

-- CreateIndex
CREATE INDEX "requirement_commercial_changes_changedById_idx" ON "requirement_commercial_changes"("changedById");

-- CreateIndex
CREATE INDEX "requirement_commercial_changes_createdAt_idx" ON "requirement_commercial_changes"("createdAt");

-- AddForeignKey
ALTER TABLE "requirement_commercial_changes" ADD CONSTRAINT "requirement_commercial_changes_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirement_commercial_changes" ADD CONSTRAINT "requirement_commercial_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- T-2151 (D-2400): a JD's payment terms are days after the invoice date, bounded like a client's credit days.
ALTER TABLE "requirements" ADD CONSTRAINT "requirements_payment_terms_check"
  CHECK ("paymentTermsDays" IS NULL OR ("paymentTermsDays" >= 0 AND "paymentTermsDays" <= 180));
ALTER TABLE "joinings" ADD CONSTRAINT "joinings_rate_payment_terms_check"
  CHECK ("ratePaymentTermsDays" IS NULL OR ("ratePaymentTermsDays" >= 0 AND "ratePaymentTermsDays" <= 180));

-- The JD file: all five columns set, or none.
ALTER TABLE "requirements" ADD CONSTRAINT "requirements_jd_file_complete" CHECK (
  ("jdFileKey" IS NULL AND "jdFileName" IS NULL AND "jdFileMimeType" IS NULL AND "jdFileSizeBytes" IS NULL AND "jdFileUploadedAt" IS NULL)
  OR ("jdFileKey" IS NOT NULL AND "jdFileName" IS NOT NULL AND "jdFileMimeType" IS NOT NULL AND "jdFileSizeBytes" > 0 AND "jdFileUploadedAt" IS NOT NULL)
);

-- A rejection note only on a rejected override.
ALTER TABLE "requirements" ADD CONSTRAINT "requirements_commercial_note_check"
  CHECK ("commercialNote" IS NULL OR "commercialStatus" = 'REJECTED');
