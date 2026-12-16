-- AlterTable
ALTER TABLE "job_applications" ADD COLUMN     "alignedRequirementId" TEXT,
ADD COLUMN     "callStatus" "ContactOutcome",
ADD COLUMN     "callStatusAt" TIMESTAMP(3),
ADD COLUMN     "callStatusById" TEXT,
ADD COLUMN     "pickedAt" TIMESTAMP(3),
ADD COLUMN     "pickedById" TEXT;

-- CreateTable
CREATE TABLE "job_application_call_changes" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "fromStatus" "ContactOutcome",
    "toStatus" "ContactOutcome" NOT NULL,
    "note" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_application_call_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "job_application_call_changes_applicationId_createdAt_idx" ON "job_application_call_changes"("applicationId", "createdAt");

-- CreateIndex
CREATE INDEX "job_application_call_changes_changedById_idx" ON "job_application_call_changes"("changedById");

-- CreateIndex
CREATE INDEX "job_applications_requirementId_callStatus_idx" ON "job_applications"("requirementId", "callStatus");

-- CreateIndex
CREATE INDEX "job_applications_callStatusById_idx" ON "job_applications"("callStatusById");

-- CreateIndex
CREATE INDEX "job_applications_pickedById_idx" ON "job_applications"("pickedById");

-- CreateIndex
CREATE INDEX "job_applications_alignedRequirementId_idx" ON "job_applications"("alignedRequirementId");

-- AddForeignKey
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_alignedRequirementId_fkey" FOREIGN KEY ("alignedRequirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_callStatusById_fkey" FOREIGN KEY ("callStatusById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_pickedById_fkey" FOREIGN KEY ("pickedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_application_call_changes" ADD CONSTRAINT "job_application_call_changes_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "job_applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_application_call_changes" ADD CONSTRAINT "job_application_call_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- T-2472 (D-22472): an application's call status is one of the four Book1 statuses (APPLICATION_CALL_STATUSES in
-- @fa/shared), and its value, time and author are set together.
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_call_status_allowed" CHECK ("callStatus" IS NULL OR "callStatus" IN ('NOT_CONNECTED', 'CONTACTED', 'INTERESTED', 'NOT_INTERESTED'));
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_call_status_complete" CHECK (("callStatus" IS NULL) = ("callStatusAt" IS NULL) AND ("callStatus" IS NULL) = ("callStatusById" IS NULL));
-- T-2473: who picked the application and when are set together.
ALTER TABLE "job_applications" ADD CONSTRAINT "job_applications_picked_complete" CHECK (("pickedById" IS NULL) = ("pickedAt" IS NULL));
ALTER TABLE "job_application_call_changes" ADD CONSTRAINT "job_application_call_changes_status_allowed" CHECK ("toStatus" IN ('NOT_CONNECTED', 'CONTACTED', 'INTERESTED', 'NOT_INTERESTED') AND ("fromStatus" IS NULL OR "fromStatus" IN ('NOT_CONNECTED', 'CONTACTED', 'INTERESTED', 'NOT_INTERESTED')));
