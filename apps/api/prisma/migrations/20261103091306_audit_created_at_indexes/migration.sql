-- CreateIndex
CREATE INDEX "app_setting_changes_createdAt_idx" ON "app_setting_changes"("createdAt");

-- CreateIndex
CREATE INDEX "client_changes_createdAt_idx" ON "client_changes"("createdAt");

-- CreateIndex
CREATE INDEX "client_escalation_changes_createdAt_idx" ON "client_escalation_changes"("createdAt");

-- CreateIndex
CREATE INDEX "daily_count_changes_createdAt_idx" ON "daily_count_changes"("createdAt");

-- CreateIndex
CREATE INDEX "deduction_component_changes_createdAt_idx" ON "deduction_component_changes"("createdAt");

-- CreateIndex
CREATE INDEX "deduction_override_changes_createdAt_idx" ON "deduction_override_changes"("createdAt");

-- CreateIndex
CREATE INDEX "earning_component_changes_createdAt_idx" ON "earning_component_changes"("createdAt");

-- CreateIndex
CREATE INDEX "employee_identity_events_createdAt_idx" ON "employee_identity_events"("createdAt");

-- CreateIndex
CREATE INDEX "employer_contribution_component_changes_createdAt_idx" ON "employer_contribution_component_changes"("createdAt");

-- CreateIndex
CREATE INDEX "expense_status_changes_createdAt_idx" ON "expense_status_changes"("createdAt");

-- CreateIndex
CREATE INDEX "incentive_events_createdAt_idx" ON "incentive_events"("createdAt");

-- CreateIndex
CREATE INDEX "incentive_rule_changes_createdAt_idx" ON "incentive_rule_changes"("createdAt");

-- CreateIndex
CREATE INDEX "interview_changes_createdAt_idx" ON "interview_changes"("createdAt");

-- CreateIndex
CREATE INDEX "invoice_voids_createdAt_idx" ON "invoice_voids"("createdAt");

-- CreateIndex
CREATE INDEX "joining_billing_changes_createdAt_idx" ON "joining_billing_changes"("createdAt");

-- CreateIndex
CREATE INDEX "joining_changes_createdAt_idx" ON "joining_changes"("createdAt");

-- CreateIndex
CREATE INDEX "leave_policy_changes_createdAt_idx" ON "leave_policy_changes"("createdAt");

-- CreateIndex
CREATE INDEX "leave_status_changes_createdAt_idx" ON "leave_status_changes"("createdAt");

-- CreateIndex
CREATE INDEX "payment_reversals_createdAt_idx" ON "payment_reversals"("createdAt");

-- CreateIndex
CREATE INDEX "payslip_voids_createdAt_idx" ON "payslip_voids"("createdAt");

-- CreateIndex
CREATE INDEX "performance_reward_status_changes_createdAt_idx" ON "performance_reward_status_changes"("createdAt");

-- CreateIndex
CREATE INDEX "policy_changes_createdAt_idx" ON "policy_changes"("createdAt");

-- CreateIndex
CREATE INDEX "requirement_assignment_changes_createdAt_idx" ON "requirement_assignment_changes"("createdAt");

-- CreateIndex
CREATE INDEX "requirement_changes_createdAt_idx" ON "requirement_changes"("createdAt");

-- CreateIndex
CREATE INDEX "salary_changes_createdAt_idx" ON "salary_changes"("createdAt");

-- CreateIndex
CREATE INDEX "shift_changes_createdAt_idx" ON "shift_changes"("createdAt");

-- CreateIndex
CREATE INDEX "stage_change_requests_createdAt_idx" ON "stage_change_requests"("createdAt");

-- CreateIndex
CREATE INDEX "stage_request_status_changes_createdAt_idx" ON "stage_request_status_changes"("createdAt");

-- CreateIndex
CREATE INDEX "submission_stage_changes_createdAt_idx" ON "submission_stage_changes"("createdAt");

-- CreateIndex
CREATE INDEX "user_changes_createdAt_idx" ON "user_changes"("createdAt");

-- CreateIndex
CREATE INDEX "vendor_payout_events_createdAt_idx" ON "vendor_payout_events"("createdAt");

-- CreateIndex
CREATE INDEX "vendor_status_changes_createdAt_idx" ON "vendor_status_changes"("createdAt");
