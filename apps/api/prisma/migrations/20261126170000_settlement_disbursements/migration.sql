-- CreateTable
CREATE TABLE "settlement_disbursements" (
    "id" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "status" "DisbursementStatus" NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "reference" TEXT NOT NULL,
    "paidOn" DATE NOT NULL,
    "failureReason" TEXT,
    "reversedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "reverseReason" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "settlement_disbursements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settlement_disbursement_events" (
    "id" TEXT NOT NULL,
    "disbursementId" TEXT NOT NULL,
    "toStatus" "DisbursementStatus" NOT NULL,
    "note" TEXT,
    "byId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "settlement_disbursement_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "settlement_disbursements_settlementId_idx" ON "settlement_disbursements"("settlementId");

-- CreateIndex
CREATE INDEX "settlement_disbursements_recordedById_idx" ON "settlement_disbursements"("recordedById");

-- CreateIndex
CREATE INDEX "settlement_disbursements_reversedById_idx" ON "settlement_disbursements"("reversedById");

-- CreateIndex
CREATE INDEX "settlement_disbursements_reference_idx" ON "settlement_disbursements"("reference");

-- CreateIndex
CREATE INDEX "settlement_disbursement_events_disbursementId_idx" ON "settlement_disbursement_events"("disbursementId");

-- CreateIndex
CREATE INDEX "settlement_disbursement_events_byId_idx" ON "settlement_disbursement_events"("byId");

-- CreateIndex
CREATE INDEX "settlement_disbursement_events_createdAt_idx" ON "settlement_disbursement_events"("createdAt");

-- AddForeignKey
ALTER TABLE "settlement_disbursements" ADD CONSTRAINT "settlement_disbursements_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "deployment_settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_disbursements" ADD CONSTRAINT "settlement_disbursements_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_disbursements" ADD CONSTRAINT "settlement_disbursements_reversedById_fkey" FOREIGN KEY ("reversedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_disbursement_events" ADD CONSTRAINT "settlement_disbursement_events_disbursementId_fkey" FOREIGN KEY ("disbursementId") REFERENCES "settlement_disbursements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_disbursement_events" ADD CONSTRAINT "settlement_disbursement_events_byId_fkey" FOREIGN KEY ("byId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
