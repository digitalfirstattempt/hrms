-- Day-only interviews in the change log (T-2241, D-22241): each row keeps whether the time was set before and after.
-- Adding a column with a default rewrites no row, so the append-only trigger does not fire.
ALTER TABLE "interview_changes" ADD COLUMN     "fromTimeSet" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "toTimeSet" BOOLEAN NOT NULL DEFAULT true;

-- Rows written since T-2157 for an interview that is day-only now: a side that equals the interview's current day start
-- was that day with no time. Older rows predate day-only interviews and stay true. One statement, so the bypass is
-- local to it and cleared before it ends.
DO $$
BEGIN
  PERFORM set_config('fa.audit_log_bypass', 'all', true);
  UPDATE "interview_changes" AS c
  SET "toTimeSet" = c."toScheduledAt" <> i."scheduledAt",
      "fromTimeSet" = c."fromScheduledAt" IS NULL OR c."fromScheduledAt" <> i."scheduledAt"
  FROM "interviews" AS i
  WHERE i."id" = c."interviewId"
    AND i."timeSet" = false
    AND (c."toScheduledAt" = i."scheduledAt" OR c."fromScheduledAt" = i."scheduledAt");
  PERFORM set_config('fa.audit_log_bypass', '', true);
END $$;
