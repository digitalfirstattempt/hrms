import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The tenant audit ratchet (T-1501, D-790). `docs/tenant-audit.md` lists every raw Prisma read or write of
 * `user`, `client`, `vendor` and `candidate` outside a data-scope builder, with a verdict. This spec pins how many
 * such calls each file has, so a new one cannot arrive unnoticed: when it fails, scope the new call with a builder
 * or `inAgency` (`src/common/agency.ts`), add its row to the audit file, and then change the number here.
 */
const AUDITED: Record<string, number> = {
  'agency-registrations/agency-registration-notices.service.ts': 1,
  'agency-registrations/agency-registrations.service.ts': 1,
  'assets/employee-assets.service.ts': 1,
  'assistant/assistant-tools.ts': 2,
  'attendance-rules/attendance-rules.service.ts': 2,
  'attendance/attendance-export.service.ts': 1,
  'attendance/attendance-import.service.ts': 1,
  'attendance/attendance.service.ts': 4,
  'attendance/leaves.service.ts': 3,
  'audit/audit.service.ts': 1,
  'auth/auth.service.ts': 5,
  'auth/login-identity.ts': 2,
  'auth/mfa/mfa-secret-rotation.ts': 2,
  'auth/mfa/mfa.service.ts': 10,
  'automation/automation-rules.service.ts': 2,
  'automation/automation-runner.service.ts': 1,
  'candidate-privacy/consent.service.ts': 1,
  'candidate-privacy/erase-candidate.ts': 3,
  'candidate-privacy/privacy-requests.service.ts': 4,
  'candidates/candidate-merge.service.ts': 9,
  'candidates/candidate-merge.ts': 2,
  'candidates/candidate-reassign.service.ts': 5,
  'candidates/candidate-visible.ts': 1,
  'candidates/candidates.service.ts': 18,
  'candidates/partner-candidates.service.ts': 5,
  'candidates/reengagement.service.ts': 3,
  'chat/chat.service.ts': 2,
  'client-deposits/client-deposits.service.ts': 1,
  'client-onboarding/onboarding-submissions.service.ts': 1,
  'client-prospects/client-inquiries.service.ts': 4,
  'clients/billing-terms.ts': 1,
  'clients/client-agreement-renewals.service.ts': 2,
  'clients/client-agreements.service.ts': 1,
  'clients/client-billing-minimum.service.ts': 1,
  'clients/client-commercial-edits.ts': 1,
  'clients/client-commercial.service.ts': 5,
  'clients/client-commercial.ts': 2,
  'clients/client-contacts.service.ts': 1,
  'clients/client-covers.service.ts': 5,
  'clients/client-escalations.service.ts': 1,
  'clients/client-documents.service.ts': 1,
  'clients/client-gst-certificates.service.ts': 1,
  'clients/client-rate-escalations.service.ts': 2,
  'clients/client-site-billing.service.ts': 1,
  'clients/client-submission-fields.service.ts': 4,
  'clients/client-custom-fields.service.ts': 1,
  'clients/clients.service.ts': 23,
  'clients/contract-worklist.ts': 2,
  'clients/fee-revisions.service.ts': 12,
  'clients/onboarding-owner.service.ts': 3,
  'clients/onboarding-owner.ts': 1,
  'clients/rate-escalation-notices.service.ts': 1,
  'common/activity-notice.ts': 1,
  'common/create-notifications.ts': 2,
  'common/invoice-recipients.ts': 1,
  'common/create-vendor-notifications.ts': 1,
  'common/policy-scope.ts': 1,
  'common/notification-audience.ts': 1,
  'custom-fields/application-fields.ts': 1,
  'daily-counts/daily-counts.service.ts': 1,
  'dashboard/activity.service.ts': 1,
  'dashboard/dashboard.service.ts': 2,
  'dashboard/my-vendors.service.ts': 1,
  'dashboard/recruiter-conversion.service.ts': 1,
  'dashboard/team-performers.service.ts': 1,
  'data-migration/data-migration-undo.service.ts': 3,
  'data-migration/data-migration.service.ts': 5,
  'deduction-overrides/deduction-overrides.service.ts': 1,
  'employees/employee-deployment-lifecycle.service.ts': 1,
  'employees/employee-deployments.service.ts': 2,
  'employees/employee-documents.service.ts': 1,
  'employees/employee-identity.service.ts': 1,
  'employees/employees.service.ts': 20,
  'employer-contribution-components/employer-contribution-components.service.ts': 1,
  'employer-cost-exemptions/employer-cost-exemptions.service.ts': 1,
  'expenses/expenses.service.ts': 1,
  'incentives/incentive-rules.service.ts': 1,
  'invoice-drafts/invoice-drafts.service.ts': 2,
  'invoices/invoices.service.ts': 2,
  'invoices/staffing-bulk.service.ts': 3,
  'invoices/staffing-extras.service.ts': 1,
  'job-applications/job-applications.service.ts': 2,
  'limits/limits.service.ts': 2,
  'meetings/meetings.service.ts': 1,
  'notification-events/notification-events.service.ts': 1,
  'notifications/notifications.service.ts': 2,
  'notifications/incentive-notices.service.ts': 1,
  'notifications/due-date-notices.service.ts': 3,
  'notifications/replacement-notices.service.ts': 1,
  'notifications/vendor-payout-notices.service.ts': 1,
  'payments/receipt-notices.ts': 1,
  'payments/receipts.service.ts': 1,
  'payroll-disbursements/payroll-disbursements.service.ts': 1,
  'payroll-funding/funding-promises.service.ts': 1,
  'payroll-cycle-policy/payroll-cycle-policy.service.ts': 1,
  'payroll/payroll.service.ts': 2,
  'performance/my-overview.service.ts': 1,
  'performance/performance.service.ts': 3,
  'performance/rewards.service.ts': 3,
  'performance/team-targets.service.ts': 4,
  'platform-admins/platform-admins.service.ts': 3,
  'platform-billing/platform-invoice-notices.service.ts': 1,
  'policies/policies.service.ts': 4,
  'presence/presence.service.ts': 3,
  'prisma/seed.ts': 1,
  'replacement-cases/drop-after-joining.ts': 2,
  'reports/finance-reports.ts': 3,
  'reports/job-capacity.service.ts': 5,
  'reports/profitability-report.ts': 3,
  'reports/recruiter-comparison.ts': 3,
  'reports/recruiter-workload.ts': 4,
  'reports/report-builder.ts': 6,
  'reports/report-defs.ts': 10,
  'requirements/filled-rule.ts': 1,
  'requirements/requirement-client-options.service.ts': 2,
  'requirements/requirement-covers.service.ts': 1,
  'requirements/requirements.service.ts': 9,
  'requirements/vacancy-inventory.service.ts': 1,
  'scheduled-reports/scheduled-reports.service.ts': 3,
  'shifts/shifts.service.ts': 2,
  'login-windows/login-windows.service.ts': 1,
  'stage-requests/raise-stage-request.ts': 2,
  'submissions/client-tracker-options.service.ts': 6,
  'submissions/joined-notice.ts': 2,
  'submissions/reuse-notice.ts': 1,
  'submissions/submissions.service.ts': 5,
  'subscriptions/subscription-notices.service.ts': 1,
  'support-requests/platform-support.service.ts': 2,
  'support-requests/support-notices.ts': 2,
  'tasks/tasks.service.ts': 5,
  'tax/tax.service.ts': 4,
  'vendor-broadcasts/vendor-broadcasts.service.ts': 1,
  'vendor-document-requests/request-data.ts': 1,
  'vendor-files/vendor-files.service.ts': 2,
  'vendor-onboarding/vendor-onboarding.service.ts': 2,
  'vendor-payouts/payout-liability-notices.ts': 1,
  'vendor-portal/vendor-portal-requirements.service.ts': 1,
  'vendor-portal/vendor-portal-trends.service.ts': 1,
  'vendor-portal/vendor-portal.service.ts': 16,
  'vendor-registration/vendor-registration-links.service.ts': 1,
  'vendor-statement/vendor-statement.service.ts': 1,
  'vendor-tickets/vendor-portal-tickets.service.ts': 2,
  'vendor-visibility/vendor-visibility.service.ts': 1,
  'vendors/vendor-access.ts': 1,
  'vendors/vendor-identity.service.ts': 1,
  'vendors/vendor-agreement-notices.ts': 2,
  'vendors/vendor-agreement.service.ts': 3,
  'vendors/vendor-caps.ts': 1,
  'vendors/vendor-covers.service.ts': 5,
  'vendors/vendor-documents.service.ts': 3,
  'vendors/vendor-performance.service.ts': 1,
  'vendors/vendor-onboarding-notices.ts': 3,
  'vendors/vendor-recruiters.service.ts': 10,
  'vendors/vendor-requirements.service.ts': 1,
  'vendors/vendor-seats.service.ts': 1,
  'vendors/vendor-verification.service.ts': 4,
  'vendors/vendors.service.ts': 14,
};

const CALL =
  /\b(?:prisma|tx|db)\.(?:user|client|vendor|candidate)\.(?:find|update|delete|count|create|upsert|aggregate|group)/g;

/**
 * Raw SQL tagged templates (`tx.$queryRaw`, `$executeRaw`) that read or lock `"users"` directly. The CALL pattern
 * cannot see them, so they are pinned here and classified in the "Raw SQL on users" table of `docs/tenant-audit.md`.
 */
const RAW_USERS: Record<string, number> = {
  'attendance/leaves.service.ts': 2,
  'automation/automation-rules.service.ts': 1,
  'chat/chat.service.ts': 3,
  'employees/employee-deployment-lifecycle.service.ts': 2,
  'employees/employee-identity.service.ts': 1,
  'employees/employees.service.ts': 5,
  'limits/limits.service.ts': 3,
  'payroll/payroll.service.ts': 1,
  'permissions/permissions.service.ts': 1,
  'platform-admins/platform-admins.service.ts': 1,
  'policies/policies.service.ts': 1,
  'reports/job-capacity.service.ts': 1,
  'requirements/requirement-commercial.ts': 1,
  'requirements/requirements.service.ts': 1,
  'shifts/shifts.service.ts': 1,
  'usage-analytics/usage-analytics.service.ts': 3,
};

const RAW =
  /\b(?:prisma|tx|db)\.\$(?:queryRaw|executeRaw)(?:<[^`]*?>)?`[^`]*?(?:FROM|JOIN|UPDATE)\s+"users"/g;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === 'generated' ? [] : sources(path);
    }
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') ? [path] : [];
  });
}

describe('tenant audit ratchet', () => {
  it('has the audited number of raw root reads and writes in every file', () => {
    const src = fileURLToPath(new URL('..', import.meta.url));
    const found: Record<string, number> = {};
    for (const file of sources(src)) {
      const n = readFileSync(file, 'utf8').match(CALL)?.length ?? 0;
      if (n > 0) found[relative(src, file)] = n;
    }
    expect(found).toEqual(AUDITED);
    // It reads every source file, which takes about 5 s on a busy machine: more than the default limit.
  }, 60_000);

  it('has the audited number of raw SQL reads and locks of "users" in every file', () => {
    const src = fileURLToPath(new URL('..', import.meta.url));
    const found: Record<string, number> = {};
    for (const file of sources(src)) {
      const n = readFileSync(file, 'utf8').match(RAW)?.length ?? 0;
      if (n > 0) found[relative(src, file)] = n;
    }
    expect(found).toEqual(RAW_USERS);
  }, 60_000);
});
