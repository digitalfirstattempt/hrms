-- When the client form answers were first filled or last changed (T-2503, D-22503).
-- No backfill: rows filled before this column existed keep null, because the time was never stored. The put-forward
-- time ("createdAt") would be wrong for any form filled or corrected later, so those rows read "Time not recorded".
-- AlterTable
ALTER TABLE "submissions" ADD COLUMN     "clientFormFilledAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "submissions_clientFormFilledAt_idx" ON "submissions"("clientFormFilledAt");
