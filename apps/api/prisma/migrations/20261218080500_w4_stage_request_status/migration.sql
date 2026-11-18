-- AlterTable
ALTER TABLE "stage_change_requests" ADD COLUMN     "toStatus" "SubmissionStatus";

-- A requested status belongs to the requested stage (SUBMISSION_STATUS_STAGE in @fa/shared, D-2280, D-2370).
ALTER TABLE "stage_change_requests" ADD CONSTRAINT "stage_change_requests_status_stage_check" CHECK (
  "toStatus" IS NULL
  OR ("toStatus" = 'TELEPHONIC_DONE' AND "toStage" = 'SCREENING')
  OR ("toStatus" IN ('PROCEED_FOR_INTERVIEW', 'FIRST_ROUND', 'SECOND_ROUND') AND "toStage" = 'INTERVIEW_SCHEDULED')
  OR ("toStatus" = 'SELECTED_HOLD' AND "toStage" = 'INTERVIEW_COMPLETED')
  OR ("toStatus" IN ('REJECTED', 'NOT_INTERESTED') AND "toStage" = 'DROPPED')
);
