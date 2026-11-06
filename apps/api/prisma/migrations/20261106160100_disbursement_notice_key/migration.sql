-- T-1024, D-417: the payment a disbursement notice is about; unique with the person and the kind so each failure and
-- each reversal is told to a person once.
ALTER TABLE "notifications" ADD COLUMN "disbursementId" TEXT;

CREATE INDEX "notifications_disbursementId_idx" ON "notifications"("disbursementId");

CREATE UNIQUE INDEX "notifications_userId_disbursementId_kind_key" ON "notifications"("userId", "disbursementId", "kind");

ALTER TABLE "notifications" ADD CONSTRAINT "notifications_disbursementId_fkey" FOREIGN KEY ("disbursementId") REFERENCES "payslip_disbursements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
