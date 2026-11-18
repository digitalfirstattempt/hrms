-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'JOB_APPLICATION_RECEIVED';

-- AlterTable
ALTER TABLE "job_applications" ADD COLUMN     "candidateId" TEXT,
ADD COLUMN     "convertedAt" TIMESTAMP(3),
ADD COLUMN     "convertedById" TEXT,
ADD COLUMN     "resumeFileName" TEXT,
ADD COLUMN     "resumeKey" TEXT,
ADD COLUMN     "resumeMimeType" TEXT,
ADD COLUMN     "resumeSizeBytes" INTEGER;

-- AlterTable
ALTER TABLE "requirements" ADD COLUMN     "applyPageViews" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "job_applications_candidateId_idx" ON "job_applications"("candidateId");

-- CreateIndex
CREATE INDEX "job_applications_convertedById_idx" ON "job_applications"("convertedById");

-- AddForeignKey
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_convertedById_fkey" FOREIGN KEY ("convertedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A resume is all four columns or none (T-1712), as on candidates.
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_resume_complete" CHECK (
  ("resumeKey" IS NULL AND "resumeFileName" IS NULL AND "resumeMimeType" IS NULL AND "resumeSizeBytes" IS NULL)
  OR ("resumeKey" IS NOT NULL AND "resumeFileName" IS NOT NULL AND "resumeMimeType" IS NOT NULL AND "resumeSizeBytes" IS NOT NULL)
);
-- Converted means candidate, who and when together.
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_converted_complete" CHECK (
  ("candidateId" IS NULL AND "convertedAt" IS NULL AND "convertedById" IS NULL)
  OR ("candidateId" IS NOT NULL AND "convertedAt" IS NOT NULL AND "convertedById" IS NOT NULL)
);
