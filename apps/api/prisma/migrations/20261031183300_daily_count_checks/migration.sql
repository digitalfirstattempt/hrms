-- Prisma cannot express CHECK constraints, so they live in SQL only. MAX_DAILY_COUNT in @fa/shared is 1000.
ALTER TABLE "daily_counts"
  ADD CONSTRAINT "daily_counts_range_check" CHECK (
    "calls" BETWEEN 0 AND 1000
    AND "lineups" BETWEEN 0 AND 1000
    AND "interviews" BETWEEN 0 AND 1000
    AND "selections" BETWEEN 0 AND 1000
  );

ALTER TABLE "daily_count_changes"
  ADD CONSTRAINT "daily_count_changes_reason_check" CHECK ("reason" IS NULL OR length(btrim("reason")) > 0);
