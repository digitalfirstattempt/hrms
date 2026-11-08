-- CreateEnum
CREATE TYPE "InvoiceNoteExcessMode" AS ENUM ('HELD', 'REFUNDED');

-- AlterTable
ALTER TABLE "invoice_notes" ADD COLUMN     "excessMode" "InvoiceNoteExcessMode",
ADD COLUMN     "excessPaise" INTEGER NOT NULL DEFAULT 0;
