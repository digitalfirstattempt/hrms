-- AlterTable
ALTER TABLE "invoice_notes" ADD COLUMN     "invoiceLineId" TEXT;

-- CreateIndex
CREATE INDEX "invoice_notes_invoiceLineId_idx" ON "invoice_notes"("invoiceLineId");

-- AddForeignKey
ALTER TABLE "invoice_notes" ADD CONSTRAINT "invoice_notes_invoiceLineId_fkey" FOREIGN KEY ("invoiceLineId") REFERENCES "invoice_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
