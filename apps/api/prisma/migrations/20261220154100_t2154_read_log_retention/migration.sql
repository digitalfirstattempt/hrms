-- AlterEnum
ALTER TYPE "RetentionClass" ADD VALUE 'SENSITIVE_READS';

-- AlterEnum
ALTER TYPE "SensitiveReadKind" ADD VALUE 'APPLICATION_RESUME';

-- A job applicant's resume read has no candidate yet: no subject, the application's id in "recordId" (T-2154, D-22154b).
-- The new enum value is not usable in this transaction, so the CHECK compares the kind as text.
ALTER TABLE "sensitive_reads" DROP CONSTRAINT "sensitive_reads_subject_check";
ALTER TABLE "sensitive_reads" ADD CONSTRAINT "sensitive_reads_subject_check" CHECK (
  CASE "kind"::text
    WHEN 'AUDIT_EXPORT' THEN num_nonnulls("candidateId", "employeeId", "vendorId") = 0 AND "rowCount" IS NOT NULL
    WHEN 'APPLICATION_RESUME' THEN num_nonnulls("candidateId", "employeeId", "vendorId") = 0 AND "recordId" IS NOT NULL
    ELSE num_nonnulls("candidateId", "employeeId", "vendorId") = 1
  END
);

-- The candidate profile read is skipped when the same person read the same candidate a few minutes ago (D-22154b).
CREATE INDEX "sensitive_reads_actorId_candidateId_createdAt_idx" ON "sensitive_reads"("actorId", "candidateId", "createdAt");
