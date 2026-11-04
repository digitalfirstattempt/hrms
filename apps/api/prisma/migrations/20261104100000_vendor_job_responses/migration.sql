-- CreateEnum
CREATE TYPE "VendorJobResponseKind" AS ENUM ('ACCEPTED', 'INTERESTED', 'DECLINED');

-- CreateTable
CREATE TABLE "vendor_job_responses" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "response" "VendorJobResponseKind" NOT NULL,
    "note" TEXT,
    "respondedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_job_responses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_job_responses_requirementId_idx" ON "vendor_job_responses"("requirementId");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_job_responses_vendorId_requirementId_key" ON "vendor_job_responses"("vendorId", "requirementId");

-- AddForeignKey
ALTER TABLE "vendor_job_responses" ADD CONSTRAINT "vendor_job_responses_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_job_responses" ADD CONSTRAINT "vendor_job_responses_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A vendor's note is at most 500 characters (T-879, D-258); the API checks the same bound.
ALTER TABLE "vendor_job_responses" ADD CONSTRAINT "vendor_job_responses_note_length" CHECK ("note" IS NULL OR char_length("note") <= 500);
