import {
  APPLICATION_CALL_STATUSES,
  APPLICATION_CALL_STATUS_LABEL,
  CLIENT_DOCUMENT_KINDS,
  CLIENT_DOCUMENT_KIND_LABEL,
  RETENTION_CLASSES,
  RETENTION_CLASS_ACTION,
  SENSITIVE_READ_KINDS,
  SENSITIVE_READ_LABEL,
  type AuditArea,
} from '@fa/shared';
import { COMPANY_SETTINGS_TRAIL_FIELDS } from '../company-settings/company-settings-trail.js';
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
  /** The column naming who did it; `null` when no staff user acts (a vendor portal step), and then `agency` is set. */
  actor: string | null;
  action: string;
  /** Whose record it touched, as a name or code. Never a pay, tax or identity value. */
  subject: string | null;
  detail: string | null;
  /**
   * A second event kept on the same table (T-996: an undone merge): the column holding its time, and a SQL condition
   * on the row `t` that picks the rows that have it. Without them the row's `createdAt` is the time and every row counts.
   */
  at?: string;
  where?: string;
  /**
   * A SQL expression for the agency a step with no actor belongs to (T-1521, D-890): the system's own steps (a renewal, a
   * trial ending) have no person to reach the agency through. It must be NULL whenever the row has an actor.
   */
  agency?: string;
  /**
   * An `ACCESS` row that is an approval rather than a routine sign-in: it shows in the default "Changes and approvals"
   * view as well as under the area (T-2092, D-2272). The sign-in window rows set it.
   */
  approval?: true;
};

/** The retention classes whose purge clears a column instead of deleting rows (T-1060), as SQL literals from the shared list. */
const CLEARED_RETENTION_CLASSES = RETENTION_CLASSES.filter(
  (c) => RETENTION_CLASS_ACTION[c].verb === 'cleared',
)
  .map((c) => `'${c}'`)
  .join(', ');

/** `FOO_BAR` as `Foo bar`, the way the app writes a status (T-2507). */
const words = (column: string) =>
  `(upper(left(${column}::text, 1)) || lower(substr(replace(${column}::text, '_', ' '), 2)))`;
/** `from → to`; a missing `from` leaves just `to`. */
const move = (from: string, to: string) =>
  `concat_ws(' → ', ${words(from)}, ${words(to)})`;
/** An application call status (T-2472) by its label; null stays null. */
const callStatusLabel = (column: string) =>
  `CASE t.${column} ${APPLICATION_CALL_STATUSES.map((v) => `WHEN '${v}' THEN '${APPLICATION_CALL_STATUS_LABEL[v]}'`).join(' ')} END`;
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

/** The action of a `sensitive_reads` row, from the shared labels (literals with no quote in them). */
const SENSITIVE_READ_ACTION = `CASE "kind" ${SENSITIVE_READ_KINDS.map(
  (k) => `WHEN '${k}' THEN '${SENSITIVE_READ_LABEL[k]}'`,
).join(' ')} END`;

const ACTOR = '"changedById"';
/** A sign-in window's days and reason (T-2044): `2026-11-18 to 2026-11-20: Month-end close`. */
const LOGIN_WINDOW_DETAIL = `to_char("startDate", 'YYYY-MM-DD') || ' to ' || to_char("endDate", 'YYYY-MM-DD') || ': ' || "reason"`;
const ACTOR_CREATED = '"createdById"';
/**
 * The fields a company settings change touched, by label, in form order (T-2210, D-22210): `GSTIN, Bank account number`.
 * The values stay on the trail itself (`GET /company-settings/changes`), as for app settings (D-22154c).
 */
const COMPANY_SETTINGS_DETAIL = `(SELECT string_agg(CASE e->>'field' ${Object.entries(
  COMPANY_SETTINGS_TRAIL_FIELDS,
)
  .map(([field, label]) => `WHEN '${field}' THEN '${label}'`)
  .join(
    ' ',
  )} ELSE e->>'field' END, ', ' ORDER BY n) FROM jsonb_array_elements(t."changes") WITH ORDINALITY AS x(e, n))`;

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
    key: 'notice-period',
    table: 'notice_period_changes',
    area: 'PEOPLE',
    actor: ACTOR,
    action: `'Notice period changed'`,
    subject: person('userId'),
    detail: null,
  },
  {
    key: 'job-capacity',
    table: 'job_capacity_changes',
    area: 'PEOPLE',
    actor: ACTOR,
    action: `'Job capacity changed'`,
    subject: person('userId'),
    detail: `coalesce("fromCapacity"::text, 'default') || ' → ' || coalesce("toCapacity"::text, 'default')`,
  },
  {
    key: 'record-scope',
    table: 'record_scope_changes',
    area: 'ACCESS',
    actor: ACTOR,
    action: `'Record access changed'`,
    subject: person('userId'),
    detail: move('"fromScope"', '"toScope"'),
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
    key: 'deployment-event',
    table: 'employee_deployment_events',
    area: 'PEOPLE',
    actor: ACTOR_CREATED,
    action: `'Deployment: ' || lower(replace("kind"::text, '_', ' '))`,
    subject: through('employee_deployments', 'deploymentId', 'userId', 'users'),
    detail: '"reason"',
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
    key: 'onboarding-owner',
    table: 'onboarding_owner_changes',
    area: 'CLIENTS',
    actor: ACTOR,
    action: `CASE WHEN "clientId" IS NULL THEN 'Default onboarding owner changed' ELSE 'Onboarding owner changed' END`,
    subject: `coalesce(${lookup('clients', 'clientId')}, 'Agency default')`,
    detail: `coalesce(${person('fromOwnerId')}, 'none') || ' → ' || coalesce(${person('toOwnerId')}, 'none')`,
  },
  {
    key: 'inquiry-route',
    table: 'client_inquiry_route_changes',
    area: 'CLIENTS',
    actor: ACTOR,
    action: `CASE WHEN "toAssigneeId" IS NULL THEN 'Inquiry routing rule cleared' WHEN "fromAssigneeId" IS NULL THEN 'Inquiry routing rule set' ELSE 'Inquiry routing rule changed' END`,
    subject: `coalesce(${lookup('clients', 'clientId')}, 'Source: ' || initcap(replace("source"::text, '_', ' ')))`,
    detail: `coalesce(${person('fromAssigneeId')}, 'none') || ' → ' || coalesce(${person('toAssigneeId')}, 'none')`,
  },
  {
    key: 'lead-cover',
    table: 'client_lead_cover_moves',
    area: 'CLIENTS',
    actor: ACTOR,
    action: `CASE WHEN "back" THEN 'Prospect handed back after a cover' ELSE 'Prospect moved to a cover' END`,
    subject: lookup('client_prospects', 'prospectId', 'company'),
    detail: `${person('fromUserId')} || ' → ' || ${person('toUserId')} || CASE WHEN "inquiryId" IS NULL THEN '' ELSE ', with its inquiry' END`,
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
    key: 'vendor-visibility',
    table: 'vendor_visibility_changes',
    area: 'REQUIREMENTS',
    actor: ACTOR,
    action: `CASE WHEN "toMode" IS NULL THEN 'Vendor visibility override cleared' WHEN "toMode"::text = 'HOLD' THEN 'Job held back from vendors' ELSE 'Job shown to vendors now' END`,
    subject: lookup('requirements', 'requirementId', 'title'),
    detail: '"reason"',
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
    key: 'requirement-commercial',
    table: 'requirement_commercial_changes',
    area: 'REQUIREMENTS',
    actor: ACTOR,
    action: `CASE "toStatus" WHEN 'PENDING' THEN 'JD fee override submitted for approval' WHEN 'APPROVED' THEN 'JD fee override approved' ELSE 'JD fee override rejected' END`,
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
    key: 'joining-active',
    table: 'joining_active_changes',
    area: 'JOININGS',
    actor: ACTOR,
    action: `CASE WHEN "toDate" IS NULL THEN 'Active date cleared' ELSE 'Active date set' END`,
    subject: candidateVia('joinings', 'joiningId'),
    detail: `concat_ws(' → ', coalesce(to_char("fromDate", 'YYYY-MM-DD'), 'none'), coalesce(to_char("toDate", 'YYYY-MM-DD'), 'none'))`,
  },
  {
    key: 'joining-dropped-on',
    table: 'joining_drop_changes',
    area: 'JOININGS',
    actor: ACTOR,
    action: `'Dropped date corrected'`,
    subject: candidateVia('joinings', 'joiningId'),
    detail: `concat_ws(' → ', coalesce(to_char("fromDate", 'YYYY-MM-DD'), 'none'), to_char("toDate", 'YYYY-MM-DD'))`,
  },
  {
    key: 'joining-employee-code',
    table: 'joining_employee_code_changes',
    area: 'JOININGS',
    actor: ACTOR,
    action: `'EMP ID changed'`,
    subject: candidateVia('joinings', 'joiningId'),
    detail: `coalesce("fromCode", 'none') || ' → ' || coalesce("toCode", 'none')`,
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
    key: 'vendor-agreement',
    table: 'vendor_agreement_events',
    area: 'VENDORS',
    actor: '"byId"',
    action: `'Vendor agreement ' || lower("kind"::text)`,
    subject: through(
      'vendor_commercial_agreements',
      'agreementId',
      'vendorId',
      'vendors',
    ),
    detail: '"note"',
  },
  {
    key: 'payout',
    table: 'vendor_payout_events',
    area: 'FINANCE',
    actor: '"byId"',
    action: `'Vendor payout ' || CASE WHEN "kind"::text LIKE 'LIABILITY\\_%' OR "kind"::text IN ('CLAWBACK_RECOVERED', 'CLAWBACK_OFFSET', 'REPRICED') THEN replace(lower("kind"::text), '_', ' ') ELSE lower("toStatus"::text) END`,
    subject: through('vendor_payouts', 'payoutId', 'vendorId', 'vendors'),
    detail: '"note"',
  },
  {
    key: 'payslip-approval',
    table: 'payslip_approval_events',
    area: 'FINANCE',
    actor: '"byId"',
    action: `'Payslip approved for payment'`,
    subject: `(SELECT 'PAY-' || lpad(p."code"::text, 4, '0') FROM "payslips" p WHERE p."id" = t."payslipId")`,
    detail: null,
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
    key: 'settlement-disbursement',
    table: 'settlement_disbursement_events',
    area: 'FINANCE',
    actor: '"byId"',
    action: `'Settlement payment ' || lower("toStatus"::text)`,
    subject: `(SELECT u."name" FROM "settlement_disbursements" d JOIN "deployment_settlements" s ON s."id" = d."settlementId" JOIN "users" u ON u."id" = s."userId" WHERE d."id" = t."disbursementId")`,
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
    key: 'fee-revision',
    table: 'client_fee_revision_changes',
    area: 'CLIENTS',
    actor: ACTOR,
    action: `'Fee revision: ' || ${move('"fromStatus"', '"toStatus"')}`,
    subject: through(
      'client_fee_revisions',
      'revisionId',
      'clientId',
      'clients',
    ),
    detail: '"note"',
  },
  {
    key: 'rate-escalation',
    table: 'client_rate_escalation_changes',
    area: 'CLIENTS',
    actor: ACTOR,
    action: `'Rate escalation: ' || lower("action"::text)`,
    subject: through(
      'client_rate_escalations',
      'escalationId',
      'clientId',
      'clients',
    ),
    detail: '"note"',
  },
  {
    key: 'agreement-renewal',
    table: 'client_agreement_renewal_changes',
    area: 'CLIENTS',
    actor: ACTOR,
    action: `'Agreement renewal: ' || ${move('"fromStatus"', '"toStatus"')}`,
    subject: through('client_agreements', 'agreementId', 'clientId', 'clients'),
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
    key: 'invoice-note-paid',
    table: 'invoice_note_paid_changes',
    area: 'FINANCE',
    actor: ACTOR,
    action: `'Debit note ' || CASE WHEN "toPaid" THEN 'marked paid' ELSE 'marked unpaid' END`,
    subject: lookup('invoice_notes', 'noteId', 'number'),
    detail: null,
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
    key: 'candidate-merge-undo',
    table: 'candidate_merges',
    area: 'PIPELINE',
    actor: '"undoneById"',
    action: `'Candidate merge undone'`,
    subject: `(SELECT ${CANDIDATE_CODE} FROM "candidates" c WHERE c."id" = t."survivorId")`,
    detail: '"undoneReason"',
    at: '"undoneAt"',
    where: '"undoneAt" IS NOT NULL',
  },
  {
    key: 'candidate-owner',
    table: 'candidate_owner_changes',
    area: 'PIPELINE',
    actor: ACTOR,
    action: `'Candidate reassigned'`,
    subject: `(SELECT ${CANDIDATE_CODE} FROM "candidates" c WHERE c."id" = t."candidateId")`,
    detail: `${person('fromOwnerId')} || ' → ' || ${person('toOwnerId')}`,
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
    // T-2340 (D-22340): the vendor types its own details at registration and, with its main login, in the portal.
    action: `CASE WHEN "kind" = 'REVEALED' THEN 'Vendor identity detail revealed' WHEN "kind" = 'REGISTERED' THEN 'Vendor identity detail entered at registration' WHEN "vendorUserId" IS NOT NULL THEN 'Vendor identity detail changed by the vendor' ELSE 'Vendor identity detail changed' END`,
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
    key: 'vendor-document-request',
    table: 'vendor_document_request_events',
    area: 'VENDORS',
    actor: '"actorId"',
    action: `'Vendor document request: ' || lower(replace("kind"::text, '_', ' '))`,
    subject: lookup('vendors', 'vendorId'),
    detail: '"comment"',
  },
  {
    // T-2461 (D-22461): a vendor file uploaded or archived; a portal upload has the vendor's login, not a staff actor.
    key: 'vendor-file',
    table: 'vendor_file_events',
    area: 'VENDORS',
    actor: '"actorId"',
    action: `CASE WHEN "kind" = 'ARCHIVED' THEN 'Vendor file archived' WHEN "vendorUserId" IS NOT NULL THEN 'Vendor file uploaded by the vendor' ELSE 'Vendor file uploaded' END`,
    subject: lookup('vendors', 'vendorId'),
    detail: `(SELECT f."title" FROM "vendor_files" f WHERE f."id" = t."fileId")`,
  },
  {
    // T-2483 (D-22483): a vendor portal submit that returned the vendor's own existing candidate instead of a new row. The
    // vendor's login acted, not staff, so there is no actor and the row is listed under the vendor's agency.
    key: 'vendor-candidate-link',
    table: 'vendor_candidate_links',
    area: 'VENDORS',
    actor: null,
    agency: lookup('vendors', 'vendorId', 'agencyId'),
    action: `'Vendor submit linked to existing candidate'`,
    subject: `(SELECT ${CANDIDATE_CODE} FROM "candidates" c WHERE c."id" = t."candidateId")`,
    detail: lookup('vendors', 'vendorId'),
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
    key: 'employer-cost-exemption',
    table: 'employer_cost_exemption_changes',
    area: 'FINANCE',
    actor: ACTOR,
    action: verb('Employer cost exemption', '"action"'),
    subject: through(
      'employer_cost_exemptions',
      'exemptionId',
      'userId',
      'users',
    ),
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
    key: 'permission',
    table: 'permission_changes',
    area: 'SETTINGS',
    actor: ACTOR,
    action: `'Permission changed'`,
    subject: person('userId'),
    detail: `initcap("module") || ' ' || "action" || ': ' || coalesce(initcap("role"::text) || ' role, ', '') || coalesce(lower("fromEffect"::text), 'default') || ' → ' || coalesce(lower("toEffect"::text), 'default')`,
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
    action: `CASE WHEN "dataClass"::text IN (${CLEARED_RETENTION_CLASSES}) THEN CASE "trigger" WHEN 'MANUAL' THEN 'Expired data cleared by the Owner' ELSE 'Expired data cleared automatically' END WHEN "trigger" = 'MANUAL' THEN 'Expired data deleted by the Owner' ELSE 'Expired data deleted automatically' END`,
    subject: null,
    detail: `${words('"dataClass"')} || ': ' || CASE WHEN "dataClass"::text IN (${CLEARED_RETENTION_CLASSES}) THEN "deleted" || ' imports cleared, older than ' ELSE "deleted" || ' rows older than ' END || "days" || ' days'`,
  },
  {
    // A step the system took (renewal, trial ending) has no actor: it is listed through the subscription's agency (T-1521, D-890).
    key: 'subscription',
    table: 'subscription_changes',
    area: 'SETTINGS',
    actor: ACTOR,
    action: `'Subscription: ' || lower(replace("action"::text, '_', ' '))`,
    subject: null,
    detail: `"toValue"->>'plan'`,
    agency: `CASE WHEN t."changedById" IS NULL THEN ${lookup('agency_subscriptions', 'subscriptionId', 'agencyId')} END`,
  },
  {
    // Platform-wide catalogue (T-1520, D-803): no `agencyId`, so the Audit Center reaches it through the actor like `platform_admin_changes`.
    key: 'subscription-plan',
    table: 'subscription_plan_changes',
    area: 'SETTINGS',
    actor: ACTOR,
    action: `'Subscription plan: ' || lower(replace("action"::text, '_', ' '))`,
    subject: lookup('subscription_plans', 'planId', 'name'),
    detail: `"toValue"->>'name'`,
  },
  {
    // Agency registrations (T-1512, D-815): the decision sits on the row. The platform Owner is the actor, so the agency scope reaches it through the actor.
    key: 'agency-registration',
    table: 'agency_registrations',
    area: 'ACCESS',
    actor: '"decidedById"',
    action: `CASE WHEN "status" = 'APPROVED' THEN 'Agency registration approved' ELSE 'Agency registration rejected' END`,
    subject: `"agencyName" || ' (REG-' || lpad("code"::text, 4, '0') || ')'`,
    detail: `coalesce("rejectionReason", '')`,
    at: '"decidedAt"',
    where: `"decidedById" IS NOT NULL AND "decidedAt" IS NOT NULL AND "status" IN ('APPROVED', 'REJECTED')`,
  },
  {
    // Sign-in windows (T-2044, ORG-003, NEW-016, D-2163): approval, revoke and first use sit on the `login_windows` row.
    key: 'login-window',
    table: 'login_windows',
    area: 'ACCESS',
    actor: '"grantedById"',
    action: `'Sign-in window approved'`,
    approval: true,
    subject: person('userId'),
    detail: LOGIN_WINDOW_DETAIL,
  },
  {
    key: 'login-window-revoke',
    table: 'login_windows',
    area: 'ACCESS',
    actor: '"revokedById"',
    action: `'Sign-in window revoked'`,
    approval: true,
    subject: person('userId'),
    detail: LOGIN_WINDOW_DETAIL,
    at: '"revokedAt"',
    where: '"revokedById" IS NOT NULL AND "revokedAt" IS NOT NULL',
  },
  {
    key: 'login-window-use',
    table: 'login_windows',
    area: 'ACCESS',
    actor: '"userId"',
    action: `'Signed in under a sign-in window'`,
    approval: true,
    subject: person('userId'),
    detail: LOGIN_WINDOW_DETAIL,
    at: '"firstUsedAt"',
    where: '"firstUsedAt" IS NOT NULL',
  },
  {
    key: 'platform-admin',
    table: 'platform_admin_changes',
    area: 'ACCESS',
    actor: '"actorId"',
    action: `CASE WHEN "granted" THEN 'Platform admin granted' ELSE 'Platform admin revoked' END`,
    subject: person('userId'),
    detail: `coalesce("note", '')`,
  },
  {
    key: 'support-request',
    table: 'support_request_changes',
    area: 'SETTINGS',
    actor: ACTOR,
    action: `'Support request: ' || lower(replace("toStatus"::text, '_', ' '))`,
    subject: `(SELECT 'SUP-' || lpad(r."code"::text, 4, '0') FROM "support_requests" r WHERE r."id" = t."requestId")`,
    detail: move('"fromStatus"', '"toStatus"'),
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
    key: 'company-settings',
    table: 'company_settings_changes',
    area: 'SETTINGS',
    actor: ACTOR,
    action: `'Company settings changed'`,
    subject: null,
    detail: COMPANY_SETTINGS_DETAIL,
  },
  {
    key: 'custom-field',
    table: 'custom_field_changes',
    area: 'SETTINGS',
    actor: ACTOR,
    action: `'Custom field ' || lower("action"::text)`,
    subject: lookup('custom_fields', 'fieldId', 'label'),
    detail: `lower("entity"::text)`,
  },
  {
    key: 'pipeline-custom-stage',
    table: 'pipeline_custom_stage_changes',
    area: 'SETTINGS',
    actor: ACTOR,
    action: `'Custom stage ' || lower("action"::text)`,
    subject: lookup('pipeline_custom_stages', 'customStageId', 'label'),
    detail: `"toSnapshot"->>'kind'`,
  },
  {
    key: 'candidate-custom-values',
    table: 'candidate_custom_value_changes',
    area: 'PIPELINE',
    actor: ACTOR,
    action: `'Candidate custom fields filled in'`,
    subject: `(SELECT ${CANDIDATE_CODE} FROM "candidates" c WHERE c."id" = t."candidateId")`,
    detail: `(SELECT string_agg(f."label", ', ' ORDER BY f."label") FROM "custom_fields" f WHERE f."id" = ANY(t."fieldIds"))`,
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
    key: 'data-migration',
    table: 'migration_runs',
    area: 'SETTINGS',
    actor: ACTOR_CREATED,
    action: `'Data migration: ' || lower(${words('"entity"')}) || ' imported'`,
    subject: null,
    detail: `"createdRows" || ' created, ' || "skippedRows" || ' skipped, ' || "failedRows" || ' failed of ' || "sourceRows" || ' rows'`,
  },
  {
    key: 'data-migration-undo',
    table: 'migration_runs',
    area: 'SETTINGS',
    actor: '"undoneById"',
    action: `'Data migration: ' || lower(${words('"entity"')}) || ' import undone'`,
    subject: '"fileName"',
    detail: `"undoneRows" || ' records archived: ' || "undoneReason"`,
    at: '"undoneAt"',
    where: '"undoneAt" IS NOT NULL',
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
    key: 'api-key',
    table: 'api_key_changes',
    area: 'SETTINGS',
    actor: ACTOR,
    action: `'API key ' || lower(replace("kind"::text, '_', ' '))`,
    subject: lookup('api_keys', 'apiKeyId'),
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
  {
    key: 'billing-dispute',
    table: 'billing_dispute_changes',
    area: 'FINANCE',
    actor: ACTOR,
    action: `'Billing dispute: ' || ${move('"fromStatus"', '"toStatus"')}`,
    subject: through(
      'billing_disputes',
      'disputeId',
      'invoiceId',
      'invoices',
      'number',
    ),
    detail: '"note"',
  },
  {
    key: 'billing-minimum',
    table: 'client_billing_minimum_changes',
    area: 'CLIENTS',
    actor: ACTOR,
    action: `'Minimum billing: ' || lower(replace("action"::text, '_', ' '))`,
    subject: lookup('clients', 'clientId'),
    detail: '"note"',
  },
  {
    key: 'site-billing',
    table: 'client_site_billing_changes',
    area: 'CLIENTS',
    actor: ACTOR,
    action: `'Site billing: ' || lower(replace("action"::text, '_', ' '))`,
    subject: lookup('clients', 'clientId'),
    detail: `COALESCE("site", "toMode"::text)`,
  },
  {
    key: 'staffing-extra',
    table: 'staffing_extra_changes',
    area: 'FINANCE',
    actor: ACTOR,
    action: `'Staffing extra: ' || lower(replace("action"::text, '_', ' '))`,
    subject: lookup('clients', 'clientId'),
    detail: '"note"',
  },
  {
    // Platform billing (T-1582, D-834): the platform operator's invoice and payment steps, attributed to the operator, so the
    // platform agency's Owner reads them. A system renewal invoice has no actor and is not listed. Amounts stay on the billing page.
    key: 'platform-billing',
    table: 'platform_transactions',
    area: 'FINANCE',
    actor: '"actorId"',
    action: `'Platform billing: ' || lower(replace("kind"::text, '_', ' '))`,
    subject: lookup('platform_invoices', 'invoiceId', 'number'),
    detail: `COALESCE("note", ${lookup('agencies', 'agencyId')})`,
  },
  {
    key: 'agency-billing-details',
    table: 'agency_billing_changes',
    area: 'SETTINGS',
    actor: ACTOR,
    action: `'Billing details changed'`,
    subject: lookup('agencies', 'agencyId'),
    detail: '"fields"',
  },
  {
    key: 'client-prospect',
    table: 'client_prospect_changes',
    area: 'CLIENTS',
    actor: ACTOR,
    action: `'Prospect stage: ' || ${move('"fromStage"', '"toStage"')}`,
    subject: lookup('client_prospects', 'prospectId', 'company'),
    detail: null,
  },
  {
    // The actor is the staff user when staff did it (T-1140), else a vendor login, so the Owner sees who by in `detail`.
    key: 'vendor-seat',
    table: 'vendor_seat_events',
    area: 'VENDORS',
    actor: '"staffActorId"',
    action: `'Vendor seat ' || lower(replace("kind"::text, '_', ' '))`,
    subject: through('vendor_users', 'seatId', 'vendorId', 'vendors'),
    detail: `'By ' || ${lookup('vendor_users', 'actorId', 'email')}`,
  },
  {
    // Which recruiter a vendor is mapped to (T-1902, D-1735): from and to are user ids, shown as names.
    key: 'vendor-recruiter',
    table: 'vendor_recruiter_changes',
    area: 'VENDORS',
    actor: ACTOR,
    action: `'Vendor recruiter: ' || concat_ws(' → ', COALESCE(${lookup('users', 'fromRecruiterId')}, 'none'), COALESCE(${lookup('users', 'toRecruiterId')}, 'none'))`,
    subject: lookup('vendors', 'vendorId'),
    detail: null,
  },
  {
    // Payout terms on a requirement (T-1733): the figures stay on the requirement screen.
    key: 'requirement-payout-term',
    table: 'requirement_payout_term_changes',
    area: 'REQUIREMENTS',
    actor: ACTOR,
    action: `'Payout terms changed'`,
    subject: lookup('requirements', 'requirementId', 'title'),
    detail: null,
  },
  {
    // A remark on a job application (the remark text is not copied here).
    key: 'job-application-remark',
    table: 'job_application_remark_changes',
    area: 'PIPELINE',
    actor: ACTOR,
    action: `'Application remark changed'`,
    subject: null,
    detail: null,
  },
  {
    // A call status change on a job application (T-2472, D-22472): from and to by label (Connected, not Contacted); the
    // note is not copied here.
    key: 'job-application-call-status',
    table: 'job_application_call_changes',
    area: 'PIPELINE',
    actor: ACTOR,
    action: `'Application call status changed'`,
    subject: `(SELECT 'APP-' || lpad(a."code"::text, 4, '0') FROM "job_applications" a WHERE a."id" = t."applicationId")`,
    detail: `concat_ws(' → ', ${callStatusLabel('"fromStatus"')}, ${callStatusLabel('"toStatus"')})`,
  },
  {
    // Who picked a job application (T-2481): the Pick action or the first call status. The picker is the actor.
    key: 'job-application-pick',
    table: 'job_application_picks',
    area: 'PIPELINE',
    actor: '"pickedById"',
    action: `'Application picked'`,
    subject: `(SELECT 'APP-' || lpad(a."code"::text, 4, '0') FROM "job_applications" a WHERE a."id" = t."applicationId")`,
    detail: null,
  },
  {
    // A call status change on a partner application (T-2474, D-22474): from and to by label; the note is not copied here.
    key: 'submission-call-status',
    table: 'submission_call_changes',
    area: 'PIPELINE',
    actor: ACTOR,
    action: `'Partner application call status changed'`,
    subject: candidateOf('submissionId'),
    detail: `concat_ws(' → ', ${callStatusLabel('"fromStatus"')}, ${callStatusLabel('"toStatus"')})`,
  },
  {
    // A read of personal or pay data (T-2154, NEW-058, D-22154b) or a file download (T-2211f, D-22211f): whose, never the
    // value read.
    key: 'sensitive-read',
    table: 'sensitive_reads',
    area: 'ACCESS',
    actor: '"actorId"',
    action: SENSITIVE_READ_ACTION,
    // A job applicant's resume (no candidate yet) shows the application code, kept in `recordId`; a client agreement the
    // client's name.
    subject: `coalesce((SELECT ${CANDIDATE_CODE} FROM "candidates" c WHERE c."id" = t."candidateId"), ${person('employeeId')}, ${lookup('vendors', 'vendorId')}, ${lookup('clients', 'clientId')}, (SELECT 'APP-' || lpad(a."code"::text, 4, '0') FROM "job_applications" a WHERE t."kind" = 'APPLICATION_RESUME' AND a."id" = t."recordId"))`,
    // A list or export (T-2211, D-22211) also names its filters: `12 rows (layout: SUMMARY, month: 2026-10)`.
    // Which file a download was (T-2211f): the agreement's title and version, or the letter's version; a client document
    // its kind and label (T-2346).
    detail: `CASE
      WHEN "rowCount" IS NOT NULL THEN "rowCount" || ' rows' || coalesce(' (' || (SELECT string_agg(f."key" || ': ' || f."value", ', ' ORDER BY f."key") FROM jsonb_each_text(t."filters") f) || ')', '')
      WHEN t."kind" = 'CLIENT_AGREEMENT' THEN (SELECT g."title" || ', version ' || v."version" FROM "client_agreement_versions" v JOIN "client_agreements" g ON g."id" = v."agreementId" WHERE v."id" = t."recordId")
      WHEN t."kind" = 'CLIENT_DOCUMENT' THEN (SELECT CASE d."kind" ${CLIENT_DOCUMENT_KINDS.map((k) => `WHEN '${k}' THEN '${CLIENT_DOCUMENT_KIND_LABEL[k]}'`).join(' ')} END || ': ' || d."label" FROM "client_documents" d WHERE d."id" = t."recordId")
      WHEN t."kind" = 'VENDOR_AGREEMENT' THEN coalesce((SELECT 'Version ' || v."version" FROM "vendor_commercial_agreements" v WHERE v."id" = t."recordId"), 'Signed agreement')
      WHEN t."kind" = 'OFFER_LETTER' THEN (SELECT 'Version ' || o."version" FROM "offer_letters" o WHERE o."id" = t."recordId")
      WHEN t."kind" = 'VENDOR_DOCUMENT' THEN (SELECT f."title" FROM "vendor_files" f WHERE f."id" = t."recordId")
    END`,
  },
];

/**
 * All sources as one `UNION ALL` of (`id`, `at`, `area`, `action`, `actorId`, `agencyId`, `subject`, `detail`).
 * `area` is a literal per branch, so an area filter lets Postgres skip the other tables.
 */
export const AUDIT_UNION = Prisma.raw(
  AUDIT_SOURCES.map(
    (s) =>
      `SELECT '${s.key}:' || t."id" AS "id", ${s.at ? `t.${s.at}` : 't."createdAt"'} AS "at", '${s.area}' AS "area", ${s.approval ? 'TRUE' : 'FALSE'} AS "approval", ${s.action} AS "action", ${s.actor === null ? 'NULL::text' : `t.${s.actor}`} AS "actorId", ${s.agency ?? 'NULL::text'} AS "agencyId", ${s.subject ?? 'NULL::text'} AS "subject", ${s.detail ?? 'NULL::text'} AS "detail" FROM "${s.table}" t${s.where ? ` WHERE t.${s.where}` : ''}`,
  ).join('\nUNION ALL\n'),
);
