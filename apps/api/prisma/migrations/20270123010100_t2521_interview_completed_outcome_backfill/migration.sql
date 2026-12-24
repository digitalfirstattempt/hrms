-- One-off data fix (T-2521, D-22521): a card moved to Interview completed by hand got no after-interview outcome, so the
-- candidate was on no list: not on Lineups, which needs one. A move does that now (`completeInterviewOnMove`); this gives
-- the rows moved before it "Interview done". A candidate whose completed round was set back (T-2509) has log rows in
-- submission_post_interview_changes and belongs on Interviews, so any row with a log is left alone. No log row is written,
-- as in 20270118210100: "changedById" is NOT NULL and no person made this change. Running it again changes nothing.

UPDATE submissions s
SET "postInterviewStatus" = 'INTERVIEW_DONE'
WHERE s.stage = 'INTERVIEW_COMPLETED'
  AND s."archivedAt" IS NULL
  AND s."postInterviewStatus" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM submission_post_interview_changes c WHERE c."submissionId" = s.id
  );
