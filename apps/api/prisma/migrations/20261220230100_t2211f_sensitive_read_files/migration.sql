-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SensitiveReadKind" ADD VALUE 'VENDOR_AGREEMENT';
ALTER TYPE "SensitiveReadKind" ADD VALUE 'CLIENT_AGREEMENT';
ALTER TYPE "SensitiveReadKind" ADD VALUE 'OFFER_LETTER';

-- AlterTable
ALTER TABLE "sensitive_reads" ADD COLUMN     "clientId" TEXT;

-- CreateIndex
CREATE INDEX "sensitive_reads_clientId_idx" ON "sensitive_reads"("clientId");

-- File downloads (T-2211f, D-22211f): a client agreement names the client in the new `clientId`, a vendor agreement the
-- vendor, an offer letter the candidate. Every other kind keeps exactly one of the three older subjects (or none), so the
-- existing rows (no `clientId`) keep passing. The new enum values are not usable in this transaction, so the CHECK
-- compares the kind as text.
ALTER TABLE "sensitive_reads" DROP CONSTRAINT "sensitive_reads_subject_check";
ALTER TABLE "sensitive_reads" ADD CONSTRAINT "sensitive_reads_subject_check" CHECK (
  CASE "kind"::text
    WHEN 'AUDIT_EXPORT' THEN num_nonnulls("candidateId", "employeeId", "vendorId", "clientId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'APPLICATION_RESUME' THEN num_nonnulls("candidateId", "employeeId", "vendorId", "clientId") = 0 AND "recordId" IS NOT NULL
    WHEN 'CLIENT_AGREEMENT' THEN "clientId" IS NOT NULL AND num_nonnulls("candidateId", "employeeId", "vendorId") = 0 AND "recordId" IS NOT NULL
    WHEN 'VENDOR_AGREEMENT' THEN "vendorId" IS NOT NULL AND num_nonnulls("candidateId", "employeeId", "clientId") = 0
    WHEN 'OFFER_LETTER' THEN "candidateId" IS NOT NULL AND num_nonnulls("employeeId", "vendorId", "clientId") = 0 AND "recordId" IS NOT NULL
    ELSE "clientId" IS NULL AND num_nonnulls("candidateId", "employeeId", "vendorId") = 1
  END
);
