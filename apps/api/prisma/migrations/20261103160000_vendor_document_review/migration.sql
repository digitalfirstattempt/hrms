-- CreateEnum
CREATE TYPE "VendorDocumentKind" AS ENUM ('BANK', 'GST', 'PAN', 'AGREEMENT');

-- CreateEnum
CREATE TYPE "VendorDocumentEventKind" AS ENUM ('VERIFIED', 'CHANGED', 'SCHEDULED');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'VENDOR_DOCUMENT_DUE';

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "documentKey" TEXT;

-- CreateTable
CREATE TABLE "vendor_documents" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "kind" "VendorDocumentKind" NOT NULL,
    "reviewIntervalDays" INTEGER NOT NULL,
    "expiresOn" DATE,
    "changeReportedOn" DATE,
    "dueOn" DATE NOT NULL,
    "lastVerifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_document_events" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "kind" "VendorDocumentEventKind" NOT NULL,
    "dueOn" DATE NOT NULL,
    "note" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_document_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_documents_dueOn_idx" ON "vendor_documents"("dueOn");

-- CreateIndex
CREATE INDEX "vendor_documents_verifiedById_idx" ON "vendor_documents"("verifiedById");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_documents_vendorId_kind_key" ON "vendor_documents"("vendorId", "kind");

-- CreateIndex
CREATE INDEX "vendor_document_events_documentId_createdAt_idx" ON "vendor_document_events"("documentId", "createdAt");

-- CreateIndex
CREATE INDEX "vendor_document_events_changedById_idx" ON "vendor_document_events"("changedById");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_userId_documentKey_key" ON "notifications"("userId", "documentKey");

-- AddForeignKey
ALTER TABLE "vendor_documents" ADD CONSTRAINT "vendor_documents_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_documents" ADD CONSTRAINT "vendor_documents_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_document_events" ADD CONSTRAINT "vendor_document_events_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "vendor_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_document_events" ADD CONSTRAINT "vendor_document_events_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Review interval is 1 to 1095 days (T-885, D-249).
ALTER TABLE "vendor_documents" ADD CONSTRAINT "vendor_documents_reviewIntervalDays_check" CHECK ("reviewIntervalDays" >= 1 AND "reviewIntervalDays" <= 1095);

-- Every vendor already there gets its four documents, first reviewed one default interval after it was added (D-249).
INSERT INTO "vendor_documents" ("id", "vendorId", "kind", "reviewIntervalDays", "dueOn", "updatedAt")
SELECT gen_random_uuid()::text, v."id", d."kind", d."days",
  ((v."createdAt" AT TIME ZONE 'Asia/Kolkata')::date + d."days"), CURRENT_TIMESTAMP
FROM "vendors" v
CROSS JOIN (VALUES ('BANK'::"VendorDocumentKind", 180), ('GST', 365), ('PAN', 730), ('AGREEMENT', 365)) AS d("kind", "days");
