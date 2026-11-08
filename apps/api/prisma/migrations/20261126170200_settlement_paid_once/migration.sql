-- CreateIndex
CREATE UNIQUE INDEX "settlement_disbursements_one_paid" ON "settlement_disbursements"("settlementId") WHERE ("status" = 'PAID');
