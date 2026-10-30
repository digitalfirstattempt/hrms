"use client";

import { canManageAppSettings } from "@fa/shared";
import { ModulePlaceholderBody } from "@/components/patterns/module-placeholder-body";
import { PageHeader } from "@/components/patterns/page-header";
import { useCurrentUser } from "@/lib/session";
import { CompanySection } from "./company-section";
import { ConfigurationSection } from "./configuration-section";
import { DeductionOverridesSection } from "./deduction-overrides-section";
import { DeductionsSection } from "./deductions-section";
import { EarningsSection } from "./earnings-section";
import { EmployerContributionsSection } from "./employer-contributions-section";
import { LeavePolicySection } from "./leave-policy-section";
import { ShiftsSection } from "./shifts-section";

/** The Settings page. Only the Owner has anything on it yet (Configuration); everyone else sees the module's placeholder. */
export function SettingsView() {
  const { role } = useCurrentUser();
  if (!canManageAppSettings(role)) return <ModulePlaceholderBody slug="settings" />;
  return (
    <>
      <PageHeader title="Settings" description="Choose how the agency's rules work. A change applies at once and is logged." />
      <div className="grid gap-6">
        <ConfigurationSection />
        <CompanySection />
        <LeavePolicySection />
        <ShiftsSection />
        <EarningsSection />
        <DeductionsSection />
        <DeductionOverridesSection />
        <EmployerContributionsSection />
      </div>
    </>
  );
}
