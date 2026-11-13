-- AlterTable
ALTER TABLE "interviews" ADD COLUMN     "rescheduleCount" INTEGER NOT NULL DEFAULT 0;

-- Backfill: every logged move to another time counts as one reschedule.
UPDATE "interviews" i SET "rescheduleCount" = c.n
FROM (
  SELECT "interviewId", COUNT(*)::int AS n FROM "interview_changes"
  WHERE "fromScheduledAt" IS NOT NULL AND "fromScheduledAt" <> "toScheduledAt"
  GROUP BY "interviewId"
) c WHERE c."interviewId" = i."id";
