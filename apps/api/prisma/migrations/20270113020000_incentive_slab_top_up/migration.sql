-- D-22464 (payout audit): a slab month (a slab rule's person and month, or a closure-slab job term's joining) is recounted and
-- topped up. Each top-up is its own row keyed one past the last (`topUpSeq`), so the slab and term unique keys add it.

-- DropIndex
DROP INDEX "incentives_joiningId_recipientId_key";

-- DropIndex
DROP INDEX "incentives_ruleId_recipientId_month_key";

-- AlterTable
ALTER TABLE "incentives" ADD COLUMN     "topUpSeq" INTEGER NOT NULL DEFAULT 0;

-- A top-up key is never negative.
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_top_up_seq_check" CHECK ("topUpSeq" >= 0);

-- CreateIndex
CREATE UNIQUE INDEX "incentives_ruleId_recipientId_month_topUpSeq_key" ON "incentives"("ruleId", "recipientId", "month", "topUpSeq") WHERE ("joiningId" IS NULL AND "status" <> 'LAPSED');

-- CreateIndex
CREATE UNIQUE INDEX "incentives_joiningId_recipientId_topUpSeq_key" ON "incentives"("joiningId", "recipientId", "topUpSeq") WHERE ("ruleId" IS NULL AND "joiningId" IS NOT NULL AND "receiptOn" IS NULL AND "status" <> 'LAPSED');
