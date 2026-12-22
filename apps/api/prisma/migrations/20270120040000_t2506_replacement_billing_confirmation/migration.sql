-- AlterTable
ALTER TABLE "invoice_lines" ADD COLUMN     "replacesBilledLineId" TEXT;

-- CreateIndex
CREATE INDEX "invoice_lines_replacesBilledLineId_idx" ON "invoice_lines"("replacesBilledLineId");

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_replacesBilledLineId_fkey" FOREIGN KEY ("replacesBilledLineId") REFERENCES "invoice_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;
