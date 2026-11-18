-- AlterTable
ALTER TABLE "client_commercial_edits" ADD COLUMN     "approvalChangeId" TEXT;

-- CreateIndex
CREATE INDEX "client_commercial_edits_approvalChangeId_idx" ON "client_commercial_edits"("approvalChangeId");

-- AddForeignKey
ALTER TABLE "client_commercial_edits" ADD CONSTRAINT "client_commercial_edits_approvalChangeId_fkey" FOREIGN KEY ("approvalChangeId") REFERENCES "client_approval_changes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
