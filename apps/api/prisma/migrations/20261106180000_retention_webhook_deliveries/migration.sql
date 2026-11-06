-- AlterEnum
ALTER TYPE "RetentionClass" ADD VALUE 'WEBHOOK_DELIVERIES';

-- CreateIndex
CREATE INDEX "webhook_deliveries_status_updatedAt_idx" ON "webhook_deliveries"("status", "updatedAt");
