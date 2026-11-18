-- CreateEnum
CREATE TYPE "SubmissionStatus" AS ENUM ('TELEPHONIC_DONE', 'PROCEED_FOR_INTERVIEW', 'FIRST_ROUND', 'SECOND_ROUND', 'SELECTED_HOLD', 'REJECTED', 'NOT_INTERESTED');

-- AlterTable
ALTER TABLE "submission_stage_changes" ADD COLUMN     "fromStatus" "SubmissionStatus",
ADD COLUMN     "toStatus" "SubmissionStatus";

-- AlterTable
ALTER TABLE "submissions" ADD COLUMN     "status" "SubmissionStatus";

-- CreateIndex
CREATE INDEX "submissions_status_idx" ON "submissions"("status");

-- A status belongs to one stage (SUBMISSION_STATUS_STAGE in @fa/shared, D-2280); keep the pair consistent.
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_status_stage_check" CHECK (
  "status" IS NULL
  OR ("status" = 'TELEPHONIC_DONE' AND "stage" = 'SCREENING')
  OR ("status" IN ('PROCEED_FOR_INTERVIEW', 'FIRST_ROUND', 'SECOND_ROUND') AND "stage" = 'INTERVIEW_SCHEDULED')
  OR ("status" = 'SELECTED_HOLD' AND "stage" = 'INTERVIEW_COMPLETED')
  OR ("status" IN ('REJECTED', 'NOT_INTERESTED') AND "stage" = 'DROPPED')
);
