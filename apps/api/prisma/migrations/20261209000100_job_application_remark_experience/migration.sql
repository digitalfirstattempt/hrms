-- AlterTable
ALTER TABLE "job_applications" ADD COLUMN     "experienceYears" INTEGER,
ADD COLUMN     "remark" TEXT,
ADD COLUMN     "remarkedAt" TIMESTAMP(3),
ADD COLUMN     "remarkedById" TEXT;

-- CreateTable
CREATE TABLE "job_application_remark_changes" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "fromRemark" TEXT,
    "toRemark" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_application_remark_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "job_application_remark_changes_applicationId_createdAt_idx" ON "job_application_remark_changes"("applicationId", "createdAt");

-- CreateIndex
CREATE INDEX "job_application_remark_changes_changedById_idx" ON "job_application_remark_changes"("changedById");

-- CreateIndex
CREATE INDEX "job_applications_remarkedById_idx" ON "job_applications"("remarkedById");

-- CreateIndex
CREATE INDEX "job_applications_requirementId_experienceYears_idx" ON "job_applications"("requirementId", "experienceYears");

-- AddForeignKey
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_remarkedById_fkey" FOREIGN KEY ("remarkedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_application_remark_changes" ADD CONSTRAINT "job_application_remark_changes_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "job_applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_application_remark_changes" ADD CONSTRAINT "job_application_remark_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
