-- A Not Connected contact must say why (T-1647, FLOW-028). Separate from the enum change: a new enum value
-- cannot be used in the transaction that adds it.
ALTER TABLE "candidate_contacts"
  ADD CONSTRAINT "candidate_contacts_not_connected_reason"
  CHECK ("outcome" <> 'NOT_CONNECTED' OR ("note" IS NOT NULL AND btrim("note") <> ''));
