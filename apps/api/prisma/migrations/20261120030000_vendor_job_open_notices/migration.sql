-- T-1111 (D-925): a notice to a standard vendor when a held job opens to it. Additive; owned through the vendor.
-- CreateTable
CREATE TABLE "vendor_job_open_notices" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "seenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_job_open_notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_job_open_notices_vendorId_seenAt_createdAt_idx" ON "vendor_job_open_notices"("vendorId", "seenAt", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_job_open_notices_requirementId_idx" ON "vendor_job_open_notices"("requirementId");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_job_open_notices_vendorId_requirementId_key" ON "vendor_job_open_notices"("vendorId", "requirementId");

-- AddForeignKey
ALTER TABLE "vendor_job_open_notices" ADD CONSTRAINT "vendor_job_open_notices_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_job_open_notices" ADD CONSTRAINT "vendor_job_open_notices_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
