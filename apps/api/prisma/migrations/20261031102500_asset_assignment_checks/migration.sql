-- Asset assignments (T-774, D-102): a return is all or nothing, and never before the assignment.
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_return_together" CHECK (
  ("returnedOn" IS NULL AND "returnedById" IS NULL AND "returnedAt" IS NULL)
  OR ("returnedOn" IS NOT NULL AND "returnedById" IS NOT NULL AND "returnedAt" IS NOT NULL)
);

ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_return_after_from" CHECK (
  "returnedOn" IS NULL OR "returnedOn" >= "fromDate"
);
