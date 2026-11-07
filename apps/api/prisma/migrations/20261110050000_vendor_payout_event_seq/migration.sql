-- AlterTable
ALTER TABLE "vendor_payout_events" ADD COLUMN "seq" BIGSERIAL NOT NULL;

-- CreateIndex
CREATE INDEX "vendor_payout_events_payoutId_createdAt_seq_idx" ON "vendor_payout_events"("payoutId", "createdAt", "seq");
