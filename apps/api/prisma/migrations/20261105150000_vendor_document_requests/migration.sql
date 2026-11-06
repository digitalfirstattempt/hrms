-- CreateEnum
CREATE TYPE "VendorDocRequestKind" AS ENUM ('IDENTITY_PROOF', 'PAN_CARD', 'BANK_PROOF', 'GST_CERTIFICATE', 'COMPANY_REGISTRATION', 'AGREEMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "VendorDocRequestStatus" AS ENUM ('REQUESTED', 'SUBMITTED', 'CORRECTION_NEEDED', 'ACCEPTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "VendorDocRequestEventKind" AS ENUM ('REQUESTED', 'SUBMITTED', 'RESUBMITTED', 'COMMENTED', 'CORRECTION_REQUESTED', 'ACCEPTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "vendor_document_requests" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "kind" "VendorDocRequestKind" NOT NULL,
    "label" TEXT NOT NULL,
    "status" "VendorDocRequestStatus" NOT NULL DEFAULT 'REQUESTED',
    "fileCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_document_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_document_request_files" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_document_request_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_document_request_events" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "kind" "VendorDocRequestEventKind" NOT NULL,
    "comment" TEXT,
    "fileVersion" INTEGER,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_document_request_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_document_requests_vendorId_status_idx" ON "vendor_document_requests"("vendorId", "status");

-- CreateIndex
CREATE INDEX "vendor_document_requests_createdById_idx" ON "vendor_document_requests"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_document_requests_vendorId_kind_key" ON "vendor_document_requests"("vendorId", "kind") WHERE (("status" <> 'ACCEPTED' AND "status" <> 'CANCELLED' AND "kind" <> 'OTHER'));

-- CreateIndex
CREATE UNIQUE INDEX "vendor_document_request_files_requestId_version_key" ON "vendor_document_request_files"("requestId", "version");

-- CreateIndex
CREATE INDEX "vendor_document_request_events_requestId_createdAt_idx" ON "vendor_document_request_events"("requestId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_document_request_events_vendorId_createdAt_idx" ON "vendor_document_request_events"("vendorId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_document_request_events_actorId_idx" ON "vendor_document_request_events"("actorId");

-- AddForeignKey
ALTER TABLE "vendor_document_requests" ADD CONSTRAINT "vendor_document_requests_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_document_requests" ADD CONSTRAINT "vendor_document_requests_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_document_request_files" ADD CONSTRAINT "vendor_document_request_files_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "vendor_document_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_document_request_events" ADD CONSTRAINT "vendor_document_request_events_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "vendor_document_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_document_request_events" ADD CONSTRAINT "vendor_document_request_events_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_document_request_events" ADD CONSTRAINT "vendor_document_request_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Guards the API also enforces: a request has a label and a non-negative file count, a comment is never blank.
ALTER TABLE "vendor_document_requests" ADD CONSTRAINT "vendor_document_requests_label_check" CHECK (length(btrim("label")) > 0);
ALTER TABLE "vendor_document_requests" ADD CONSTRAINT "vendor_document_requests_fileCount_check" CHECK ("fileCount" >= 0);
ALTER TABLE "vendor_document_request_events" ADD CONSTRAINT "vendor_document_request_events_comment_check" CHECK ("comment" IS NULL OR length(btrim("comment")) > 0);
