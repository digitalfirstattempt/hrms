-- One-off data fix (T-2479, D-22479): 20270116110000_t2469_post_interview_status added submissions."postInterviewStatus"
-- with no backfill, so a live submission whose round was completed before it, and that is not at Selected, Joined or
-- Dropped, showed on neither the Interviews tab (only Scheduled and No show) nor Lineups (outcome or lineup stage).
-- This sets the outcome from the latest completed interview of each such submission (highest round, then the newest
-- change), with the same mapping as the app (INTERVIEW_RESULT_POST_STATUS and completedRoundPostStatus in
-- packages/shared/src/submission-statuses.ts): a result Selected is Selected, Rejected or Not interested is Rejected,
-- Hold is Shortlisted; no result is 1st round done, 2nd round done, else Interview done.
-- No submission_post_interview_changes row is written: "changedById" is NOT NULL and no person made this change, and a
-- made-up system user would show in the audit as someone who acted. The outcome is read from the interview rows, which
-- keep their own change log. Only a submission with no outcome yet is touched, so running it again changes nothing.

WITH latest AS (
  SELECT DISTINCT ON (i."submissionId") i."submissionId", i.round, i.result
  FROM interviews i
  JOIN submissions s ON s.id = i."submissionId"
  WHERE i.status = 'COMPLETED'
    AND s."archivedAt" IS NULL
    AND s."postInterviewStatus" IS NULL
    AND s.stage NOT IN ('SELECTED', 'JOINED', 'DROPPED')
  ORDER BY i."submissionId", i.round DESC, i."updatedAt" DESC, i.id DESC
)
UPDATE submissions s
SET "postInterviewStatus" = (CASE
    WHEN latest.result = 'SELECTED' THEN 'SELECTED'
    WHEN latest.result IN ('REJECTED', 'NOT_INTERESTED') THEN 'REJECTED'
    WHEN latest.result = 'HOLD' THEN 'SHORTLISTED'
    WHEN latest.round = 1 THEN 'FIRST_ROUND_DONE'
    WHEN latest.round = 2 THEN 'SECOND_ROUND_DONE'
    ELSE 'INTERVIEW_DONE'
  END)::"PostInterviewStatus"
FROM latest
WHERE s.id = latest."submissionId"
  AND s."postInterviewStatus" IS NULL;
