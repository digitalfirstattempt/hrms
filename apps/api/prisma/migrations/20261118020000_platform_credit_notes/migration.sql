-- CreateTable
CREATE TABLE "platform_credit_note_series" (
    "financialYear" TEXT NOT NULL,
    "lastSeq" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_credit_note_series_pkey" PRIMARY KEY ("financialYear")
);

-- CreateTable
CREATE TABLE "platform_credit_notes" (
    "id" TEXT NOT NULL,
    "code" SERIAL NOT NULL,
    "financialYear" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "number" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "noteDate" DATE NOT NULL,
    "unusedDays" INTEGER NOT NULL,
    "totalDays" INTEGER NOT NULL,
    "subtotalPaise" INTEGER NOT NULL,
    "cgstPaise" INTEGER NOT NULL,
    "sgstPaise" INTEGER NOT NULL,
    "igstPaise" INTEGER NOT NULL,
    "totalPaise" INTEGER NOT NULL,
    "totalInWords" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_credit_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_credit_notes_code_key" ON "platform_credit_notes"("code");

-- CreateIndex
CREATE UNIQUE INDEX "platform_credit_notes_number_key" ON "platform_credit_notes"("number");

-- CreateIndex
CREATE UNIQUE INDEX "platform_credit_notes_invoiceId_key" ON "platform_credit_notes"("invoiceId");

-- CreateIndex
CREATE INDEX "platform_credit_notes_agencyId_createdAt_idx" ON "platform_credit_notes"("agencyId", "createdAt");

-- CreateIndex
CREATE INDEX "platform_credit_notes_subscriptionId_idx" ON "platform_credit_notes"("subscriptionId");

-- CreateIndex
CREATE INDEX "platform_credit_notes_createdById_idx" ON "platform_credit_notes"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "platform_credit_notes_financialYear_seq_key" ON "platform_credit_notes"("financialYear", "seq");

-- AddForeignKey
ALTER TABLE "platform_credit_notes" ADD CONSTRAINT "platform_credit_notes_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_credit_notes" ADD CONSTRAINT "platform_credit_notes_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "agency_subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_credit_notes" ADD CONSTRAINT "platform_credit_notes_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "platform_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_credit_notes" ADD CONSTRAINT "platform_credit_notes_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Money in whole paise, within the days of the period credited (T-1580, D-862).
ALTER TABLE "platform_credit_notes" ADD CONSTRAINT "platform_credit_notes_amounts_check" CHECK (
  "subtotalPaise" > 0 AND "cgstPaise" >= 0 AND "sgstPaise" >= 0 AND "igstPaise" >= 0
  AND "totalPaise" = "subtotalPaise" + "cgstPaise" + "sgstPaise" + "igstPaise"
  AND "totalDays" > 0 AND "unusedDays" > 0 AND "unusedDays" <= "totalDays");
