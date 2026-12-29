// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeesView } from "@/app/(app)/employees/_components/employees-view";
import { ExpensesView } from "@/app/(app)/expenses/_components/expenses-view";
import { FeedbackView } from "@/app/(app)/feedback/_components/feedback-view";
import { AnnouncementsView } from "@/app/(app)/announcements/_components/announcements-view";
import { IncentivesView } from "@/app/(app)/incentives/_components/incentives-view";
import { BillingDisputesView } from "@/app/(app)/invoices/_components/billing-disputes-view";
import { DepositsView } from "@/app/(app)/invoices/_components/deposits-view";
import { InvoiceNotesView } from "@/app/(app)/invoices/_components/invoice-notes-view";
import { WriteOffsView } from "@/app/(app)/invoices/_components/write-offs-view";
import { PaymentsView } from "@/app/(app)/payments/_components/payments-view";
import { PerformanceView } from "@/app/(app)/performance/_components/performance-view";
import { PoliciesView } from "@/app/(app)/policies/_components/policies-view";
import { TimesheetsView } from "@/app/(app)/timesheets/_components/timesheets-view";
import { BroadcastsView } from "@/app/(app)/vendors/_components/broadcasts-view";
import { RegistrationLinksView } from "@/app/(app)/vendors/_components/registration-links-view";
import { StatementView } from "@/app/(app)/vendors/_components/statement-view";
import { LeadsView } from "@/app/(app)/leads/_components/leads-view";
import { TasksView } from "@/app/(app)/tasks/_components/tasks-view";
import { SettingsView } from "@/app/(app)/settings/_components/settings-view";
import { RenewalsView } from "@/app/(app)/clients/_components/renewals-view";
import { VendorsView } from "@/app/(app)/vendors/_components/vendors-view";

const mocks = vi.hoisted(() => ({ blocked: [] as string[], role: "MANAGER", search: "", get: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/x",
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", name: "Deepa", role: mocks.role }) }));
vi.mock("@/lib/permissions", () => ({ useCan: (m: string, a: string) => !mocks.blocked.includes(`${m}.${a}`) }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/lib/api/client", () => ({ api: { GET: mocks.get } }));

beforeEach(() => {
  installDomPolyfills();
  mocks.blocked = [];
  mocks.role = "MANAGER";
  mocks.search = "";
  mocks.get.mockClear();
  mocks.get.mockImplementation((path: string) =>
    Promise.resolve({ data: path.includes("tree") ? [] : { items: [], total: 0, page: 1, pageSize: 20, totalAmountPaise: 0 }, response: { ok: true, status: 200 } }),
  );
});
afterEach(cleanup);

const show = (view: ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{view}</QueryClientProvider>);
const controls = (name: string) => [...screen.queryAllByRole("button", { name }), ...screen.queryAllByRole("link", { name })];

/** A person whose "create" the Owner blocked sees no button for it (T-2136); the API refuses the call either way. */
describe("add buttons follow the person's permissions", () => {
  it.each([
    ["tasks.create", <TasksView key="t" />, ["Add task"]],
    ["leads.create", <LeadsView key="l" />, ["Add lead", "Import CSV"]],
    ["expenses.create", <ExpensesView key="e" />, ["Log expense"]],
    ["employees.create", <EmployeesView key="p" />, ["Add employee"]],
    ["vendors.create", <VendorsView key="v" />, ["Add vendor", "Drafts"]],
  ])("%s", async (action, view, names) => {
    show(view);
    for (const name of names) expect(controls(name).length, name).toBeGreaterThan(0);
    cleanup();
    mocks.blocked = [action];
    show(view);
    for (const name of names) expect(controls(name), name).toHaveLength(0);
  });
});

/** The same for the modules moved in T-2135. The role is one that holds the action by default. */
describe("buttons of the T-2135 modules follow the person's permissions", () => {
  it.each([
    ["announcements.create", "MANAGER", "", <AnnouncementsView key="a" />, "Post announcement"],
    ["policies.create", "MANAGER", "", <PoliciesView key="p" />, "Publish policy"],
    ["feedback.create", "RECRUITER", "", <FeedbackView key="f" />, "Send today's feedback"],
    ["meetings.create", "MANAGER", "view=meetings", <TasksView key="m" />, "Schedule meeting"],
    ["timesheets.create", "MANAGER", "", <TimesheetsView key="t" />, "New timesheet"],
    ["rewards.create", "MANAGER", "", <PerformanceView key="r" />, "Give reward"],
    ["incentives.edit", "MANAGER", "", <IncentivesView key="i" />, "Check for new"],
    ["incentive_rules.create", "MANAGER", "tab=rules", <IncentivesView key="ir" />, "Add rule"],
    ["billing_disputes.create", "ACCOUNTS", "", <BillingDisputesView key="b" />, "Record dispute"],
    ["write_offs.create", "ACCOUNTS", "", <WriteOffsView key="w" />, "Request write-off"],
    ["invoice_notes.create", "ACCOUNTS", "", <InvoiceNotesView key="n" />, "Raise note"],
    ["client_deposits.create", "ACCOUNTS", "", <DepositsView key="d" />, "Add deposit"],
    ["receipts.create", "ACCOUNTS", "tab=receipts", <PaymentsView key="pr" />, "Record receipt"],
    ["vendor_broadcasts.create", "MANAGER", "", <BroadcastsView key="vb" />, "New broadcast"],
    ["vendor_registration_links.create", "MANAGER", "", <RegistrationLinksView key="vl" />, "New link"],
    ["vendor_statement.export", "ACCOUNTS", "", <StatementView key="vs" />, "Export CSV"],
  ])("%s", async (action, role, search, view, name) => {
    mocks.role = role;
    mocks.search = search;
    const shown = () => screen.queryAllByRole("button", { name: new RegExp(name, "i") });
    show(view);
    await waitFor(() => expect(shown().length).toBeGreaterThan(0));
    cleanup();
    mocks.blocked = [action];
    show(view);
    // The page itself is there; only the button is gone.
    expect(screen.getAllByRole("heading").length).toBeGreaterThan(0);
    expect(shown()).toHaveLength(0);
  });
});

/** The view tabs follow the person's `view` permissions (T-2135): a hidden tab's URL opens the first tab that is left. */
describe("view tabs follow the person's permissions", () => {
  const tabs = (list?: string) => {
    const root = list ? screen.getByRole("tablist", { name: list }) : screen.getAllByRole("tablist")[0]!;
    return [...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent);
  };
  const selected = () => screen.getAllByRole("tab", { selected: true })[0]?.textContent;
  const paths = () => mocks.get.mock.calls.map(([path]) => path as string);

  it.each([
    ["payments: all", [], "ACCOUNTS", "", <PaymentsView key="1" />, ["Payments", "Receipts", "Outstanding", "Vendor payments", "Payout forecast"], "Payments", null],
    ["payments: receipts", ["receipts.view"], "ACCOUNTS", "tab=receipts", <PaymentsView key="2" />, ["Payments", "Outstanding", "Vendor payments", "Payout forecast"], "Payments", "/receipts"],
    ["payments: vendor payouts", ["vendor_payouts.view"], "ACCOUNTS", "tab=forecast", <PaymentsView key="3" />, ["Payments", "Receipts", "Outstanding"], "Payments", "/vendor-payouts/forecast"],
    ["payments: outstanding", ["invoices.view"], "ACCOUNTS", "tab=outstanding", <PaymentsView key="4" />, ["Payments", "Receipts", "Vendor payments", "Payout forecast"], "Payments", "/invoices"],
    ["payments: the first tab", ["payments.view"], "ACCOUNTS", "", <PaymentsView key="5" />, ["Receipts", "Outstanding", "Vendor payments", "Payout forecast"], "Receipts", "/payments"],
    ["performance: all", [], "MANAGER", "tab=teams", <PerformanceView key="6" />, ["Leaderboard", "Teams", "Rewards"], "Teams", null],
    ["performance: team", ["performance.view"], "MANAGER", "", <PerformanceView key="7" />, ["Rewards"], "Rewards", "/performance/leaderboard"],
    ["performance: rewards", ["rewards.view"], "MANAGER", "tab=rewards", <PerformanceView key="8" />, ["Leaderboard", "Teams"], "Leaderboard", "/performance/rewards"],
    ["tasks: all", [], "MANAGER", "view=meetings", <TasksView key="9" />, ["Tasks", "Meetings"], "Meetings", null],
    ["tasks: meetings", ["meetings.view"], "MANAGER", "view=meetings", <TasksView key="10" />, ["Tasks"], "Tasks", "/meetings"],
    ["tasks: tasks", ["tasks.view"], "MANAGER", "", <TasksView key="11" />, ["Meetings"], "Meetings", "/tasks"],
    ["renewals: all", [], "MANAGER", "tab=escalations", <RenewalsView key="12" />, ["Agreements", "Rate escalations"], "Rate escalations", null],
    ["renewals: agreements", ["client_agreements.view"], "MANAGER", "", <RenewalsView key="13" />, ["Rate escalations"], "Rate escalations", "/agreement-renewals"],
    ["renewals: escalations", ["client_rate_escalations.view"], "MANAGER", "tab=escalations", <RenewalsView key="14" />, ["Agreements"], "Agreements", "/rate-escalations"],
  ])("%s", async (_name, blocked, role, search, view, labels, current, refused) => {
    mocks.blocked = [...blocked];
    mocks.role = role;
    mocks.search = search;
    show(view);
    expect(tabs()).toEqual(labels);
    expect(selected()).toBe(current);
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    // The list of a hidden tab is never asked for, so no 403.
    if (refused) expect(paths()).not.toContain(refused);
  });

  it.each([
    ["payments", ["payments.view", "receipts.view", "invoices.view", "vendor_payouts.view"], "ACCOUNTS", <PaymentsView key="1" />],
    ["performance", ["performance.view", "rewards.view"], "MANAGER", <PerformanceView key="2" />],
    ["tasks", ["tasks.view", "meetings.view"], "MANAGER", <TasksView key="3" />],
    ["renewals", ["client_agreements.view", "client_rate_escalations.view"], "MANAGER", <RenewalsView key="4" />],
  ])("%s: says No access when no tab is left", (_name, blocked, role, view) => {
    mocks.blocked = [...blocked];
    mocks.role = role;
    show(view);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
  });

  it("hides a Recruiter's own rewards when rewards are blocked", () => {
    mocks.role = "RECRUITER";
    show(<PerformanceView />);
    expect(screen.getByRole("heading", { name: "Your rewards" })).toBeTruthy();
    cleanup();
    mocks.blocked = ["rewards.view"];
    show(<PerformanceView />);
    expect(screen.queryByRole("heading", { name: "Your rewards" })).toBeNull();
  });
});

describe("the leaderboard's Activity button (T-2135)", () => {
  const person = {
    rank: 1, userId: "r1", name: "Deepa", reportsTo: null, submissions: 0, joinings: 0, interviews: 0, selections: 0, score: 0, badges: [],
    submissionsTarget: 0, joiningsTarget: 0, todaySubmissions: 0, todayJoinings: 0, dailySubmissionsTarget: 0, dailyJoiningsTarget: 0,
    activity: { calls: 0, lineups: 0, interviews: 0, selections: 0 },
  };

  it("daily_counts.view", async () => {
    mocks.get.mockImplementation(() =>
      Promise.resolve({ data: { items: [person], total: 1, page: 1, pageSize: 20, points: { submission: 1, interview: 2, selection: 5, joining: 10 } }, response: { ok: true, status: 200 } }),
    );
    show(<PerformanceView />);
    expect(await screen.findByRole("button", { name: "Calls and activity of Deepa" })).toBeTruthy();
    cleanup();
    mocks.blocked = ["daily_counts.view"];
    show(<PerformanceView />);
    expect(await screen.findByText("Deepa")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Calls and activity of Deepa" })).toBeNull();
  });
});

describe("the payroll sections of Settings (T-2135)", () => {
  it("payroll_settings.view", () => {
    mocks.role = "ACCOUNTS";
    show(<SettingsView />);
    expect(controls("Employer contributions")).toHaveLength(1);
    expect(controls("Payroll cycle")).toHaveLength(1);
    expect(screen.getByText(/agency branding and employer costs/)).toBeTruthy();
    cleanup();
    mocks.blocked = ["payroll_settings.view"];
    mocks.search = "section=payroll-cycle";
    show(<SettingsView />);
    expect(controls("Employer contributions")).toHaveLength(0);
    expect(controls("Payroll cycle")).toHaveLength(0);
    expect(controls("Company details")).toHaveLength(1);
    expect(screen.queryByText(/employer costs/)).toBeNull();
    expect(screen.getByRole("link", { name: "Your profile" }).getAttribute("aria-current")).toBe("page");
  });

  it("says only the profile line to a role that reads no company section", () => {
    show(<SettingsView />);
    expect(screen.getByText("See your profile and change your password.")).toBeTruthy();
  });
});
