"use client";

import { EMPLOYER_CONTRIBUTION_READ_ROLES, canManageAppSettings } from "@fa/shared";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/patterns/page-header";
import { useCurrentUser } from "@/lib/session";
import { BrandingSection } from "./branding-section";
import { CandidateFieldsSection } from "./candidate-fields-section";
import { CompanySection } from "./company-section";
import { ConfigurationSection } from "./configuration-section";
import { DeductionOverridesSection } from "./deduction-overrides-section";
import { DeductionsSection } from "./deductions-section";
import { EarningsSection } from "./earnings-section";
import { EmployerContributionsSection } from "./employer-contributions-section";
import { PayrollCycleSection } from "./payroll-cycle-section";
import { AttendanceRulesSection } from "./attendance-rules-section";
import { AutomationApprovalsSection } from "./automation-approvals-section";
import { AutomationSection } from "./automation-section";
import { IntegrationsSection } from "./integrations-section";
import { LeavePolicySection } from "./leave-policy-section";
import { ManagedElsewhereSection } from "./managed-elsewhere-section";
import { NotificationEmailLogSection } from "./notification-email-log-section";
import { NotificationEventsSection } from "./notification-events-section";
import { NotificationPreferencesSection } from "./notification-preferences-section";
import { PrivacySection } from "./privacy-section";
import { DataMigrationSection } from "./data-migration-section";
import { DataRecoverySection } from "./data-recovery-section";
import { PermissionsSection } from "./permissions-section";
import { RetentionSection } from "./retention-section";
import { OnboardingOwnerSection } from "./onboarding-owner-section";
import { PipelineSection } from "./pipeline-section";
import { RejectionReasonsSection } from "./rejection-reasons-section";
import { PasswordSection } from "./password-section";
import { ProfileSection } from "./profile-section";
import { SessionSecuritySection } from "./session-security-section";
import { ShiftsSection } from "./shifts-section";
import { TaxSection } from "./tax-section";
import { TwoStepSection } from "./two-step-section";

type Section = { id: string; label: string; node: ReactNode };

/** What every signed-in person has (T-787, T-788): who they are, their own password and which bell kinds they get. */
const PERSONAL_SECTIONS: readonly Section[] = [
  { id: "profile", label: "Your profile", node: <ProfileSection /> },
  { id: "password", label: "Change password", node: <PasswordSection /> },
  { id: "two-step", label: "Two-step verification", node: <TwoStepSection /> },
  { id: "security", label: "Devices and sign-ins", node: <SessionSecuritySection /> },
  { id: "notifications", label: "Notifications", node: <NotificationPreferencesSection /> },
  { id: "automation-approvals", label: "Approvals for you", node: <AutomationApprovalsSection /> },
];

/** The Owner's sections in the order the Owner meets them: the company, then working time, then pay, then the rules, then the links. */
const OWNER_SECTIONS: readonly Section[] = [
  { id: "company", label: "Company details", node: <CompanySection /> },
  { id: "branding", label: "Agency branding", node: <BrandingSection /> },
  { id: "leave", label: "Leave policy", node: <LeavePolicySection /> },
  { id: "shifts", label: "Shifts", node: <ShiftsSection /> },
  { id: "attendance-rules", label: "Attendance rules", node: <AttendanceRulesSection /> },
  { id: "pipeline-stages", label: "Pipeline stages", node: <PipelineSection /> },
  { id: "rejection-reasons", label: "Rejection reasons", node: <RejectionReasonsSection /> },
  { id: "onboarding-owner", label: "Onboarding owner", node: <OnboardingOwnerSection /> },
  { id: "candidate-fields", label: "Candidate fields", node: <CandidateFieldsSection /> },
  { id: "earnings", label: "Payroll earnings", node: <EarningsSection /> },
  { id: "deductions", label: "Payroll deductions", node: <DeductionsSection /> },
  { id: "exceptions", label: "Deduction exceptions", node: <DeductionOverridesSection /> },
  { id: "tax", label: "TDS on salary", node: <TaxSection /> },
  { id: "contributions", label: "Employer contributions", node: <EmployerContributionsSection /> },
  { id: "payroll-cycle", label: "Payroll cycle", node: <PayrollCycleSection /> },
  { id: "configuration", label: "Configuration", node: <ConfigurationSection /> },
  { id: "permissions", label: "Permissions", node: <PermissionsSection /> },
  { id: "notification-events", label: "Notification events", node: <NotificationEventsSection /> },
  { id: "email-log", label: "Email send log", node: <NotificationEmailLogSection /> },
  { id: "retention", label: "Data retention", node: <RetentionSection /> },
  { id: "privacy", label: "Candidate privacy", node: <PrivacySection /> },
  { id: "integrations", label: "Integrations and webhooks", node: <IntegrationsSection /> },
  { id: "automation", label: "Workflow automation", node: <AutomationSection /> },
  { id: "recovery", label: "Data export and recovery", node: <DataRecoverySection /> },
  { id: "migration", label: "Data migration", node: <DataMigrationSection /> },
  { id: "elsewhere", label: "Managed elsewhere", node: <ManagedElsewhereSection /> },
];

/** What Accounts reads without changing (T-900, D-357; T-1532): the agency branding and the employer costs, with their dated versions and the preview. */
const ACCOUNTS_SECTIONS: readonly Section[] = [
  { id: "branding", label: "Agency branding", node: <BrandingSection /> },
  { id: "contributions", label: "Employer contributions", node: <EmployerContributionsSection /> },
  { id: "payroll-cycle", label: "Payroll cycle", node: <PayrollCycleSection /> },
];

/** The Settings page. Everyone gets their profile and password first; the Owner's agency settings follow. The API enforces the Owner's, so this only hides them. */
export function SettingsView() {
  const { role } = useCurrentUser();
  const owner = canManageAppSettings(role);
  const readsCosts = (EMPLOYER_CONTRIBUTION_READ_ROLES as readonly string[]).includes(role);
  const sections = owner ? [...PERSONAL_SECTIONS, ...OWNER_SECTIONS] : readsCosts ? [...PERSONAL_SECTIONS, ...ACCOUNTS_SECTIONS] : PERSONAL_SECTIONS;
  return (
    <>
      <PageHeader
        title="Settings"
        description={owner ? "Your own profile, password and notifications, then the choices that set how the agency's rules work. A change applies at once and is logged." : readsCosts ? "See your profile, change your password and choose your notifications. You can read the agency branding and employer costs but not change them." : "See your profile, change your password and choose your notifications."}
      />
      <nav aria-label="On this page" className="mb-6 flex flex-wrap gap-2">
        {sections.map(({ id, label }) => (
          <a
            key={id}
            href={`#settings-${id}`}
            className="rounded-full border bg-card px-3 py-1 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {label}
          </a>
        ))}
      </nav>
      <div className="grid gap-8">
        {sections.map(({ id, node }) => (
          <div key={id} id={`settings-${id}`} className="min-w-0 scroll-mt-20">
            {node}
          </div>
        ))}
      </div>
    </>
  );
}
