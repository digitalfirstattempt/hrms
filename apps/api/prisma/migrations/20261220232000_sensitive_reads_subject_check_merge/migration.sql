-- One subject CHECK for both T-2211 (list and export reads, no subject, a row count) and T-2211f (file downloads,
-- `clientId` for a client agreement). Each lane's migration replaced `sensitive_reads_subject_check` on its own, and the
-- one applied last (T-2211f) dropped the list and export kinds, so merge them here.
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
    WHEN 'VENDOR_AGREEMENT' THEN "vendorId" IS NOT NULL AND num_nonnulls("candidateId", "employeeId", "clientId") = 0
    WHEN 'OFFER_LETTER' THEN "candidateId" IS NOT NULL AND num_nonnulls("employeeId", "vendorId", "clientId") = 0 AND "recordId" IS NOT NULL
    ELSE "clientId" IS NULL AND num_nonnulls("candidateId", "employeeId", "vendorId") = 1
  END
);
