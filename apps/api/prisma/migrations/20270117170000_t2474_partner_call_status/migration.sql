-- AlterTable
ALTER TABLE "submissions" ADD COLUMN     "callStatus" "ContactOutcome",
ADD COLUMN     "callStatusAt" TIMESTAMP(3),
ADD COLUMN     "callStatusById" TEXT,
ADD COLUMN     "pickedAt" TIMESTAMP(3),
ADD COLUMN     "pickedById" TEXT;

-- CreateTable
CREATE TABLE "submission_call_changes" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "fromStatus" "ContactOutcome",
    "toStatus" "ContactOutcome" NOT NULL,
    "note" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "submission_call_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "submission_call_changes_submissionId_createdAt_idx" ON "submission_call_changes"("submissionId", "createdAt");

-- CreateIndex
CREATE INDEX "submission_call_changes_changedById_idx" ON "submission_call_changes"("changedById");

-- CreateIndex
CREATE INDEX "submissions_callStatus_idx" ON "submissions"("callStatus");

-- CreateIndex
CREATE INDEX "submissions_callStatusById_idx" ON "submissions"("callStatusById");

-- CreateIndex
CREATE INDEX "submissions_pickedById_idx" ON "submissions"("pickedById");

-- AddForeignKey
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_callStatusById_fkey" FOREIGN KEY ("callStatusById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_pickedById_fkey" FOREIGN KEY ("pickedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission_call_changes" ADD CONSTRAINT "submission_call_changes_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "submissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission_call_changes" ADD CONSTRAINT "submission_call_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- T-2474 (D-22474, D-22472): a partner application's call status is one of the four Book1 statuses
-- (APPLICATION_CALL_STATUSES in @fa/shared), and its value, time and author are set together.
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_call_status_allowed" CHECK ("callStatus" IS NULL OR "callStatus" IN ('NOT_CONNECTED', 'CONTACTED', 'INTERESTED', 'NOT_INTERESTED'));
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_call_status_complete" CHECK (("callStatus" IS NULL) = ("callStatusAt" IS NULL) AND ("callStatus" IS NULL) = ("callStatusById" IS NULL));
-- Who picked the partner application and when are set together.
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_picked_complete" CHECK (("pickedById" IS NULL) = ("pickedAt" IS NULL));
ALTER TABLE "submission_call_changes" ADD CONSTRAINT "submission_call_changes_status_allowed" CHECK ("toStatus" IN ('NOT_CONNECTED', 'CONTACTED', 'INTERESTED', 'NOT_INTERESTED') AND ("fromStatus" IS NULL OR "fromStatus" IN ('NOT_CONNECTED', 'CONTACTED', 'INTERESTED', 'NOT_INTERESTED')));
