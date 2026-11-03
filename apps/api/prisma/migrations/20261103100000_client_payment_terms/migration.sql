-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'INVOICE_OVERDUE';

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "creditDays" INTEGER;

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "invoiceId" TEXT;

-- CreateIndex
CREATE INDEX "notifications_invoiceId_idx" ON "notifications"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_userId_invoiceId_kind_key" ON "notifications"("userId", "invoiceId", "kind");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Credit days are 0 to 180, like the default due days they replace (T-833, D-192).
ALTER TABLE "clients" ADD CONSTRAINT "clients_creditDays_check" CHECK ("creditDays" IS NULL OR ("creditDays" >= 0 AND "creditDays" <= 180));
