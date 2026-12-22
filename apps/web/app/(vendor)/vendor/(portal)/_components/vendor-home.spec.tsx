// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VendorHome } from "./vendor-home";

type Loaded<T> = { data: T | undefined; isPending: boolean; error: Error | null };
const loaded = <T,>(data: T | undefined, error: Error | null = null): Loaded<T> => ({ data, isPending: data === undefined && !error, error });

const submission = (id: string, name: string, stage: string | null) => ({ id, name, stage, stageLabel: stage ? "Screening" : null, submittedAt: "2026-11-01T18:45:00.000Z" });
const job = (id: string, title: string, clientName: string | null) => ({ id, title, clientName, location: "Pune" });

const mocks = vi.hoisted(() => ({
  isMain: true,
  submissions: undefined as unknown,
  payouts: undefined as unknown,
  earnings: undefined as unknown,
  jobs: undefined as unknown,
  useSubmissions: vi.fn(),
  usePortalPayouts: vi.fn(),
  usePortalPayoutEarnings: vi.fn(),
  useAssignedRequirements: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/vendor-session", () => ({ useCurrentVendor: () => ({ agencyName: "Kumar Staffing", name: "Deepa Agency", isMain: mocks.isMain }) }));
vi.mock("./verification-summary", () => ({ VerificationSummary: () => <p>verification summary</p> }));
vi.mock("./my-notifications", () => ({ MyNotifications: () => <p>latest notices</p> }));
vi.mock("./my-turnaround", () => ({ MyTurnaround: () => <p>turnaround</p> }));
vi.mock("./queries", () => ({
  useSubmissions: mocks.useSubmissions,
  usePortalPayouts: mocks.usePortalPayouts,
  usePortalPayoutEarnings: mocks.usePortalPayoutEarnings,
  useAssignedRequirements: mocks.useAssignedRequirements,
}));

const kpi = (label: string) => screen.getByText(label).closest("a") as HTMLAnchorElement;

beforeEach(() => {
  mocks.isMain = true;
  mocks.submissions = loaded({
    items: [submission("c1", "Deepa", "SCREENING"), submission("c2", "Deepa K", null)],
    total: 2,
    page: 1,
    pageSize: 5,
    counts: { total: 12, selected: 4, joined: 3 },
  });
  mocks.payouts = loaded({ items: [], total: 0, page: 1, pageSize: 1, totals: { dueCount: 2, duePaise: 5_000_000, paidCount: 1, paidPaise: 2_500_000, nextDueOn: null } });
  mocks.earnings = loaded({ expectedPaise: 0, receivedPaise: 2_500_000, duePaise: 3_000_000, overduePaise: 2_000_000, heldPaise: 0, adjustedPaise: 0, asOf: "2026-12-13" });
  mocks.jobs = loaded({ items: [job("r1", "Cook", "Deepa Textiles"), job("r2", "Driver", null)], total: 2, page: 1, pageSize: 5 });
  mocks.useSubmissions.mockReset().mockImplementation(() => mocks.submissions);
  mocks.usePortalPayouts.mockReset().mockImplementation(() => mocks.payouts);
  mocks.usePortalPayoutEarnings.mockReset().mockImplementation(() => mocks.earnings);
  mocks.useAssignedRequirements.mockReset().mockImplementation(() => mocks.jobs);
});
afterEach(cleanup);

describe("VendorHome dashboard (T-2372, T-2375, spec PT-15)", () => {
  it("shows the main login the welcome, KPIs, notices, verification and turnaround", () => {
    render(<VendorHome />);
    expect(screen.getByRole("heading", { name: "Welcome back, Deepa Agency!" })).toBeTruthy();
    expect(screen.getByText("verification summary")).toBeTruthy();
    expect(screen.getByText("latest notices")).toBeTruthy();
    expect(screen.getByText("turnaround")).toBeTruthy();
  });

  it("prints the API's numbers on the five KPI cards, each linked to its page", () => {
    render(<VendorHome />);
    const strip = screen.getByRole("group", { name: "Your numbers" });
    expect(within(strip).getAllByRole("link")).toHaveLength(5);
    expect(kpi("Submissions").textContent).toContain("12");
    expect(kpi("Selected or joined now").textContent).toContain("4");
    expect(kpi("Joined now").textContent).toContain("3");
    expect(kpi("Payouts due").textContent).toContain("₹50,000");
    expect(kpi("Payouts paid").textContent).toContain("₹25,000");
    expect(kpi("Submissions").getAttribute("href")).toBe("/vendor/submissions");
    expect(kpi("Payouts due").getAttribute("href")).toBe("/vendor/payouts");
  });

  it("asks for one small page of submissions, jobs and payouts", () => {
    render(<VendorHome />);
    expect(mocks.useSubmissions).toHaveBeenCalledWith({ page: 1, pageSize: 5 });
    expect(mocks.useAssignedRequirements).toHaveBeenCalledWith({ page: 1, pageSize: 5 });
    expect(mocks.usePortalPayouts).toHaveBeenCalledWith({ page: 1, pageSize: 1 }, true);
  });

  it("shows a recruiter seat no payout card, notices or verification, and does not ask for payouts", () => {
    mocks.isMain = false;
    render(<VendorHome />);
    expect(screen.getByRole("heading", { name: "Welcome back, Deepa Agency!" })).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Your numbers" })).getAllByRole("link")).toHaveLength(3);
    expect(screen.queryByText("Payouts due")).toBeNull();
    expect(screen.queryByText("Payouts paid")).toBeNull();
    expect(screen.queryByText("verification summary")).toBeNull();
    expect(screen.queryByText("latest notices")).toBeNull();
    expect(screen.getByText("turnaround")).toBeTruthy();
    // The query is switched off for a seat: the API would answer 403.
    expect(mocks.usePortalPayouts).toHaveBeenCalledWith({ page: 1, pageSize: 1 }, false);
    expect(mocks.usePortalPayoutEarnings).toHaveBeenCalledWith(false);
  });

  it("explains every empty KPI card", () => {
    mocks.submissions = loaded({ items: [], total: 0, page: 1, pageSize: 5, counts: { total: 0, selected: 0, joined: 0 } });
    mocks.payouts = loaded({ items: [], total: 0, page: 1, pageSize: 1, totals: { dueCount: 0, duePaise: 0, paidCount: 0, paidPaise: 0, nextDueOn: null } });
    mocks.earnings = loaded({ expectedPaise: 0, receivedPaise: 0, duePaise: 0, overduePaise: 0, heldPaise: 0, adjustedPaise: 0, asOf: "2026-12-13" });
    render(<VendorHome />);
    expect(kpi("Submissions").textContent).toContain("Candidates you submit are counted here.");
    expect(kpi("Payouts due").textContent).toContain("Nothing is due yet.");
    expect(kpi("Payouts paid").textContent).toContain("Payments made to you show here.");
  });

  it("shows no number while the counts load, and a note when they fail", () => {
    mocks.submissions = loaded(undefined);
    const { unmount } = render(<VendorHome />);
    expect(kpi("Submissions").textContent).toBe("Submissions");
    unmount();
    mocks.submissions = loaded(undefined, new Error("down"));
    render(<VendorHome />);
    expect(kpi("Submissions").textContent).toContain("Couldn’t load this number.");
    // The payout cards have their own source and still show.
    expect(kpi("Payouts due").textContent).toContain("₹50,000");
  });
});

describe("VendorHome featured jobs", () => {
  it("lists each job with its client as an outsider sees it and one Submit candidate link", () => {
    render(<VendorHome />);
    expect(screen.getByText("Deepa Textiles · Pune")).toBeTruthy();
    expect(screen.getByText("Confidential Client · Pune")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Submit a candidate for Cook" }).getAttribute("href")).toBe("/vendor/submit?job=r1");
    expect(screen.getByRole("link", { name: "Submit a candidate for Driver" }).getAttribute("href")).toBe("/vendor/submit?job=r2");
    expect(screen.getByRole("link", { name: "View all jobs" }).getAttribute("href")).toBe("/vendor/jobs");
  });

  it("says what will appear when no job is shared", () => {
    mocks.jobs = loaded({ items: [], total: 0, page: 1, pageSize: 5 });
    render(<VendorHome />);
    expect(screen.getByText("No jobs shared yet")).toBeTruthy();
  });
});

describe("VendorHome recent updates", () => {
  it("links each latest submission to its status timeline, with its stage", () => {
    render(<VendorHome />);
    expect(screen.getByRole("link", { name: "Open the status timeline of Deepa" }).getAttribute("href")).toBe("/vendor/submissions?open=c1");
    // T-2396: a candidate in no pipeline is saved, not put forward; nothing proves "Submitted".
    const saved = screen.getByRole("link", { name: "Open the status timeline of Deepa K" }).textContent;
    expect(saved).toContain("Not put forward");
    expect(saved).toContain("Saved 2 Nov 2026");
    expect(saved).not.toContain("Submitted");
    expect(screen.getByRole("link", { name: "Open the status timeline of Deepa" }).textContent).toContain("Screening");
    expect(screen.getByRole("link", { name: "Open the status timeline of Deepa" }).textContent).toContain("Submitted 2 Nov 2026");
    expect(screen.getByRole("link", { name: "View all submissions" }).getAttribute("href")).toBe("/vendor/submissions");
  });

  it("says what will appear when nothing was submitted", () => {
    mocks.submissions = loaded({ items: [], total: 0, page: 1, pageSize: 5, counts: { total: 0, selected: 0, joined: 0 } });
    render(<VendorHome />);
    expect(screen.getByText("No submissions yet")).toBeTruthy();
  });
});
