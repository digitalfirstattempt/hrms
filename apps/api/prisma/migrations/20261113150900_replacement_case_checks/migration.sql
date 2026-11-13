-- A client's replacement deadline is 1 to 365 days.
ALTER TABLE "clients" ADD CONSTRAINT "clients_replacementDeadlineDays_check" CHECK ("replacementDeadlineDays" IS NULL OR ("replacementDeadlineDays" BETWEEN 1 AND 365));

-- A replacement case: FULFILLED has its replacement joining, a closed one has who and when, CANCELLED has a reason.
ALTER TABLE "replacement_cases" ADD CONSTRAINT "replacement_cases_state_check" CHECK (
  ("status" = 'OPEN' AND "replacementJoiningId" IS NULL AND "closedById" IS NULL AND "closedAt" IS NULL AND "note" IS NULL)
  OR ("status" = 'FULFILLED' AND "replacementJoiningId" IS NOT NULL AND "closedById" IS NOT NULL AND "closedAt" IS NOT NULL)
  OR ("status" = 'CANCELLED' AND "replacementJoiningId" IS NULL AND "closedById" IS NOT NULL AND "closedAt" IS NOT NULL AND "note" IS NOT NULL)
);
ALTER TABLE "replacement_cases" ADD CONSTRAINT "replacement_cases_distinct_check" CHECK ("replacementJoiningId" IS NULL OR "replacementJoiningId" <> "originalJoiningId");
