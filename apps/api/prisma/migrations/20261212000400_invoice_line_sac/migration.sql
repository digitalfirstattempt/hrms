-- AlterTable
ALTER TABLE "invoice_lines" ADD COLUMN     "sacCode" TEXT;

-- Lines raised before this copy their invoice's code.
UPDATE "invoice_lines" l
SET "sacCode" = i."sacCode"
FROM "invoices" i
WHERE l."invoiceId" = i."id" AND i."sacCode" IS NOT NULL;
