-- CreateEnum
CREATE TYPE "SensitiveReadKind" AS ENUM ('CANDIDATE_PROFILE', 'CANDIDATE_RESUME', 'EMPLOYEE_SALARY', 'PAYSLIP', 'EMPLOYEE_DOCUMENT', 'VENDOR_DOCUMENT', 'AUDIT_EXPORT');

-- AlterTable
ALTER TABLE "automation_rule_changes" ADD COLUMN     "after" JSONB,
ADD COLUMN     "before" JSONB;

-- CreateTable
CREATE TABLE "sensitive_reads" (
    "id" TEXT NOT NULL,
    "kind" "SensitiveReadKind" NOT NULL,
    "actorId" TEXT NOT NULL,
    "candidateId" TEXT,
    "employeeId" TEXT,
    "vendorId" TEXT,
    "recordId" TEXT,
    "rowCount" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sensitive_reads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sensitive_reads_createdAt_idx" ON "sensitive_reads"("createdAt");

-- CreateIndex
CREATE INDEX "sensitive_reads_actorId_idx" ON "sensitive_reads"("actorId");

-- CreateIndex
CREATE INDEX "sensitive_reads_candidateId_idx" ON "sensitive_reads"("candidateId");

-- CreateIndex
CREATE INDEX "sensitive_reads_employeeId_idx" ON "sensitive_reads"("employeeId");

-- CreateIndex
CREATE INDEX "sensitive_reads_vendorId_idx" ON "sensitive_reads"("vendorId");

-- One subject per read, none for an audit export (T-2154, D-22154b).
ALTER TABLE "sensitive_reads" ADD CONSTRAINT "sensitive_reads_subject_check" CHECK (
  CASE "kind"
    WHEN 'AUDIT_EXPORT' THEN num_nonnulls("candidateId", "employeeId", "vendorId") = 0 AND "rowCount" IS NOT NULL
    ELSE num_nonnulls("candidateId", "employeeId", "vendorId") = 1
  END
);

-- Audit and log tables are append-only (T-2154, NEW-058, D-22154): every UPDATE and DELETE is refused, like
-- `client_deposit_entries` (which keeps its own trigger). The list is `APPEND_ONLY_TABLES` in
-- `src/audit/append-only-tables.ts`; a new log table adds a trigger in its migration and a name there. The only way past
-- is the `fa.audit_log_bypass` setting, which the API never sets:
--   'delete'  lets a DELETE through, and an UPDATE fired by a foreign key action (ON DELETE SET NULL) of such a delete.
--             The e2e suite sets it for its own connections (PGOPTIONS in vitest.config.e2e.ts) so test cleanup works.
--   'all'     lets anything through. Only for a later data migration or a test fixture, inside one transaction
--             (`set_config(..., true)`), never for a session.
-- A database owner can still drop the trigger: this guards against application bugs and stray edits, not against the DBA.
CREATE FUNCTION "audit_log_append_only"() RETURNS trigger AS $$
DECLARE
  bypass text := coalesce(current_setting('fa.audit_log_bypass', true), '');
BEGIN
  IF bypass = 'all' OR (bypass = 'delete' AND (TG_OP = 'DELETE' OR pg_trigger_depth() > 1)) THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "employee_identity_events_append_only"
  BEFORE UPDATE OR DELETE ON "employee_identity_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "mfa_events_append_only"
  BEFORE UPDATE OR DELETE ON "mfa_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "user_changes_append_only"
  BEFORE UPDATE OR DELETE ON "user_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "salary_changes_append_only"
  BEFORE UPDATE OR DELETE ON "salary_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "notice_period_changes_append_only"
  BEFORE UPDATE OR DELETE ON "notice_period_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "job_capacity_changes_append_only"
  BEFORE UPDATE OR DELETE ON "job_capacity_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "record_scope_changes_append_only"
  BEFORE UPDATE OR DELETE ON "record_scope_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "employee_deployment_changes_append_only"
  BEFORE UPDATE OR DELETE ON "employee_deployment_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "employee_deployment_events_append_only"
  BEFORE UPDATE OR DELETE ON "employee_deployment_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "deployment_timesheet_changes_append_only"
  BEFORE UPDATE OR DELETE ON "deployment_timesheet_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "shift_changes_append_only"
  BEFORE UPDATE OR DELETE ON "shift_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "daily_count_changes_append_only"
  BEFORE UPDATE OR DELETE ON "daily_count_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "client_changes_append_only"
  BEFORE UPDATE OR DELETE ON "client_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "onboarding_owner_changes_append_only"
  BEFORE UPDATE OR DELETE ON "onboarding_owner_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "client_inquiry_route_changes_append_only"
  BEFORE UPDATE OR DELETE ON "client_inquiry_route_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "client_approval_changes_append_only"
  BEFORE UPDATE OR DELETE ON "client_approval_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "client_onboarding_events_append_only"
  BEFORE UPDATE OR DELETE ON "client_onboarding_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "client_escalation_changes_append_only"
  BEFORE UPDATE OR DELETE ON "client_escalation_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "requirement_changes_append_only"
  BEFORE UPDATE OR DELETE ON "requirement_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "requirement_assignment_changes_append_only"
  BEFORE UPDATE OR DELETE ON "requirement_assignment_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "requirement_vendor_publication_changes_append_only"
  BEFORE UPDATE OR DELETE ON "requirement_vendor_publication_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "vendor_visibility_changes_append_only"
  BEFORE UPDATE OR DELETE ON "vendor_visibility_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "requirement_approval_changes_append_only"
  BEFORE UPDATE OR DELETE ON "requirement_approval_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "requirement_commercial_changes_append_only"
  BEFORE UPDATE OR DELETE ON "requirement_commercial_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "stage_request_status_changes_append_only"
  BEFORE UPDATE OR DELETE ON "stage_request_status_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "interview_changes_append_only"
  BEFORE UPDATE OR DELETE ON "interview_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "joining_changes_append_only"
  BEFORE UPDATE OR DELETE ON "joining_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "joining_active_changes_append_only"
  BEFORE UPDATE OR DELETE ON "joining_active_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "joining_drop_changes_append_only"
  BEFORE UPDATE OR DELETE ON "joining_drop_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "joining_billing_changes_append_only"
  BEFORE UPDATE OR DELETE ON "joining_billing_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "vendor_status_changes_append_only"
  BEFORE UPDATE OR DELETE ON "vendor_status_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "expense_status_changes_append_only"
  BEFORE UPDATE OR DELETE ON "expense_status_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "vendor_agreement_events_append_only"
  BEFORE UPDATE OR DELETE ON "vendor_agreement_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "vendor_payout_events_append_only"
  BEFORE UPDATE OR DELETE ON "vendor_payout_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "payslip_approval_events_append_only"
  BEFORE UPDATE OR DELETE ON "payslip_approval_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "payslip_disbursement_events_append_only"
  BEFORE UPDATE OR DELETE ON "payslip_disbursement_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "settlement_disbursement_events_append_only"
  BEFORE UPDATE OR DELETE ON "settlement_disbursement_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "payment_reversals_append_only"
  BEFORE UPDATE OR DELETE ON "payment_reversals"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "payment_commitment_changes_append_only"
  BEFORE UPDATE OR DELETE ON "payment_commitment_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "collection_escalation_changes_append_only"
  BEFORE UPDATE OR DELETE ON "collection_escalation_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "client_fee_revision_changes_append_only"
  BEFORE UPDATE OR DELETE ON "client_fee_revision_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "client_rate_escalation_changes_append_only"
  BEFORE UPDATE OR DELETE ON "client_rate_escalation_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "client_agreement_renewal_changes_append_only"
  BEFORE UPDATE OR DELETE ON "client_agreement_renewal_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "invoice_write_off_changes_append_only"
  BEFORE UPDATE OR DELETE ON "invoice_write_off_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "invoice_note_paid_changes_append_only"
  BEFORE UPDATE OR DELETE ON "invoice_note_paid_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "invoice_draft_changes_append_only"
  BEFORE UPDATE OR DELETE ON "invoice_draft_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "vendor_ticket_changes_append_only"
  BEFORE UPDATE OR DELETE ON "vendor_ticket_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "vendor_document_events_append_only"
  BEFORE UPDATE OR DELETE ON "vendor_document_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "vendor_identity_events_append_only"
  BEFORE UPDATE OR DELETE ON "vendor_identity_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "vendor_verification_events_append_only"
  BEFORE UPDATE OR DELETE ON "vendor_verification_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "vendor_document_request_events_append_only"
  BEFORE UPDATE OR DELETE ON "vendor_document_request_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "candidate_contact_reversals_append_only"
  BEFORE UPDATE OR DELETE ON "candidate_contact_reversals"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "invoice_voids_append_only"
  BEFORE UPDATE OR DELETE ON "invoice_voids"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "deduction_component_changes_append_only"
  BEFORE UPDATE OR DELETE ON "deduction_component_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "deduction_override_changes_append_only"
  BEFORE UPDATE OR DELETE ON "deduction_override_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "earning_component_changes_append_only"
  BEFORE UPDATE OR DELETE ON "earning_component_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "employer_contribution_component_changes_append_only"
  BEFORE UPDATE OR DELETE ON "employer_contribution_component_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "employer_cost_exemption_changes_append_only"
  BEFORE UPDATE OR DELETE ON "employer_cost_exemption_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "leave_status_changes_append_only"
  BEFORE UPDATE OR DELETE ON "leave_status_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "leave_policy_changes_append_only"
  BEFORE UPDATE OR DELETE ON "leave_policy_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "incentive_events_append_only"
  BEFORE UPDATE OR DELETE ON "incentive_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "incentive_rule_changes_append_only"
  BEFORE UPDATE OR DELETE ON "incentive_rule_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "performance_reward_status_changes_append_only"
  BEFORE UPDATE OR DELETE ON "performance_reward_status_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "permission_changes_append_only"
  BEFORE UPDATE OR DELETE ON "permission_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "retention_policy_changes_append_only"
  BEFORE UPDATE OR DELETE ON "retention_policy_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "retention_runs_append_only"
  BEFORE UPDATE OR DELETE ON "retention_runs"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "subscription_changes_append_only"
  BEFORE UPDATE OR DELETE ON "subscription_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "subscription_plan_changes_append_only"
  BEFORE UPDATE OR DELETE ON "subscription_plan_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "platform_admin_changes_append_only"
  BEFORE UPDATE OR DELETE ON "platform_admin_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "support_request_changes_append_only"
  BEFORE UPDATE OR DELETE ON "support_request_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "app_setting_changes_append_only"
  BEFORE UPDATE OR DELETE ON "app_setting_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "policy_changes_append_only"
  BEFORE UPDATE OR DELETE ON "policy_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "data_export_events_append_only"
  BEFORE UPDATE OR DELETE ON "data_export_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "restore_tests_append_only"
  BEFORE UPDATE OR DELETE ON "restore_tests"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "tax_changes_append_only"
  BEFORE UPDATE OR DELETE ON "tax_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "api_key_changes_append_only"
  BEFORE UPDATE OR DELETE ON "api_key_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "integration_changes_append_only"
  BEFORE UPDATE OR DELETE ON "integration_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "automation_rule_changes_append_only"
  BEFORE UPDATE OR DELETE ON "automation_rule_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "billing_dispute_changes_append_only"
  BEFORE UPDATE OR DELETE ON "billing_dispute_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "client_billing_minimum_changes_append_only"
  BEFORE UPDATE OR DELETE ON "client_billing_minimum_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "client_site_billing_changes_append_only"
  BEFORE UPDATE OR DELETE ON "client_site_billing_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "staffing_extra_changes_append_only"
  BEFORE UPDATE OR DELETE ON "staffing_extra_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "platform_transactions_append_only"
  BEFORE UPDATE OR DELETE ON "platform_transactions"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "agency_billing_changes_append_only"
  BEFORE UPDATE OR DELETE ON "agency_billing_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "client_prospect_changes_append_only"
  BEFORE UPDATE OR DELETE ON "client_prospect_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "vendor_seat_events_append_only"
  BEFORE UPDATE OR DELETE ON "vendor_seat_events"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "vendor_recruiter_changes_append_only"
  BEFORE UPDATE OR DELETE ON "vendor_recruiter_changes"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();

CREATE TRIGGER "sensitive_reads_append_only"
  BEFORE UPDATE OR DELETE ON "sensitive_reads"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"();
