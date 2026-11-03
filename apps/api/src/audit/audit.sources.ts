import type { AuditArea } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';

/**
 * One existing change or event table, read as audit rows (T-873, D-189). `key` prefixes the row id,
 * `actor` is the column naming who did it, `action` and `detail` are SQL text expressions. Nothing
 * here is user input: every string is a literal in this file, so `Prisma.raw` is safe.
 */
type AuditSource = {
  key: string;
  table: string;
  area: AuditArea;
  actor: string;
  action: string;
  detail: string | null;
};

/** `FOO_BAR` as `Foo Bar`. */
const words = (column: string) => `initcap(replace(${column}::text, '_', ' '))`;
/** `from → to`; a missing `from` leaves just `to`. */
const move = (from: string, to: string) =>
  `concat_ws(' → ', ${words(from)}, ${words(to)})`;
const verb = (prefix: string, column: string) =>
  `'${prefix} ' || lower(replace(${column}::text, '_', ' '))`;

/**
 * Every table that records who changed, approved or accessed what. A new log table adds one entry
 * here. Salary, tax and setting values are left out of `detail` on purpose: the row says who and
 * when, the owning screen shows the figures.
 */
export const AUDIT_SOURCES: readonly AuditSource[] = [
  {
    key: 'login',
    table: 'login_records',
    area: 'ACCESS',
    actor: '"userId"',
    action: `'Sign-in: ' || ${words('"result"')}`,
    detail: `"email" || ' from ' || "ip"`,
  },
  {
    key: 'identity',
    table: 'employee_identity_events',
    area: 'ACCESS',
    actor: '"actorId"',
    action: `CASE "kind" WHEN 'REVEALED' THEN 'Identity detail revealed' ELSE 'Identity detail changed' END`,
    detail: words('"field"'),
  },
  {
    key: 'user',
    table: 'user_changes',
    area: 'PEOPLE',
    actor: '"changedById"',
    action: `CASE "kind" WHEN 'ROLE' THEN 'Role changed' WHEN 'REPORTING_LINE' THEN 'Reporting line changed' ELSE 'Person archived' END`,
    detail: move('"fromRole"', '"toRole"'),
  },
  {
    key: 'salary',
    table: 'salary_changes',
    area: 'PEOPLE',
    actor: '"changedById"',
    action: `'Salary changed'`,
    detail: null,
  },
  {
    key: 'shift',
    table: 'shift_changes',
    area: 'PEOPLE',
    actor: '"changedById"',
    action: verb('Shift', '"action"'),
    detail: null,
  },
  {
    key: 'client',
    table: 'client_changes',
    area: 'CLIENTS',
    actor: '"changedById"',
    action: `'Client updated'`,
    detail: move('"fromStatus"', '"toStatus"'),
  },
  {
    key: 'escalation',
    table: 'client_escalation_changes',
    area: 'CLIENTS',
    actor: '"changedById"',
    action: `'Escalation ' || lower(replace("toStatus"::text, '_', ' '))`,
    detail: '"note"',
  },
  {
    key: 'requirement',
    table: 'requirement_changes',
    area: 'REQUIREMENTS',
    actor: '"changedById"',
    action: `'Requirement updated'`,
    detail: move('"fromStatus"', '"toStatus"'),
  },
  {
    key: 'assignment',
    table: 'requirement_assignment_changes',
    area: 'REQUIREMENTS',
    actor: '"changedById"',
    action: verb('Requirement assignee', '"action"'),
    detail: null,
  },
  {
    key: 'stage',
    table: 'submission_stage_changes',
    area: 'PIPELINE',
    actor: '"changedById"',
    action: `'Stage moved'`,
    detail: move('"fromStage"', '"toStage"'),
  },
  {
    key: 'stage-request',
    table: 'stage_request_status_changes',
    area: 'PIPELINE',
    actor: '"changedById"',
    action: `'Stage change request ' || lower(replace("toStatus"::text, '_', ' '))`,
    detail: '"note"',
  },
  {
    key: 'interview',
    table: 'interview_changes',
    area: 'INTERVIEWS',
    actor: '"changedById"',
    action: `'Interview ' || lower(replace("toStatus"::text, '_', ' '))`,
    detail: '"note"',
  },
  {
    key: 'joining',
    table: 'joining_changes',
    area: 'JOININGS',
    actor: '"changedById"',
    action: `'Joining date set'`,
    detail: '"note"',
  },
  {
    key: 'joining-billing',
    table: 'joining_billing_changes',
    area: 'JOININGS',
    actor: '"changedById"',
    action: `'Billing days changed'`,
    detail: `"fromDays" || ' → ' || "toDays" || ' days'`,
  },
  {
    key: 'vendor',
    table: 'vendor_status_changes',
    area: 'VENDORS',
    actor: '"changedById"',
    action: `'Vendor ' || lower("toStatus"::text)`,
    detail: '"reason"',
  },
  {
    key: 'expense',
    table: 'expense_status_changes',
    area: 'FINANCE',
    actor: '"changedById"',
    action: `'Expense ' || lower("toStatus"::text)`,
    detail: '"note"',
  },
  {
    key: 'payout',
    table: 'vendor_payout_events',
    area: 'FINANCE',
    actor: '"byId"',
    action: `'Vendor payout ' || lower("toStatus"::text)`,
    detail: '"note"',
  },
  {
    key: 'payment-reversal',
    table: 'payment_reversals',
    area: 'FINANCE',
    actor: '"reversedById"',
    action: `'Payment reversed'`,
    detail: '"reason"',
  },
  {
    key: 'payslip-void',
    table: 'payslip_voids',
    area: 'FINANCE',
    actor: '"voidedById"',
    action: `'Payslip voided'`,
    detail: '"reason"',
  },
  {
    key: 'leave',
    table: 'leave_status_changes',
    area: 'LEAVE',
    actor: '"changedById"',
    action: `'Leave ' || lower("toStatus"::text)`,
    detail: '"note"',
  },
  {
    key: 'incentive',
    table: 'incentive_events',
    area: 'INCENTIVES',
    actor: '"byId"',
    action: `'Incentive ' || lower("toStatus"::text)`,
    detail: '"note"',
  },
  {
    key: 'reward',
    table: 'performance_reward_status_changes',
    area: 'INCENTIVES',
    actor: '"changedById"',
    action: `'Reward ' || lower("toStatus"::text)`,
    detail: null,
  },
  {
    key: 'setting',
    table: 'app_setting_changes',
    area: 'SETTINGS',
    actor: '"changedById"',
    action: `'Setting changed'`,
    detail: '"settingKey"',
  },
  {
    key: 'policy',
    table: 'policy_changes',
    area: 'SETTINGS',
    actor: '"changedById"',
    action: `'Policy edited'`,
    detail: `"title" || ' (version ' || "toVersion" || ')'`,
  },
  {
    key: 'tax',
    table: 'tax_changes',
    area: 'SETTINGS',
    actor: '"changedById"',
    action: `CASE "kind" WHEN 'CONFIG' THEN 'Tax rules changed' ELSE 'Tax regime changed' END`,
    detail: null,
  },
];

/**
 * All sources as one `UNION ALL` of (`id`, `at`, `area`, `action`, `actorId`, `detail`). `area`
 * is a literal per branch, so an area filter lets Postgres skip the other tables.
 */
export const AUDIT_UNION = Prisma.raw(
  AUDIT_SOURCES.map(
    (s) =>
      `SELECT '${s.key}:' || "id" AS "id", "createdAt" AS "at", '${s.area}' AS "area", ${s.action} AS "action", ${s.actor} AS "actorId", ${s.detail ?? 'NULL::text'} AS "detail" FROM "${s.table}"`,
  ).join('\nUNION ALL\n'),
);
