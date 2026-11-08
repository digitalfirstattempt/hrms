-- CreateTable
CREATE TABLE "billing_dispute_attachments" (
    "id" TEXT NOT NULL,
    "disputeId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_dispute_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "billing_dispute_attachments_disputeId_idx" ON "billing_dispute_attachments"("disputeId");

-- CreateIndex
CREATE INDEX "billing_dispute_attachments_uploadedById_idx" ON "billing_dispute_attachments"("uploadedById");

-- AddForeignKey
ALTER TABLE "billing_dispute_attachments" ADD CONSTRAINT "billing_dispute_attachments_disputeId_fkey" FOREIGN KEY ("disputeId") REFERENCES "billing_disputes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_dispute_attachments" ADD CONSTRAINT "billing_dispute_attachments_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
