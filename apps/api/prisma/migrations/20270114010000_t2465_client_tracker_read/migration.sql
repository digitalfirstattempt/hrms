-- AlterEnum
ALTER TYPE "SensitiveReadKind" ADD VALUE 'CLIENT_TRACKER';

-- A page of the client tracker (T-2465, D-22465a) is a list read: one row with no subject, the row count and the filters.
-- The new enum value is not usable in this transaction, so the CHECK compares the kind as text (as in T-2211).
ALTER TABLE "sensitive_reads" DROP CONSTRAINT "sensitive_reads_subject_check";
ALTER TABLE "sensitive_reads" ADD CONSTRAINT "sensitive_reads_subject_check" CHECK (
  CASE "kind"::text
    WHEN 'AUDIT_EXPORT' THEN num_nonnulls("candidateId", "employeeId", "vendorId", "clientId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'APPLICATION_RESUME' THEN num_nonnulls("candidateId", "employeeId", "vendorId", "clientId") = 0 AND "recordId" IS NOT NULL
    WHEN 'EMPLOYEE_LIST' THEN num_nonnulls("candidateId", "employeeId", "vendorId", "clientId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'STATUTORY_EXPORT' THEN num_nonnulls("candidateId", "employeeId", "vendorId", "clientId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'RECONCILIATION_EXPORT' THEN num_nonnulls("candidateId", "employeeId", "vendorId", "clientId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'BANK_FILE' THEN num_nonnulls("candidateId", "employeeId", "vendorId", "clientId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'CLIENT_TRACKER' THEN num_nonnulls("candidateId", "employeeId", "vendorId", "clientId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'CLIENT_AGREEMENT' THEN "clientId" IS NOT NULL AND num_nonnulls("candidateId", "employeeId", "vendorId") = 0 AND "recordId" IS NOT NULL
    WHEN 'CLIENT_DOCUMENT' THEN "clientId" IS NOT NULL AND num_nonnulls("candidateId", "employeeId", "vendorId") = 0 AND "recordId" IS NOT NULL
    WHEN 'VENDOR_AGREEMENT' THEN "vendorId" IS NOT NULL AND num_nonnulls("candidateId", "employeeId", "clientId") = 0
    WHEN 'OFFER_LETTER' THEN "candidateId" IS NOT NULL AND num_nonnulls("employeeId", "vendorId", "clientId") = 0 AND "recordId" IS NOT NULL
    ELSE "clientId" IS NULL AND num_nonnulls("candidateId", "employeeId", "vendorId") = 1
  END
);
