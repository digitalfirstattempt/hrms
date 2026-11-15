-- AlterTable
ALTER TABLE "interviews" ADD COLUMN     "originalScheduledAt" TIMESTAMP(3);

-- Backfill: the first time each interview was scheduled is the first row of its change log (T-1723).
UPDATE "interviews" i SET "originalScheduledAt" = COALESCE(
  (SELECT c."toScheduledAt" FROM "interview_changes" c WHERE c."interviewId" = i."id" ORDER BY c."createdAt" ASC, c."id" ASC LIMIT 1),
  i."scheduledAt");
