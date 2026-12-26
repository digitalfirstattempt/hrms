-- T-2544 (D-22544): an incentive paid at the amount a drop cut it to gets its rest as a second row once the cut no longer
-- applies (a replacement joined). Like the slab and term keys (D-22464), the per-joining and per-receipt keys add "topUpSeq".
-- Existing rows all hold 0 there, so no duplicate can appear.

-- DropIndex
DROP INDEX "incentives_joiningId_recipientId_receiptOn_key";

-- DropIndex
DROP INDEX "incentives_ruleId_joiningId_key";

-- DropIndex
DROP INDEX "incentives_ruleId_joiningId_receiptOn_key";

-- CreateIndex
CREATE UNIQUE INDEX "incentives_ruleId_joiningId_topUpSeq_key" ON "incentives"("ruleId", "joiningId", "topUpSeq") WHERE ("joiningId" IS NOT NULL AND "receiptOn" IS NULL AND "status" <> 'LAPSED');

-- CreateIndex
CREATE UNIQUE INDEX "incentives_ruleId_joiningId_receiptOn_topUpSeq_key" ON "incentives"("ruleId", "joiningId", "receiptOn", "topUpSeq") WHERE ("joiningId" IS NOT NULL AND "receiptOn" IS NOT NULL AND "status" <> 'LAPSED');

-- CreateIndex
CREATE UNIQUE INDEX "incentives_joiningId_recipientId_receiptOn_topUpSeq_key" ON "incentives"("joiningId", "recipientId", "receiptOn", "topUpSeq") WHERE ("ruleId" IS NULL AND "joiningId" IS NOT NULL AND "receiptOn" IS NOT NULL AND "status" <> 'LAPSED');

