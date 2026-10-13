-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('ISSUED', 'VOID');

-- CreateTable
CREATE TABLE "company_settings" (
    "id" TEXT NOT NULL,
    "singleton" BOOLEAN NOT NULL DEFAULT true,
    "gstin" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "company_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" TEXT NOT NULL,
    "code" SERIAL NOT NULL,
    "clientId" TEXT NOT NULL,
    "clientName" TEXT NOT NULL,
    "clientGstin" TEXT NOT NULL,
    "companyGstin" TEXT NOT NULL,
    "interState" BOOLEAN NOT NULL,
    "invoiceDate" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "subtotalPaise" INTEGER NOT NULL,
    "gstRatePercent" INTEGER NOT NULL,
    "cgstPaise" INTEGER NOT NULL,
    "sgstPaise" INTEGER NOT NULL,
    "igstPaise" INTEGER NOT NULL,
    "totalPaise" INTEGER NOT NULL,
    "notes" TEXT,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'ISSUED',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_lines" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "joiningId" TEXT NOT NULL,
    "candidateName" TEXT NOT NULL,
    "requirementTitle" TEXT NOT NULL,
    "joiningDate" DATE NOT NULL,
    "feePaise" INTEGER NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_voids" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "voidedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_voids_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "company_settings_singleton_key" ON "company_settings"("singleton");

-- CreateIndex
CREATE INDEX "company_settings_updatedById_idx" ON "company_settings"("updatedById");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_code_key" ON "invoices"("code");

-- CreateIndex
CREATE INDEX "invoices_clientId_idx" ON "invoices"("clientId");

-- CreateIndex
CREATE INDEX "invoices_createdById_idx" ON "invoices"("createdById");

-- CreateIndex
CREATE INDEX "invoices_invoiceDate_idx" ON "invoices"("invoiceDate");

-- CreateIndex
CREATE INDEX "invoices_dueDate_idx" ON "invoices"("dueDate");

-- CreateIndex
CREATE INDEX "invoices_status_idx" ON "invoices"("status");

-- CreateIndex
CREATE INDEX "invoice_lines_invoiceId_idx" ON "invoice_lines"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_lines_joiningId_key" ON "invoice_lines"("joiningId") WHERE ("archivedAt" IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "invoice_voids_invoiceId_key" ON "invoice_voids"("invoiceId");

-- CreateIndex
CREATE INDEX "invoice_voids_voidedById_idx" ON "invoice_voids"("voidedById");

-- AddForeignKey
ALTER TABLE "company_settings" ADD CONSTRAINT "company_settings_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_joiningId_fkey" FOREIGN KEY ("joiningId") REFERENCES "joinings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_voids" ADD CONSTRAINT "invoice_voids_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_voids" ADD CONSTRAINT "invoice_voids_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Invoice rules the database keeps even if a write skips the API (T-501, D-038).
-- One company_settings row, ever.
ALTER TABLE "company_settings" ADD CONSTRAINT "company_settings_singleton" CHECK ("singleton" = true);
ALTER TABLE "company_settings" ADD CONSTRAINT "company_settings_gstin_format" CHECK ("gstin" ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$');
-- Amounts are positive paise, the tax is CGST + SGST (equal halves) within a state or IGST between states, and the total adds up.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_subtotal_positive" CHECK ("subtotalPaise" > 0);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_gst_rate_range" CHECK ("gstRatePercent" BETWEEN 0 AND 100);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tax_split" CHECK (
  "cgstPaise" = "sgstPaise" AND "cgstPaise" >= 0 AND "igstPaise" >= 0
  AND (CASE WHEN "interState" THEN "cgstPaise" = 0 ELSE "igstPaise" = 0 END)
);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_total_adds_up" CHECK ("totalPaise" = "subtotalPaise" + "cgstPaise" + "sgstPaise" + "igstPaise");
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_due_not_before_invoice" CHECK ("dueDate" >= "invoiceDate");
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_fee_positive" CHECK ("feePaise" > 0);
-- A void always says why.
ALTER TABLE "invoice_voids" ADD CONSTRAINT "invoice_voids_reason_not_blank" CHECK (btrim("reason") <> '');
