-- T-1465, D-881: a debit note records when the client paid it. Additive; paid state exists on debit notes only.
-- AlterTable
ALTER TABLE "invoice_notes" ADD COLUMN     "paidAt" TIMESTAMP(3),
ADD COLUMN     "paidById" TEXT;

-- CreateIndex
CREATE INDEX "invoice_notes_paidById_idx" ON "invoice_notes"("paidById");

-- AddForeignKey
ALTER TABLE "invoice_notes" ADD CONSTRAINT "invoice_notes_paidById_fkey" FOREIGN KEY ("paidById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddConstraint
ALTER TABLE "invoice_notes"
  ADD CONSTRAINT "invoice_notes_paid_debit_check" CHECK ("paidAt" IS NULL OR "kind" = 'DEBIT');
