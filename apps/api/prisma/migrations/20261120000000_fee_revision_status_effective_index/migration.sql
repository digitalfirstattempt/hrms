-- T-1041: the daily sync reads approved revisions by status and effective day. Additive index.
-- CreateIndex
CREATE INDEX "client_fee_revisions_status_effectiveFrom_idx" ON "client_fee_revisions"("status", "effectiveFrom");
