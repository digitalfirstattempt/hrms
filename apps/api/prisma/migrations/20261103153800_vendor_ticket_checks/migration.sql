-- A ticket is about exactly one thing, matching its kind.
ALTER TABLE "vendor_tickets" ADD CONSTRAINT "vendor_tickets_reference" CHECK (
  ("kind" = 'SUBMISSION' AND "candidateId" IS NOT NULL AND "payoutId" IS NULL)
  OR ("kind" = 'PAYOUT' AND "payoutId" IS NOT NULL AND "candidateId" IS NULL)
);

-- The decision is recorded together, exactly when the status is final.
ALTER TABLE "vendor_tickets" ADD CONSTRAINT "vendor_tickets_decision" CHECK (
  ("status" IN ('RESOLVED', 'REJECTED')
    AND "resolutionNote" IS NOT NULL AND "resolvedById" IS NOT NULL AND "resolvedAt" IS NOT NULL)
  OR ("status" IN ('OPEN', 'IN_REVIEW')
    AND "resolutionNote" IS NULL AND "resolvedById" IS NULL AND "resolvedAt" IS NULL)
);

ALTER TABLE "vendor_ticket_evidence" ADD CONSTRAINT "vendor_ticket_evidence_size" CHECK ("sizeBytes" > 0);

CREATE INDEX "vendor_ticket_evidence_createdAt_idx" ON "vendor_ticket_evidence"("createdAt");
