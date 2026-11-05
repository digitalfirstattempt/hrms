import type { AuditArea } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';

/**
 * One existing change or event table, read as audit rows (T-873, D-189). `key` prefixes the row id,
 * `actor` is the column naming who did it, `action`, `subject` and `detail` are SQL text expressions
 * over the row aliased `t`. Nothing here is user input: every string is a literal in this file, so
 * `Prisma.raw` is safe.
 */
type AuditSource = {
  key: string;
  table: string;
  area: AuditArea;
  actor: string;
  action: string;
  /** Whose record it touched, as a name or code. Never a pay, tax or identity value. */
  subject: string | null;
  detail: string | null;
};

/** `FOO_BAR` as `Foo Bar`. */
const words = (column: string) => `initcap(replace(${column}::text, '_', ' '))`;
/** `from → to`; a missing `from` leaves just `to`. */
const move = (from: string, to: string) =>
  `concat_ws(' → ', ${words(from)}, ${words(to)})`;
const verb = (prefix: string, column: string) =>
  `'${prefix} ' || lower(replace(${column}::text, '_', ' '))`;

/** A person's name, by a user id column of the row. */
const person = (col: string) =>
  `(SELECT "name" FROM "users" WHERE "id" = t."${col}")`;
/** A column of another table, by an id column of the row. */
const lookup = (table: string, col: string, field = 'name') =>
  `(SELECT "${field}" FROM "${table}" WHERE "id" = t."${col}")`;
const CANDIDATE_CODE = `'CAND-' || lpad(c."code"::text, 4, '0')`;
/** The candidate code of a submission, by a submission id column of the row. */
const candidateOf = (col: string) =>
  `(SELECT ${CANDIDATE_CODE} FROM "submissions" s JOIN "candidates" c ON c."id" = s."candidateId" WHERE s."id" = t."${col}")`;
/** The candidate code of a row of `via` (a table with a `submissionId`), by an id column of the row. */
const candidateVia = (via: string, col: string) =>
  `(SELECT ${CANDIDATE_CODE} FROM "${via}" x JOIN "submissions" s ON s."id" = x."submissionId" JOIN "candidates" c ON c."id" = s."candidateId" WHERE x."id" = t."${col}")`;
/** A field of a table reached through `via`: the `via` row (by `col`) points at `target` by `viaCol`. */
const through = (
  via: string,
  col: string,
  viaCol: string,
  target: string,
  field = 'name',
) =>
  `(SELECT g."${field}" FROM "${via}" x JOIN "${target}" g ON g."id" = x."${viaCol}" WHERE x."id" = t."${col}")`;

const ACTOR = '"changedById"';
const ACTOR_CREATED = '"createdById"';

/**
 * Every table that records who changed, approved or accessed what. A new log table adds one entry
 * here (`audit.sources.spec.ts` and the e2e spec fail until it does). Salary, tax and setting values
 * are left out of `detail` and `subject` on purpose: the row says who, whose and when, the owning
 * screen shows the figures.
 */
export const AUDIT_SOURCES: readonly AuditSource[] = [
  {
    key: 'login',
    table: 'login_records',
    area: 'ACCESS',
    actor: '"userId"',
    action: `'Sign-in: ' || ${words('"result"')}`,
    subject: null,
    detail: `CASE WHEN "userId" IS NULL THEN 'Unknown email, from ' || "ip" ELSE "email" || ' from ' || "ip" END`,
  },
  {
    key: 'identity',
    table: 'employee_identity_events',
    area: 'ACCESS',
    actor: '"actorId"',
    action: `CASE "kind" WHEN 'REVEALED' THEN 'Identity detail revealed' ELSE 'Identity detail changed' END`,
    subject: person('employeeId'),
    detail: words('"field"'),
  },
  {
    key: 'mfa',
    table: 'mfa_events',
    area: 'ACCESS',
    actor: '"actorId"',
    action: verb('Two-step verification:', '"kind"'),
    subject: person('userId'),
    detail: null,
  },
  {
    key: 'user',
    table: 'user_changes',
    area: 'PEOPLE',
    actor: ACTOR,
    action: `CASE "kind" WHEN 'ROLE' THEN 'Role changed' WHEN 'REPORTING_LINE' THEN 'Reporting line changed' ELSE 'Person archived' END`,
    subject: person('userId'),
    detail: move('"fromRole"', '"toRole"'),
  },
  {
    key: 'salary',
    table: 'salary_changes',
    area: 'PEOPLE',
    actor: ACTOR,
    action: `'Salary changed'`,
    subject: person('userId'),
    detail: null,
  },
  {
    key: 'deployment',
    table: 'employee_deployment_changes',
    area: 'PEOPLE',
    actor: ACTOR,
    action: `'Deployment ' || lower(replace("toStatus"::text, '_', ' '))`,
    subject: through('employee_deployments', 'deploymentId', 'userId', 'users'),
    detail: null,
  },
  {
    key: 'timesheet',
    table: 'deployment_timesheet_changes',
    area: 'PEOPLE',
    actor: ACTOR,
    action: `'Timesheet: ' || ${move('"fromStatus"', '"toStatus"')}`,
    subject: `(SELECT u."name" FROM "deployment_timesheets" x JOIN "employee_deployments" d ON d."id" = x."deploymentId" JOIN "users" u ON u."id" = d."userId" WHERE x."id" = t."timesheetId")`,
    detail: '"note"',
  },
  {
    key: 'shift',
    table: 'shift_changes',
    area: 'PEOPLE',
    actor: ACTOR,
    action: verb('Shift', '"action"'),
    subject: `coalesce(${person('userId')}, ${lookup('shifts', 'shiftId')})`,
    detail: null,
  },
  {
    key: 'daily-count',
    table: 'daily_count_changes',
    area: 'PEOPLE',
    actor: ACTOR,
    action: `'Daily count changed'`,
    subject: through('daily_counts', 'dailyCountId', 'userId', 'users'),
    detail: null,
  },
  {
    key: 'client',
    table: 'client_changes',
    area: 'CLIENTS',
    actor: ACTOR,
    action: `'Client updated'`,
    subject: lookup('clients', 'clientId'),
    detail: move('"fromStatus"', '"toStatus"'),
  },
  {
    key: 'client-approval',
    table: 'client_approval_changes',
    area: 'CLIENTS',
    actor: ACTOR,
    action: `'Client approval ' || lower("toStatus"::text)`,
    subject: lookup('clients', 'clientId'),
    detail: `coalesce("reason", ${move('"fromStatus"', '"toStatus"')})`,
  },
  {
    key: 'client-onboarding',
    table: 'client_onboarding_events',
    area: 'CLIENTS',
    actor: ACTOR,
    action: `CASE "kind" WHEN 'INVITED' THEN 'Onboarding link issued' WHEN 'REVOKED' THEN 'Onboarding link revoked' WHEN 'APPROVED' THEN 'Onboarding approved' ELSE 'Onboarding rejected' END`,
    subject: `coalesce(${lookup('client_onboarding_submissions', 'submissionId', 'companyName')}, ${lookup('client_onboarding_invites', 'inviteId', 'companyHint')})`,
    detail: `"reason"`,
  },
  {
    key: 'escalation',
    table: 'client_escalation_changes',
    area: 'CLIENTS',
    actor: ACTOR,
    action: `'Escalation ' || lower(replace("toStatus"::text, '_', ' '))`,
    subject: through(
      'client_escalations',
      'escalationId',
      'clientId',
      'clients',
    ),
    detail: '"note"',
  },
  {
    key: 'requirement',
    table: 'requirement_changes',
    area: 'REQUIREMENTS',
    actor: ACTOR,
    action: `'Requirement updated'`,
    subject: lookup('requirements', 'requirementId', 'title'),
    detail: move('"fromStatus"', '"toStatus"'),
  },
  {
    key: 'assignment',
    table: 'requirement_assignment_changes',
    area: 'REQUIREMENTS',
    actor: ACTOR,
    action: verb('Requirement assignee', '"action"'),
    subject: lookup('requirements', 'requirementId', 'title'),
    detail: `(SELECT "name" FROM "users" WHERE "id" = t."userId")`,
  },
  {
    key: 'vendorpublication',
    table: 'requirement_vendor_publication_changes',
    area: 'REQUIREMENTS',
    actor: ACTOR,
    action: `CASE WHEN "published" THEN 'Requirement published to all vendors' ELSE 'Requirement withdrawn from all vendors' END`,
    subject: lookup('requirements', 'requirementId', 'title'),
    detail: null,
  },
  {
    key: 'requirement-approval',
    table: 'requirement_approval_changes',
    area: 'REQUIREMENTS',
    actor: ACTOR,
    action: `CASE "toStatus" WHEN 'PENDING' THEN 'Requirement submitted for approval' WHEN 'APPROVED' THEN 'Requirement approved' ELSE 'Requirement rejected' END`,
    subject: lookup('requirements', 'requirementId', 'title'),
    detail: '"note"',
  },
  {
    key: 'stage',
    table: 'submission_stage_changes',
    area: 'PIPELINE',
    actor: ACTOR,
    action: `'Stage moved'`,
    subject: candidateOf('submissionId'),
    detail: move('"fromStage"', '"toStage"'),
  },
  {
    key: 'stage-request',
    table: 'stage_change_requests',
    area: 'PIPELINE',
    actor: '"requestedById"',
    action: `'Stage change requested'`,
    subject: candidateOf('submissionId'),
    detail: move('"fromStage"', '"toStage"'),
  },
  {
    key: 'stage-request-status',
    table: 'stage_request_status_changes',
    area: 'PIPELINE',
    actor: ACTOR,
    action: `'Stage change request ' || lower(replace("toStatus"::text, '_', ' '))`,
    subject: candidateVia('stage_change_requests', 'requestId'),
    detail: '"note"',
  },
  {
    key: 'interview',
    table: 'interview_changes',
    area: 'INTERVIEWS',
    actor: ACTOR,
    action: `'Interview ' || lower(replace("toStatus"::text, '_', ' '))`,
    subject: candidateVia('interviews', 'interviewId'),
    detail: '"note"',
  },
  {
    key: 'joining',
    table: 'joining_changes',
    area: 'JOININGS',
    actor: ACTOR,
    action: `'Joining date set'`,
    subject: candidateVia('joinings', 'joiningId'),
    detail: '"note"',
  },
  {
    key: 'joining-billing',
    table: 'joining_billing_changes',
    area: 'JOININGS',
    actor: ACTOR,
    action: `'Billing days changed'`,
    subject: candidateVia('joinings', 'joiningId'),
    detail: `"fromDays" || ' → ' || "toDays" || ' days'`,
  },
  {
    key: 'vendor',
    table: 'vendor_status_changes',
    area: 'VENDORS',
    actor: ACTOR,
    action: `'Vendor ' || lower("toStatus"::text)`,
    subject: lookup('vendors', 'vendorId'),
    detail: '"reason"',
  },
  {
    key: 'expense',
    table: 'expense_status_changes',
    area: 'FINANCE',
    actor: ACTOR,
    action: `'Expense ' || lower("toStatus"::text)`,
    subject: lookup('expenses', 'expenseId', 'title'),
    detail: '"note"',
  },
  {
    key: 'payout',
    table: 'vendor_payout_events',
    area: 'FINANCE',
    actor: '"byId"',
    action: `'Vendor payout ' || lower("toStatus"::text)`,
    subject: through('vendor_payouts', 'payoutId', 'vendorId', 'vendors'),
    detail: '"note"',
  },
  {
    key: 'salary-disbursement',
    table: 'payslip_disbursement_events',
    area: 'FINANCE',
    actor: '"byId"',
    action: `'Salary payment ' || lower("toStatus"::text)`,
    subject: `(SELECT 'PAY-' || lpad(p."code"::text, 4, '0') FROM "payslip_disbursements" d JOIN "payslips" p ON p."id" = d."payslipId" WHERE d."id" = t."disbursementId")`,
    detail: '"note"',
  },
  {
    key: 'payment-reversal',
    table: 'payment_reversals',
    area: 'FINANCE',
    actor: '"reversedById"',
    action: `'Payment reversed'`,
    subject: through(
      'payments',
      'paymentId',
      'invoiceId',
      'invoices',
      'number',
    ),
    detail: '"reason"',
  },
  {
    key: 'payslip-void',
    table: 'payslip_voids',
    area: 'FINANCE',
    actor: '"voidedById"',
    action: `'Payslip voided'`,
    subject: through('payslips', 'payslipId', 'userId', 'users'),
    detail: '"reason"',
  },
  {
    key: 'commitment',
    table: 'payment_commitment_changes',
    area: 'FINANCE',
    actor: ACTOR,
    action: `'Payment promise: ' || ${move('"fromStatus"', '"toStatus"')}`,
    subject: through(
      'payment_commitments',
      'commitmentId',
      'invoiceId',
      'invoices',
      'number',
    ),
    detail: '"note"',
  },
  {
    key: 'collections-escalation',
    table: 'collection_escalation_changes',
    area: 'FINANCE',
    actor: ACTOR,
    action: `'Collections escalation: ' || ${move('"fromStatus"', '"toStatus"')}`,
    subject: through(
      'collection_escalations',
      'escalationId',
      'invoiceId',
      'invoices',
      'number',
    ),
    detail: '"note"',
  },
  {
    key: 'client-deposit',
    table: 'client_deposit_entries',
    area: 'FINANCE',
    actor: ACTOR_CREATED,
    action: `'Deposit ledger: ' || lower("kind"::text)`,
    subject: through('client_deposits', 'depositId', 'clientId', 'clients'),
    detail: '"note"',
  },
  {
    key: 'write-off',
    table: 'invoice_write_off_changes',
    area: 'FINANCE',
    actor: ACTOR,
    action: `'Write-off: ' || ${move('"fromStatus"', '"toStatus"')}`,
    subject: through(
      'invoice_write_offs',
      'writeOffId',
      'invoiceId',
      'invoices',
      'number',
    ),
    detail: '"note"',
  },
  {
    key: 'invoice-note',
    table: 'invoice_notes',
    area: 'FINANCE',
    actor: ACTOR_CREATED,
    action: `'Raised ' || lower("kind"::text) || ' note ' || "number"`,
    subject: lookup('invoices', 'invoiceId', 'number'),
    detail: words('"reason"'),
  },
  {
    key: 'invoice-draft',
    table: 'invoice_draft_changes',
    area: 'FINANCE',
    actor: ACTOR,
    action: `'Invoice draft: ' || ${move('"fromStatus"', '"toStatus"')}`,
    subject: through(
      'invoice_drafts',
      'draftId',
      'clientId',
      'clients',
      'name',
    ),
    detail: '"note"',
  },
  {
    key: 'candidate-merge',
    table: 'candidate_merges',
    area: 'PIPELINE',
    actor: '"mergedById"',
    action: `'Candidate records merged'`,
    subject: `(SELECT ${CANDIDATE_CODE} FROM "candidates" c WHERE c."id" = t."survivorId")`,
    detail: '"reason"',
  },
  {
    key: 'vendor-ticket',
    table: 'vendor_ticket_changes',
    area: 'VENDORS',
    actor: ACTOR,
    action: `'Vendor ticket: ' || ${move('"fromStatus"', '"toStatus"')}`,
    subject: through('vendor_tickets', 'ticketId', 'vendorId', 'vendors'),
    detail: '"note"',
  },
  {
    key: 'vendor-document',
    table: 'vendor_document_events',
    area: 'VENDORS',
    actor: ACTOR,
    action: `'Vendor document ' || lower("kind"::text) || ': ' || (SELECT lower(d."kind"::text) FROM "vendor_documents" d WHERE d."id" = t."documentId")`,
    subject: through('vendor_documents', 'documentId', 'vendorId', 'vendors'),
    detail: '"note"',
  },
  {
    key: 'vendor-identity',
    table: 'vendor_identity_events',
    area: 'ACCESS',
    actor: '"actorId"',
    action: `CASE "kind" WHEN 'REVEALED' THEN 'Vendor identity detail revealed' ELSE 'Vendor identity detail changed' END`,
    subject: lookup('vendors', 'vendorId'),
    detail: words('"field"'),
  },
  {
    key: 'vendor-verification',
    table: 'vendor_verification_events',
    area: 'VENDORS',
    actor: '"actorId"',
    action: `'Vendor review: ' || lower(replace("kind"::text, '_', ' '))`,
    subject: lookup('vendors', 'vendorId'),
    detail: `concat_ws(': ', CASE WHEN "step" IS NULL THEN NULL ELSE ${words('"step"')} END, "reason")`,
  },
  {
    key: 'candidate-consent',
    table: 'candidate_consent_events',
    area: 'PIPELINE',
    actor: '"recordedById"',
    action: `'Candidate consent ' || lower("purpose"::text) || ': ' || lower("status"::text)`,
    subject: `(SELECT ${CANDIDATE_CODE} FROM "candidates" c WHERE c."id" = t."candidateId")`,
    detail: '"note"',
  },
  {
    key: 'contact-reversal',
    table: 'candidate_contact_reversals',
    area: 'PIPELINE',
    actor: '"reversedById"',
    action: `'Contact log entry reversed'`,
    subject: `(SELECT ${CANDIDATE_CODE} FROM "candidate_contacts" x JOIN "candidates" c ON c."id" = x."candidateId" WHERE x."id" = t."contactId")`,
    detail: '"reason"',
  },
  {
    key: 'invoice-void',
    table: 'invoice_voids',
    area: 'FINANCE',
    actor: '"voidedById"',
    action: `'Invoice voided'`,
    subject: lookup('invoices', 'invoiceId', 'number'),
    detail: '"reason"',
  },
  {
    key: 'deduction-component',
    table: 'deduction_component_changes',
    area: 'FINANCE',
    actor: ACTOR,
    action: verb('Deduction component', '"action"'),
    subject: lookup('deduction_components', 'componentId'),
    detail: null,
  },
  {
    key: 'deduction-override',
    table: 'deduction_override_changes',
    area: 'FINANCE',
    actor: ACTOR,
    action: verb('Deduction exception', '"action"'),
    subject: through('deduction_overrides', 'overrideId', 'userId', 'users'),
    detail: null,
  },
  {
    key: 'earning-component',
    table: 'earning_component_changes',
    area: 'FINANCE',
    actor: ACTOR,
    action: verb('Earning component', '"action"'),
    subject: lookup('earning_components', 'componentId'),
    detail: null,
  },
  {
    key: 'employer-component',
    table: 'employer_contribution_component_changes',
    area: 'FINANCE',
    actor: ACTOR,
    action: verb('Employer contribution', '"action"'),
    subject: lookup('employer_contribution_components', 'componentId'),
    detail: null,
  },
  {
    key: 'leave',
    table: 'leave_status_changes',
    area: 'LEAVE',
    actor: ACTOR,
    action: `'Leave ' || lower("toStatus"::text)`,
    subject: through('leave_requests', 'leaveRequestId', 'userId', 'users'),
    detail: '"note"',
  },
  {
    key: 'leave-policy',
    table: 'leave_policy_changes',
    area: 'LEAVE',
    actor: ACTOR,
    action: `'Leave policy changed'`,
    subject: null,
    detail: words('"subject"'),
  },
  {
    key: 'incentive',
    table: 'incentive_events',
    area: 'INCENTIVES',
    actor: '"byId"',
    action: `'Incentive ' || lower("toStatus"::text)`,
    subject: through('incentives', 'incentiveId', 'recipientId', 'users'),
    detail: '"note"',
  },
  {
    key: 'incentive-rule',
    table: 'incentive_rule_changes',
    area: 'INCENTIVES',
    actor: ACTOR,
    action: verb('Incentive rule', '"action"'),
    subject: lookup('incentive_rules', 'ruleId'),
    detail: null,
  },
  {
    key: 'reward',
    table: 'performance_reward_status_changes',
    area: 'INCENTIVES',
    actor: ACTOR,
    action: `'Reward ' || lower("toStatus"::text)`,
    subject: through('performance_rewards', 'rewardId', 'recipientId', 'users'),
    detail: null,
  },
  {
    key: 'retention-policy',
    table: 'retention_policy_changes',
    area: 'SETTINGS',
    actor: ACTOR,
    action: `'Retention policy changed'`,
    subject: null,
    detail: `${words('"dataClass"')} || ': ' || "fromDays" || ' → ' || "toDays" || ' days'`,
  },
  {
    key: 'retention-run',
    table: 'retention_runs',
    area: 'SETTINGS',
    actor: '"ranById"',
    action: `CASE "trigger" WHEN 'MANUAL' THEN 'Expired data deleted by the Owner' ELSE 'Expired data deleted automatically' END`,
    subject: null,
    detail: `${words('"dataClass"')} || ': ' || "deleted" || ' rows older than ' || "days" || ' days'`,
  },
  {
    key: 'setting',
    table: 'app_setting_changes',
    area: 'SETTINGS',
    actor: ACTOR,
    action: `'Setting changed'`,
    subject: null,
    detail: '"settingKey"',
  },
  {
    key: 'policy',
    table: 'policy_changes',
    area: 'SETTINGS',
    actor: ACTOR,
    action: `'Policy edited'`,
    subject: lookup('policies', 'policyId', 'title'),
    detail: `'Version ' || "toVersion"`,
  },
  {
    key: 'data-export',
    table: 'data_export_events',
    area: 'ACCESS',
    actor: ACTOR_CREATED,
    action: `'Data exported'`,
    subject: null,
    detail: `${words('"dataset"')} || ': ' || "rowCount" || ' rows'`,
  },
  {
    key: 'data-backup',
    table: 'data_backups',
    area: 'SETTINGS',
    actor: ACTOR_CREATED,
    action: `CASE "status" WHEN 'FAILED' THEN 'Backup failed' ELSE 'Backup taken' END`,
    subject: null,
    detail: `coalesce("rowCount"::text || ' rows in ' || "tableCount" || ' tables', "error")`,
  },
  {
    key: 'restore-test',
    table: 'restore_tests',
    area: 'SETTINGS',
    actor: ACTOR_CREATED,
    action: `CASE "result" WHEN 'PASSED' THEN 'Restore test passed' ELSE 'Restore test failed' END`,
    subject: null,
    detail: `"tablesChecked" || ' tables checked'`,
  },
  {
    key: 'tax',
    table: 'tax_changes',
    area: 'SETTINGS',
    actor: ACTOR,
    action: `CASE "kind" WHEN 'CONFIG' THEN 'Tax rules changed' ELSE 'Tax regime changed' END`,
    subject: person('userId'),
    detail: null,
  },
  {
    key: 'integration',
    table: 'integration_changes',
    area: 'SETTINGS',
    actor: ACTOR,
    action: `'Integration ' || lower(replace("kind"::text, '_', ' '))`,
    subject: lookup('integrations', 'integrationId'),
    detail: null,
  },
  {
    key: 'automation',
    table: 'automation_rule_changes',
    area: 'SETTINGS',
    actor: ACTOR,
    action: `'Automation rule ' || lower(replace("kind"::text, '_', ' '))`,
    subject: lookup('automation_rules', 'ruleId'),
    detail: null,
  },
];

/**
 * All sources as one `UNION ALL` of (`id`, `at`, `area`, `action`, `actorId`, `subject`, `detail`).
 * `area` is a literal per branch, so an area filter lets Postgres skip the other tables.
 */
export const AUDIT_UNION = Prisma.raw(
  AUDIT_SOURCES.map(
    (s) =>
      `SELECT '${s.key}:' || t."id" AS "id", t."createdAt" AS "at", '${s.area}' AS "area", ${s.action} AS "action", t.${s.actor} AS "actorId", ${s.subject ?? 'NULL::text'} AS "subject", ${s.detail ?? 'NULL::text'} AS "detail" FROM "${s.table}" t`,
  ).join('\nUNION ALL\n'),
);
