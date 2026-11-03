-- CreateTable
CREATE TABLE "invoice_eligibility_overrides" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "failures" JSONB NOT NULL,
    "overriddenById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_eligibility_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoice_eligibility_overrides_invoiceId_key" ON "invoice_eligibility_overrides"("invoiceId");

-- CreateIndex
CREATE INDEX "invoice_eligibility_overrides_overriddenById_idx" ON "invoice_eligibility_overrides"("overriddenById");

-- CreateIndex
CREATE INDEX "invoice_eligibility_overrides_createdAt_idx" ON "invoice_eligibility_overrides"("createdAt");

-- AddForeignKey
ALTER TABLE "invoice_eligibility_overrides" ADD CONSTRAINT "invoice_eligibility_overrides_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_eligibility_overrides" ADD CONSTRAINT "invoice_eligibility_overrides_overriddenById_fkey" FOREIGN KEY ("overriddenById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A reason is always given.
ALTER TABLE "invoice_eligibility_overrides" ADD CONSTRAINT "invoice_eligibility_overrides_reason_check" CHECK (length(btrim("reason")) > 0);
