-- CreateEnum
CREATE TYPE "VendorFileEventKind" AS ENUM ('UPLOADED', 'ARCHIVED');

-- CreateTable
CREATE TABLE "vendor_files" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "kind" "VendorDocRequestKind" NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT,
    "expiresOn" DATE,
    "fileKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "uploadedByUserId" TEXT,
    "uploadedByVendorUserId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "archivedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_file_events" (
    "id" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "kind" "VendorFileEventKind" NOT NULL,
    "actorId" TEXT,
    "vendorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_file_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_files_vendorId_archivedAt_idx" ON "vendor_files"("vendorId", "archivedAt");

-- CreateIndex
CREATE INDEX "vendor_files_agencyId_idx" ON "vendor_files"("agencyId");

-- CreateIndex
CREATE INDEX "vendor_files_uploadedByUserId_idx" ON "vendor_files"("uploadedByUserId");

-- CreateIndex
CREATE INDEX "vendor_files_uploadedByVendorUserId_idx" ON "vendor_files"("uploadedByVendorUserId");

-- CreateIndex
CREATE INDEX "vendor_files_archivedById_idx" ON "vendor_files"("archivedById");

-- CreateIndex
CREATE INDEX "vendor_file_events_fileId_createdAt_idx" ON "vendor_file_events"("fileId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_file_events_vendorId_createdAt_idx" ON "vendor_file_events"("vendorId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_file_events_actorId_idx" ON "vendor_file_events"("actorId");

-- CreateIndex
CREATE INDEX "vendor_file_events_vendorUserId_idx" ON "vendor_file_events"("vendorUserId");

-- CreateIndex
CREATE INDEX "vendor_file_events_createdAt_idx" ON "vendor_file_events"("createdAt");

-- AddForeignKey
ALTER TABLE "vendor_files" ADD CONSTRAINT "vendor_files_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "agencies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_files" ADD CONSTRAINT "vendor_files_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_files" ADD CONSTRAINT "vendor_files_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_files" ADD CONSTRAINT "vendor_files_uploadedByVendorUserId_fkey" FOREIGN KEY ("uploadedByVendorUserId") REFERENCES "vendor_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_files" ADD CONSTRAINT "vendor_files_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_file_events" ADD CONSTRAINT "vendor_file_events_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "vendor_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_file_events" ADD CONSTRAINT "vendor_file_events_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_file_events" ADD CONSTRAINT "vendor_file_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_file_events" ADD CONSTRAINT "vendor_file_events_vendorUserId_fkey" FOREIGN KEY ("vendorUserId") REFERENCES "vendor_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- T-2461, D-22461: a file has exactly one uploader (staff or the vendor's login), and each history row exactly one actor.
ALTER TABLE "vendor_files" ADD CONSTRAINT "vendor_files_one_uploader" CHECK (("uploadedByUserId" IS NULL) <> ("uploadedByVendorUserId" IS NULL));
ALTER TABLE "vendor_files" ADD CONSTRAINT "vendor_files_archive_complete" CHECK (("archivedAt" IS NULL) = ("archivedById" IS NULL));
ALTER TABLE "vendor_file_events" ADD CONSTRAINT "vendor_file_events_one_actor" CHECK (("actorId" IS NULL) <> ("vendorUserId" IS NULL));

-- The history is append-only (T-2154, D-22154): listed in APPEND_ONLY_TABLES.
CREATE TRIGGER "vendor_file_events_append_only"
  BEFORE UPDATE OR DELETE ON "vendor_file_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();
