-- CreateEnum
CREATE TYPE "InvoiceNoteKind" AS ENUM ('CREDIT', 'DEBIT');

-- CreateEnum
CREATE TYPE "InvoiceNoteReason" AS ENUM ('CORRECTION', 'REPLACEMENT', 'CANCELLATION');

-- CreateTable
CREATE TABLE "invoice_notes" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "kind" "InvoiceNoteKind" NOT NULL,
    "reason" "InvoiceNoteReason" NOT NULL,
    "financialYear" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "number" TEXT NOT NULL,
    "noteDate" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "subtotalPaise" INTEGER NOT NULL,
    "gstRatePercent" INTEGER NOT NULL,
    "cgstPaise" INTEGER NOT NULL,
    "sgstPaise" INTEGER NOT NULL,
    "igstPaise" INTEGER NOT NULL,
    "totalPaise" INTEGER NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_note_series" (
    "financialYear" TEXT NOT NULL,
    "kind" "InvoiceNoteKind" NOT NULL,
    "lastSeq" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_note_series_pkey" PRIMARY KEY ("financialYear","kind")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoice_notes_number_key" ON "invoice_notes"("number");

-- CreateIndex
CREATE INDEX "invoice_notes_invoiceId_createdAt_idx" ON "invoice_notes"("invoiceId", "createdAt");

-- CreateIndex
CREATE INDEX "invoice_notes_kind_createdAt_idx" ON "invoice_notes"("kind", "createdAt");

-- CreateIndex
CREATE INDEX "invoice_notes_createdById_idx" ON "invoice_notes"("createdById");

-- CreateIndex
CREATE INDEX "invoice_notes_createdAt_idx" ON "invoice_notes"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_notes_financialYear_kind_seq_key" ON "invoice_notes"("financialYear", "kind", "seq");

-- AddForeignKey
ALTER TABLE "invoice_notes" ADD CONSTRAINT "invoice_notes_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_notes" ADD CONSTRAINT "invoice_notes_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Note rules the database keeps (T-858, D-285, D-286). Prisma cannot express CHECK constraints, so they live in SQL only.
-- The totals add up, a debit note is only a correction, and the number fits GST Rule 46 (16 characters).
ALTER TABLE "invoice_notes"
  ADD CONSTRAINT "invoice_notes_subtotal_check" CHECK ("subtotalPaise" > 0),
  ADD CONSTRAINT "invoice_notes_tax_check" CHECK ("cgstPaise" >= 0 AND "sgstPaise" >= 0 AND "igstPaise" >= 0 AND "gstRatePercent" >= 0),
  ADD CONSTRAINT "invoice_notes_total_check" CHECK ("totalPaise" = "subtotalPaise" + "cgstPaise" + "sgstPaise" + "igstPaise"),
  ADD CONSTRAINT "invoice_notes_debit_reason_check" CHECK ("kind" <> 'DEBIT' OR "reason" = 'CORRECTION'),
  ADD CONSTRAINT "invoice_notes_description_check" CHECK (length(btrim("description")) > 0),
  ADD CONSTRAINT "invoice_notes_number_check" CHECK (length("number") <= 16),
  ADD CONSTRAINT "invoice_notes_seq_check" CHECK ("seq" > 0);
ALTER TABLE "invoice_note_series"
  ADD CONSTRAINT "invoice_note_series_last_seq_positive" CHECK ("lastSeq" > 0);

