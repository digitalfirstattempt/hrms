-- CreateTable
CREATE TABLE "client_fee_edits" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "fromSourcingFeePaise" INTEGER,
    "toSourcingFeePaise" INTEGER,
    "fromFeeCtcBasis" "ClientFeeCtcBasis",
    "toFeeCtcBasis" "ClientFeeCtcBasis",
    "reason" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_fee_edits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_fee_edits_clientId_idx" ON "client_fee_edits"("clientId");

-- CreateIndex
CREATE INDEX "client_fee_edits_changedById_idx" ON "client_fee_edits"("changedById");

-- CreateIndex
CREATE INDEX "client_fee_edits_createdAt_idx" ON "client_fee_edits"("createdAt");

-- AddForeignKey
ALTER TABLE "client_fee_edits" ADD CONSTRAINT "client_fee_edits_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_fee_edits" ADD CONSTRAINT "client_fee_edits_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
