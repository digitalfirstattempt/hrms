-- AlterTable
ALTER TABLE "stage_change_requests" ADD COLUMN     "rejectionReasonId" TEXT;

-- AlterTable
ALTER TABLE "submissions" ADD COLUMN     "rejectionReasonId" TEXT;

-- CreateTable
CREATE TABLE "rejection_reasons" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "vendorFeedback" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rejection_reasons_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rejection_reasons_label_key" ON "rejection_reasons"("label");

-- CreateIndex
CREATE INDEX "submissions_rejectionReasonId_idx" ON "submissions"("rejectionReasonId");

-- AddForeignKey
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_rejectionReasonId_fkey" FOREIGN KEY ("rejectionReasonId") REFERENCES "rejection_reasons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stage_change_requests" ADD CONSTRAINT "stage_change_requests_rejectionReasonId_fkey" FOREIGN KEY ("rejectionReasonId") REFERENCES "rejection_reasons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A reason is kept only while the submission is dropped, and a reason carries real text (T-882, F-149).
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_rejection_reason_dropped"
  CHECK ("rejectionReasonId" IS NULL OR "stage" = 'DROPPED');
ALTER TABLE "stage_change_requests" ADD CONSTRAINT "stage_change_requests_rejection_reason_dropped"
  CHECK ("rejectionReasonId" IS NULL OR "toStage" = 'DROPPED');
ALTER TABLE "rejection_reasons" ADD CONSTRAINT "rejection_reasons_text_not_blank"
  CHECK (btrim("label") <> '' AND btrim("vendorFeedback") <> '');
