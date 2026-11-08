-- CreateTable
CREATE TABLE "client_funding_promises" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "expectedOn" DATE NOT NULL,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "archivedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_funding_promises_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_funding_promises_clientId_month_idx" ON "client_funding_promises"("clientId", "month");

-- CreateIndex
CREATE INDEX "client_funding_promises_month_expectedOn_idx" ON "client_funding_promises"("month", "expectedOn");

-- CreateIndex
CREATE INDEX "client_funding_promises_createdById_idx" ON "client_funding_promises"("createdById");

-- CreateIndex
CREATE INDEX "client_funding_promises_archivedById_idx" ON "client_funding_promises"("archivedById");

-- AddForeignKey
ALTER TABLE "client_funding_promises" ADD CONSTRAINT "client_funding_promises_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_funding_promises" ADD CONSTRAINT "client_funding_promises_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_funding_promises" ADD CONSTRAINT "client_funding_promises_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A promise is for a positive amount.
ALTER TABLE "client_funding_promises" ADD CONSTRAINT "client_funding_promises_amount_positive" CHECK ("amountPaise" > 0);
