-- Collections follow-up rules the database keeps (T-861, D-177, D-178). Prisma cannot express CHECK constraints, so they live in SQL only.
-- A closed commitment carries who, when and how; an open one carries none of them.
ALTER TABLE "payment_commitments"
  ADD CONSTRAINT "payment_commitments_amount_check" CHECK ("amountPaise" > 0),
  ADD CONSTRAINT "payment_commitments_close_check" CHECK (
    ("status" = 'OPEN' AND "closeNote" IS NULL AND "closedById" IS NULL AND "closedAt" IS NULL)
    OR ("status" <> 'OPEN' AND "closedById" IS NOT NULL AND "closedAt" IS NOT NULL)
  );
ALTER TABLE "payment_commitment_changes"
  ADD CONSTRAINT "payment_commitment_changes_step_check" CHECK (
    ("fromStatus" IS NULL AND "toStatus" = 'OPEN')
    OR ("fromStatus" = 'OPEN' AND "toStatus" <> 'OPEN')
  );
-- A resolved escalation carries who, when and how; an open one carries none of them.
ALTER TABLE "collection_escalations"
  ADD CONSTRAINT "collection_escalations_resolution_check" CHECK (
    ("status" = 'OPEN'
      AND "resolutionNote" IS NULL AND "resolvedById" IS NULL AND "resolvedAt" IS NULL)
    OR ("status" = 'RESOLVED'
      AND "resolutionNote" IS NOT NULL AND "resolvedById" IS NOT NULL AND "resolvedAt" IS NOT NULL)
  ),
  ADD CONSTRAINT "collection_escalations_note_check" CHECK (length(btrim("note")) > 0);
ALTER TABLE "collection_escalation_changes"
  ADD CONSTRAINT "collection_escalation_changes_step_check" CHECK (
    ("fromStatus" IS NULL AND "toStatus" = 'OPEN')
    OR ("fromStatus" = 'OPEN' AND "toStatus" = 'RESOLVED')
  );
