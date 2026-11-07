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

-- Paid by is recorded exactly when paid at is.
ALTER TABLE "invoice_notes"
  ADD CONSTRAINT "invoice_notes_paid_by_check" CHECK (("paidAt" IS NULL) = ("paidById" IS NULL));

-- CreateTable
CREATE TABLE "invoice_note_paid_changes" (
    "id" TEXT NOT NULL,
    "noteId" TEXT NOT NULL,
    "fromPaid" BOOLEAN NOT NULL,
    "toPaid" BOOLEAN NOT NULL,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_note_paid_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "invoice_note_paid_changes_noteId_createdAt_idx" ON "invoice_note_paid_changes"("noteId", "createdAt");

-- CreateIndex
CREATE INDEX "invoice_note_paid_changes_changedById_idx" ON "invoice_note_paid_changes"("changedById");

-- AddForeignKey
ALTER TABLE "invoice_note_paid_changes" ADD CONSTRAINT "invoice_note_paid_changes_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "invoice_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_note_paid_changes" ADD CONSTRAINT "invoice_note_paid_changes_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
