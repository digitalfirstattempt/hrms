"use client";

import { EMPLOYER_CONTRIBUTION_READ_ROLES, canManageAppSettings } from "@fa/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { PageHeader } from "@/components/patterns/page-header";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useListParams } from "@/lib/list-params";
import { useCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { BrandingSection } from "./branding-section";
import { CustomFieldsSection } from "./custom-fields-section";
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
import { PrivacySection } from "./privacy-section";
import { DataMigrationSection } from "./data-migration-section";
import { DataRecoverySection } from "./data-recovery-section";
import { PermissionsSection } from "./permissions-section";
import { RetentionSection } from "./retention-section";
import { OnboardingOwnerSection } from "./onboarding-owner-section";
import { PipelineSection } from "./pipeline-section";
import { RejectionReasonsSection } from "./rejection-reasons-section";
import { NotificationSoundSection } from "./notification-sound-section";
import { PasswordSection } from "./password-section";
import { ProfileSection } from "./profile-section";
import { SessionSecuritySection } from "./session-security-section";
import { renamedSectionFromHash, renamedSectionHref, resolveSettingsSection, settingsSectionFromHash, settingsSectionHref, visibleSettingsGroups, type SettingsSectionId } from "./settings-sections";
import { ShiftsSection } from "./shifts-section";
import { TaxSection } from "./tax-section";
import { TwoStepSection } from "./two-step-section";

/** Each section's component, unchanged inside. Which role sees which, the groups and the order are in `settings-sections.ts` (T-2371, D-22371). */
const SECTION_NODES: Record<SettingsSectionId, ReactNode> = {
  profile: <ProfileSection />,
  password: <PasswordSection />,
  "two-step": <TwoStepSection />,
  security: <SessionSecuritySection />,
  "automation-approvals": <AutomationApprovalsSection />,
  "notification-sound": <NotificationSoundSection />,
  company: <CompanySection />,
  branding: <BrandingSection />,
  configuration: <ConfigurationSection />,
  leave: <LeavePolicySection />,
  shifts: <ShiftsSection />,
  "attendance-rules": <AttendanceRulesSection />,
  "pipeline-stages": <PipelineSection />,
  "rejection-reasons": <RejectionReasonsSection />,
  "onboarding-owner": <OnboardingOwnerSection />,
  "custom-fields": <CustomFieldsSection />,
  earnings: <EarningsSection />,
  deductions: <DeductionsSection />,
  exceptions: <DeductionOverridesSection />,
  tax: <TaxSection />,
  contributions: <EmployerContributionsSection />,
  "payroll-cycle": <PayrollCycleSection />,
  permissions: <PermissionsSection />,
  "notification-events": <NotificationEventsSection />,
  "email-log": <NotificationEmailLogSection />,
  retention: <RetentionSection />,
  privacy: <PrivacySection />,
  integrations: <IntegrationsSection />,
  automation: <AutomationSection />,
  recovery: <DataRecoverySection />,
  migration: <DataMigrationSection />,
  elsewhere: <ManagedElsewhereSection />,
};

/**
 * The Settings page: a grouped sub-menu on the left (a Select on phones) and one section at a time, chosen by `?section`
 * (T-2371, D-22371). An old `#settings-<id>` anchor becomes `?section=<id>`. The API enforces the Owner's sections, so this only hides them.
 */
export function SettingsView() {
  const { role } = useCurrentUser();
  const router = useRouter();
  const { get } = useListParams();
  const owner = canManageAppSettings(role);
  const readsCosts = (EMPLOYER_CONTRIBUTION_READ_ROLES as readonly string[]).includes(role);
  const groups = visibleSettingsGroups(role);
  const current = resolveSettingsSection(role, get("section"));

  const renamedSection = renamedSectionHref(get("section"));
  useEffect(() => {
    if (renamedSection) router.replace(renamedSection);
  }, [renamedSection, router]);

  useEffect(() => {
    const openHash = () => {
      const renamed = renamedSectionFromHash(window.location.hash);
      if (renamed) return router.replace(renamed);
      const fromHash = settingsSectionFromHash(window.location.hash);
      if (fromHash) router.replace(settingsSectionHref(fromHash));
    };
    openHash();
    window.addEventListener("hashchange", openHash);
    return () => window.removeEventListener("hashchange", openHash);
  }, [router]);

  return (
    <>
      <PageHeader
        title="Settings"
        description={owner ? "Your own profile and password, then the choices that set how the agency's rules work. A change applies at once and is logged." : readsCosts ? "See your profile, change your password. You can read the agency branding and employer costs but not change them." : "See your profile and change your password."}
      />
      <div className="mb-6 md:hidden">
        <Select value={current.id} onValueChange={(id) => router.push(settingsSectionHref(resolveSettingsSection(role, id).id))}>
          <SelectTrigger className="w-full" aria-label="Settings section">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {groups.map((g) => (
              <SelectGroup key={g.id}>
                <SelectLabel>{g.title}</SelectLabel>
                {g.sections.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.title}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex gap-8">
        <nav aria-label="Settings sections" className="hidden w-56 shrink-0 md:block">
          <div className="sticky top-20 grid gap-5">
            {groups.map((g) => (
              <div key={g.id} className="grid gap-1">
                <p className="px-3 text-xs font-medium text-muted-foreground">{g.title}</p>
                {g.sections.map((s) => (
                  <Link
                    key={s.id}
                    href={settingsSectionHref(s.id)}
                    aria-current={s.id === current.id ? "page" : undefined}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      s.id === current.id && "bg-muted font-medium text-foreground",
                    )}
                  >
                    {s.title}
                  </Link>
                ))}
              </div>
            ))}
          </div>
        </nav>
        <div key={current.id} id={`settings-${current.id}`} className="min-w-0 flex-1">
          {SECTION_NODES[current.id]}
        </div>
      </div>
    </>
  );
}
