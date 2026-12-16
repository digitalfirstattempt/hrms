-- AlterTable
ALTER TABLE "job_applications" ADD COLUMN     "currentCompany" TEXT,
ADD COLUMN     "currentCtcPaise" INTEGER,
ADD COLUMN     "industry" TEXT,
ADD COLUMN     "location" TEXT,
ADD COLUMN     "qualification" TEXT;

-- CreateTable
CREATE TABLE "job_application_picks" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "pickedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_application_picks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "job_application_picks_applicationId_createdAt_idx" ON "job_application_picks"("applicationId", "createdAt");

-- CreateIndex
CREATE INDEX "job_application_picks_pickedById_idx" ON "job_application_picks"("pickedById");

-- AddForeignKey
ALTER TABLE "job_application_picks" ADD CONSTRAINT "job_application_picks_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "job_applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_application_picks" ADD CONSTRAINT "job_application_picks_pickedById_fkey" FOREIGN KEY ("pickedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- T-2481: the optional profile on the public form. New columns are null on every existing row, so these pass for them.
-- Caps match the DTO (JOB_APPLICATION_*_MAX in @fa/shared) and the candidate fields they are copied to.
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_current_ctc_non_negative" CHECK ("currentCtcPaise" IS NULL OR "currentCtcPaise" >= 0);
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_profile_length" CHECK (
  ("location" IS NULL OR char_length("location") <= 80)
  AND ("qualification" IS NULL OR char_length("qualification") <= 120)
  AND ("industry" IS NULL OR char_length("industry") <= 80)
  AND ("currentCompany" IS NULL OR char_length("currentCompany") <= 120)
);

-- T-2481 (T-2154, D-22154): the pick log is append-only like every Audit Center log.
CREATE TRIGGER "job_application_picks_append_only"
  BEFORE UPDATE OR DELETE ON "job_application_picks"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();
