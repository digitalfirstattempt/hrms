-- T-2333 (D-22333, FLOW-046/047): a receipts-basis incentive is one row per client receipt day, released pro-rata.
ALTER TABLE "incentives" ADD COLUMN "receiptOn" DATE;

DROP INDEX "incentives_ruleId_joiningId_key";
DROP INDEX "incentives_joiningId_recipientId_key";

CREATE UNIQUE INDEX "incentives_ruleId_joiningId_key" ON "incentives"("ruleId", "joiningId") WHERE ("joiningId" IS NOT NULL AND "receiptOn" IS NULL AND "status" <> 'LAPSED');
CREATE UNIQUE INDEX "incentives_ruleId_joiningId_receiptOn_key" ON "incentives"("ruleId", "joiningId", "receiptOn") WHERE ("joiningId" IS NOT NULL AND "receiptOn" IS NOT NULL AND "status" <> 'LAPSED');
CREATE UNIQUE INDEX "incentives_joiningId_recipientId_key" ON "incentives"("joiningId", "recipientId") WHERE ("ruleId" IS NULL AND "joiningId" IS NOT NULL AND "receiptOn" IS NULL AND "status" <> 'LAPSED');
CREATE UNIQUE INDEX "incentives_joiningId_recipientId_receiptOn_key" ON "incentives"("joiningId", "recipientId", "receiptOn") WHERE ("ruleId" IS NULL AND "joiningId" IS NOT NULL AND "receiptOn" IS NOT NULL AND "status" <> 'LAPSED');
