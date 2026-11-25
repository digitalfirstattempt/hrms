-- CreateEnum
CREATE TYPE "ClientDocumentKind" AS ENUM ('PAN', 'INCORPORATION', 'ADDRESS_PROOF', 'OTHER');

-- AlterEnum
ALTER TYPE "SensitiveReadKind" ADD VALUE 'CLIENT_DOCUMENT';

-- CreateTable
CREATE TABLE "client_documents" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "kind" "ClientDocumentKind" NOT NULL,
    "label" TEXT NOT NULL,
    "fileKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "archivedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "client_documents_clientId_archivedAt_idx" ON "client_documents"("clientId", "archivedAt");

-- CreateIndex
CREATE INDEX "client_documents_clientId_kind_idx" ON "client_documents"("clientId", "kind");

-- CreateIndex
CREATE INDEX "client_documents_uploadedById_idx" ON "client_documents"("uploadedById");

-- CreateIndex
CREATE INDEX "client_documents_archivedById_idx" ON "client_documents"("archivedById");

-- AddForeignKey
ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A client document download names the client and keeps the document id in `recordId` (T-2346, D-22346), like CLIENT_AGREEMENT.
ALTER TABLE "sensitive_reads" DROP CONSTRAINT "sensitive_reads_subject_check";
ALTER TABLE "sensitive_reads" ADD CONSTRAINT "sensitive_reads_subject_check" CHECK (
  CASE "kind"::text
    WHEN 'AUDIT_EXPORT' THEN num_nonnulls("candidateId", "employeeId", "vendorId", "clientId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'APPLICATION_RESUME' THEN num_nonnulls("candidateId", "employeeId", "vendorId", "clientId") = 0 AND "recordId" IS NOT NULL
    WHEN 'EMPLOYEE_LIST' THEN num_nonnulls("candidateId", "employeeId", "vendorId", "clientId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'STATUTORY_EXPORT' THEN num_nonnulls("candidateId", "employeeId", "vendorId", "clientId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'RECONCILIATION_EXPORT' THEN num_nonnulls("candidateId", "employeeId", "vendorId", "clientId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'BANK_FILE' THEN num_nonnulls("candidateId", "employeeId", "vendorId", "clientId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'CLIENT_AGREEMENT' THEN "clientId" IS NOT NULL AND num_nonnulls("candidateId", "employeeId", "vendorId") = 0 AND "recordId" IS NOT NULL
    WHEN 'CLIENT_DOCUMENT' THEN "clientId" IS NOT NULL AND num_nonnulls("candidateId", "employeeId", "vendorId") = 0 AND "recordId" IS NOT NULL
    WHEN 'VENDOR_AGREEMENT' THEN "vendorId" IS NOT NULL AND num_nonnulls("candidateId", "employeeId", "clientId") = 0
    WHEN 'OFFER_LETTER' THEN "candidateId" IS NOT NULL AND num_nonnulls("employeeId", "vendorId", "clientId") = 0 AND "recordId" IS NOT NULL
    ELSE "clientId" IS NULL AND num_nonnulls("candidateId", "employeeId", "vendorId") = 1
  END
);
