-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SensitiveReadKind" ADD VALUE 'EMPLOYEE_LIST';
ALTER TYPE "SensitiveReadKind" ADD VALUE 'STATUTORY_EXPORT';
ALTER TYPE "SensitiveReadKind" ADD VALUE 'RECONCILIATION_EXPORT';
ALTER TYPE "SensitiveReadKind" ADD VALUE 'BANK_FILE';

-- AlterTable
ALTER TABLE "sensitive_reads" ADD COLUMN     "filters" JSONB;

-- A list or export read of many people (T-2211, D-22211) is one row with no subject, the row count and the filters.
-- The new enum values are not usable in this transaction, so the CHECK compares the kind as text (as in T-2154).
ALTER TABLE "sensitive_reads" DROP CONSTRAINT "sensitive_reads_subject_check";
ALTER TABLE "sensitive_reads" ADD CONSTRAINT "sensitive_reads_subject_check" CHECK (
  CASE "kind"::text
    WHEN 'AUDIT_EXPORT' THEN num_nonnulls("candidateId", "employeeId", "vendorId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'APPLICATION_RESUME' THEN num_nonnulls("candidateId", "employeeId", "vendorId") = 0 AND "recordId" IS NOT NULL
    WHEN 'EMPLOYEE_LIST' THEN num_nonnulls("candidateId", "employeeId", "vendorId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'STATUTORY_EXPORT' THEN num_nonnulls("candidateId", "employeeId", "vendorId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'RECONCILIATION_EXPORT' THEN num_nonnulls("candidateId", "employeeId", "vendorId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'BANK_FILE' THEN num_nonnulls("candidateId", "employeeId", "vendorId") = 0 AND "rowCount" IS NOT NULL
    ELSE num_nonnulls("candidateId", "employeeId", "vendorId") = 1
  END
);
