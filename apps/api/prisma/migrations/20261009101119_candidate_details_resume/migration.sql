-- AlterTable
ALTER TABLE "candidates" ADD COLUMN     "currentCompany" TEXT,
ADD COLUMN     "currentCtcPaise" INTEGER,
ADD COLUMN     "currentLocation" TEXT,
ADD COLUMN     "education" TEXT,
ADD COLUMN     "expectedCtcPaise" INTEGER,
ADD COLUMN     "experienceMonths" INTEGER,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "noticePeriodDays" INTEGER,
ADD COLUMN     "ownsTwoWheeler" BOOLEAN,
ADD COLUMN     "resumeFileName" TEXT,
ADD COLUMN     "resumeKey" TEXT,
ADD COLUMN     "resumeMimeType" TEXT,
ADD COLUMN     "resumeSizeBytes" INTEGER,
ADD COLUMN     "resumeUploadedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "candidates_currentLocation_idx" ON "candidates"("currentLocation");

-- CreateIndex
CREATE INDEX "candidates_noticePeriodDays_idx" ON "candidates"("noticePeriodDays");

-- T-301 (D-023): money, months and days are never negative. NULL passes a CHECK, so
-- existing candidates without these details are fine.
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_experience_months_nonnegative" CHECK ("experienceMonths" >= 0);
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_current_ctc_paise_nonnegative" CHECK ("currentCtcPaise" >= 0);
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_expected_ctc_paise_nonnegative" CHECK ("expectedCtcPaise" >= 0);
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_notice_period_days_nonnegative" CHECK ("noticePeriodDays" >= 0);

-- The resume columns describe one file: all set together, or all empty.
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_resume_complete" CHECK (
  ("resumeKey" IS NULL AND "resumeFileName" IS NULL AND "resumeMimeType" IS NULL AND "resumeSizeBytes" IS NULL AND "resumeUploadedAt" IS NULL)
  OR ("resumeKey" IS NOT NULL AND "resumeFileName" IS NOT NULL AND "resumeMimeType" IS NOT NULL AND "resumeSizeBytes" > 0 AND "resumeUploadedAt" IS NOT NULL)
);
