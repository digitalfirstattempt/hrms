-- No show belongs to the Dropped stage (SUBMISSION_STATUS_STAGE in @fa/shared, T-2357, D-22357). A separate migration
-- from the ADD VALUE, so the new enum value is committed before these checks name it. Existing rows already pass.
ALTER TABLE "submissions" DROP CONSTRAINT "submissions_status_stage_check";
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_status_stage_check" CHECK (
  "status" IS NULL
  OR ("status" = 'TELEPHONIC_DONE' AND "stage" = 'SCREENING')
  OR ("status" IN ('PROCEED_FOR_INTERVIEW', 'FIRST_ROUND', 'SECOND_ROUND') AND "stage" = 'INTERVIEW_SCHEDULED')
  OR ("status" = 'SELECTED_HOLD' AND "stage" = 'INTERVIEW_COMPLETED')
  OR ("status" IN ('REJECTED', 'NOT_INTERESTED', 'NO_SHOW') AND "stage" = 'DROPPED')
);

ALTER TABLE "stage_change_requests" DROP CONSTRAINT "stage_change_requests_status_stage_check";
ALTER TABLE "stage_change_requests" ADD CONSTRAINT "stage_change_requests_status_stage_check" CHECK (
  "toStatus" IS NULL
  OR ("toStatus" = 'TELEPHONIC_DONE' AND "toStage" = 'SCREENING')
  OR ("toStatus" IN ('PROCEED_FOR_INTERVIEW', 'FIRST_ROUND', 'SECOND_ROUND') AND "toStage" = 'INTERVIEW_SCHEDULED')
  OR ("toStatus" = 'SELECTED_HOLD' AND "toStage" = 'INTERVIEW_COMPLETED')
  OR ("toStatus" IN ('REJECTED', 'NOT_INTERESTED', 'NO_SHOW') AND "toStage" = 'DROPPED')
);
