-- AlterTable
ALTER TABLE "invoice_lines" ADD COLUMN     "noteId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "invoice_lines_noteId_key" ON "invoice_lines"("noteId") WHERE ("archivedAt" IS NULL);

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "invoice_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A line that carries a note is an adjustment (T-1073, D-1160).
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_note_is_adjustment_check" CHECK ("noteId" IS NULL OR "lineKind" = 'ADJUSTMENT');
