-- A resolved escalation carries who, when and how; an open one carries none of them (T-784, D-115).
-- Prisma cannot express CHECK constraints, so they live in SQL only.
ALTER TABLE "client_escalations"
  ADD CONSTRAINT "client_escalations_resolution_check" CHECK (
    ("status" = 'OPEN'
      AND "resolutionNote" IS NULL AND "resolvedById" IS NULL AND "resolvedAt" IS NULL)
    OR ("status" = 'RESOLVED'
      AND "resolutionNote" IS NOT NULL AND "resolvedById" IS NOT NULL AND "resolvedAt" IS NOT NULL)
  ),
  ADD CONSTRAINT "client_escalations_note_check" CHECK (length(btrim("note")) > 0);
ALTER TABLE "client_escalation_changes"
  ADD CONSTRAINT "client_escalation_changes_step_check" CHECK (
    ("fromStatus" IS NULL AND "toStatus" = 'OPEN')
    OR ("fromStatus" = 'OPEN' AND "toStatus" = 'RESOLVED')
  );
