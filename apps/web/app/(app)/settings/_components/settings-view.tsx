"use client";

import { canManageAppSettings } from "@fa/shared";
import type { ReactNode } from "react";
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
import { ManagedElsewhereSection } from "./managed-elsewhere-section";
import { ShiftsSection } from "./shifts-section";

/** The sections in the order the Owner meets them: the company, then working time, then pay, then the rules, then the links. */
const SECTIONS: readonly { id: string; label: string; node: ReactNode }[] = [
  { id: "company", label: "Company details", node: <CompanySection /> },
  { id: "leave", label: "Leave policy", node: <LeavePolicySection /> },
  { id: "shifts", label: "Shifts", node: <ShiftsSection /> },
  { id: "earnings", label: "Payroll earnings", node: <EarningsSection /> },
  { id: "deductions", label: "Payroll deductions", node: <DeductionsSection /> },
  { id: "exceptions", label: "Deduction exceptions", node: <DeductionOverridesSection /> },
  { id: "contributions", label: "Employer contributions", node: <EmployerContributionsSection /> },
  { id: "configuration", label: "Configuration", node: <ConfigurationSection /> },
  { id: "elsewhere", label: "Managed elsewhere", node: <ManagedElsewhereSection /> },
];

/** The Settings page. Only the Owner has anything on it yet; everyone else sees the module's placeholder (T-787 gives them a profile). */
export function SettingsView() {
  const { role } = useCurrentUser();
  if (!canManageAppSettings(role)) return <ModulePlaceholderBody slug="settings" />;
  return (
    <>
      <PageHeader title="Settings" description="Choose how the agency's rules work. A change applies at once and is logged." />
      <nav aria-label="On this page" className="mb-6 flex flex-wrap gap-2">
        {SECTIONS.map(({ id, label }) => (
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
        {SECTIONS.map(({ id, node }) => (
          <div key={id} id={`settings-${id}`} className="scroll-mt-20">
            {node}
          </div>
        ))}
      </div>
    </>
  );
}
