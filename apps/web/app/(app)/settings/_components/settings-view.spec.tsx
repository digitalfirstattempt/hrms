// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "./settings-view";

const mocks = vi.hoisted(() => ({ user: { id: "me", role: "BOSS" } }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => mocks.user }));
vi.mock("./branding-section", () => ({ BrandingSection: () => <p>stub BrandingSection</p> }));
vi.mock("./candidate-fields-section", () => ({ CandidateFieldsSection: () => <p>stub CandidateFieldsSection</p> }));
vi.mock("./company-section", () => ({ CompanySection: () => <p>stub CompanySection</p> }));
vi.mock("./configuration-section", () => ({ ConfigurationSection: () => <p>stub ConfigurationSection</p> }));
vi.mock("./deduction-overrides-section", () => ({ DeductionOverridesSection: () => <p>stub DeductionOverridesSection</p> }));
vi.mock("./deductions-section", () => ({ DeductionsSection: () => <p>stub DeductionsSection</p> }));
vi.mock("./earnings-section", () => ({ EarningsSection: () => <p>stub EarningsSection</p> }));
vi.mock("./employer-contributions-section", () => ({ EmployerContributionsSection: () => <p>stub EmployerContributionsSection</p> }));
vi.mock("./automation-approvals-section", () => ({ AutomationApprovalsSection: () => <p>stub AutomationApprovalsSection</p> }));
vi.mock("./automation-section", () => ({ AutomationSection: () => <p>stub AutomationSection</p> }));
vi.mock("./integrations-section", () => ({ IntegrationsSection: () => <p>stub IntegrationsSection</p> }));
vi.mock("./leave-policy-section", () => ({ LeavePolicySection: () => <p>stub LeavePolicySection</p> }));
vi.mock("./managed-elsewhere-section", () => ({ ManagedElsewhereSection: () => <p>stub ManagedElsewhereSection</p> }));
vi.mock("./notification-preferences-section", () => ({ NotificationPreferencesSection: () => <p>stub NotificationPreferencesSection</p> }));
vi.mock("./privacy-section", () => ({ PrivacySection: () => <p>stub PrivacySection</p> }));
vi.mock("./data-migration-section", () => ({ DataMigrationSection: () => <p>stub DataMigrationSection</p> }));
vi.mock("./data-recovery-section", () => ({ DataRecoverySection: () => <p>stub DataRecoverySection</p> }));
vi.mock("./permissions-section", () => ({ PermissionsSection: () => <p>stub PermissionsSection</p> }));
vi.mock("./retention-section", () => ({ RetentionSection: () => <p>stub RetentionSection</p> }));
vi.mock("./pipeline-section", () => ({ PipelineSection: () => <p>stub PipelineSection</p> }));
vi.mock("./rejection-reasons-section", () => ({ RejectionReasonsSection: () => <p>stub RejectionReasonsSection</p> }));
vi.mock("./password-section", () => ({ PasswordSection: () => <p>stub PasswordSection</p> }));
vi.mock("./profile-section", () => ({ ProfileSection: () => <p>stub ProfileSection</p> }));
vi.mock("./session-security-section", () => ({ SessionSecuritySection: () => <p>stub SessionSecuritySection</p> }));
vi.mock("./shifts-section", () => ({ ShiftsSection: () => <p>stub ShiftsSection</p> }));
vi.mock("./tax-section", () => ({ TaxSection: () => <p>stub TaxSection</p> }));
vi.mock("./two-step-section", () => ({ TwoStepSection: () => <p>stub TwoStepSection</p> }));

beforeEach(() => {
  mocks.user = { id: "me", role: "BOSS" };
});
afterEach(cleanup);

describe("SettingsView", () => {
  it("gives the Owner the personal sections and every agency section, with a jump link for each", () => {
    render(<SettingsView />);
    const nav = screen.getByRole("navigation", { name: "On this page" });
    expect(within(nav).getAllByRole("link")).toHaveLength(27);
    expect(screen.getByText("stub TaxSection")).toBeTruthy();
    expect(screen.getByText(/the choices that set how the agency's rules work/)).toBeTruthy();
    expect(document.getElementById("settings-tax")).toBeTruthy();
  });

  it("gives Accounts the personal sections plus branding and employer costs, with read-only wording", () => {
    mocks.user = { id: "me", role: "ACCOUNTS" };
    render(<SettingsView />);
    const links = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(expect.arrayContaining(["Agency branding", "Employer contributions"]));
    expect(links).toHaveLength(8);
    expect(screen.queryByText("stub TaxSection")).toBeNull();
    expect(screen.getByText(/You can read the agency branding and employer costs but not change them/)).toBeTruthy();
  });

  it("gives every other role only the personal sections", () => {
    mocks.user = { id: "me", role: "RECRUITER" };
    render(<SettingsView />);
    expect(within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link")).toHaveLength(6);
    expect(screen.getByText("See your profile, change your password and choose your notifications.")).toBeTruthy();
    expect(screen.queryByText("stub ShiftsSection")).toBeNull();
  });
});
