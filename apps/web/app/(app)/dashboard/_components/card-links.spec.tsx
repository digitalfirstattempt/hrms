// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HiringProgress } from "./hiring-progress";
import { InterviewStatusChart } from "./interview-status-chart";
import { PendingPayments } from "./pending-payments";
import { TimelinesCompleted } from "./timelines-completed";
import { TodaysInterviews } from "./todays-interviews";
import { TodaysTasks } from "./todays-tasks";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/permissions", () => ({ useCan: () => true }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "BOSS" }) }));
const hooks = vi.hoisted(() => ({
  useDashboard: vi.fn(),
  useInterviews: vi.fn(),
  usePendingInvoices: vi.fn(),
  useBillableJoinings: vi.fn(),
  useTodaysTasks: vi.fn(),
  useClientProgress: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => `Our ${stage}` }));
vi.mock("./queries", () => ({ useDashboard: hooks.useDashboard }));
vi.mock("@/lib/interviews", () => ({ useInterviews: hooks.useInterviews }));
vi.mock("./manager-queries", () => hooks);

const href = (name: string | RegExp) => screen.getByRole("link", { name }).getAttribute("href");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T06:00:00.000Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Each card's link opens the list its rows and number come from (D-22395, T-2507). */
describe("dashboard card links", () => {
  it("opens the donut's whole day and each segment without the attendance phase", () => {
    hooks.useDashboard.mockReturnValue({
      isPending: false,
      data: { interviewOutcomes: [{ outcome: "SCHEDULED", count: 2 }, { outcome: "COMPLETED", count: 1 }, { outcome: "NO_SHOW", count: 0 }, { outcome: "SELECTED", count: 3 }] },
    });
    render(<InterviewStatusChart />);
    expect(href(/View all/)).toBe("/interviews?when=TODAY&outcome=ALL");
    expect(href(/^Candidate selected/)).toBe("/interviews?when=TODAY&outcome=SELECTED");
  });

  it("says what Candidate selected means, by the agency's stage names (T-2508)", () => {
    hooks.useDashboard.mockReturnValue({ isPending: false, data: { interviewOutcomes: [{ outcome: "SELECTED", count: 3 }] } });
    render(<InterviewStatusChart />);
    expect(screen.getByText(/the candidate is now at Our SELECTED or Our JOINED/)).toBeTruthy();
  });

  it("reads today's schedule with the same filter as its link, so a cancelled round is in neither", () => {
    hooks.useInterviews.mockReturnValue({ data: { items: [], total: 0 }, isPending: false, error: null });
    render(<TodaysInterviews />);
    expect(hooks.useInterviews).toHaveBeenCalledWith("TODAY", 1, 5, true, { outcome: "ALL" });
    expect(href(/View all/)).toBe("/interviews?when=TODAY&outcome=ALL");
  });

  it("opens the invoices that still owe money, not every invoice", () => {
    hooks.usePendingInvoices.mockReturnValue({ data: { items: [], total: 0 }, isPending: false });
    render(<PendingPayments />);
    expect(href(/View all/)).toBe("/payments?tab=outstanding");
  });

  it("opens the Raise invoice sheet on the placement of the row, a selection with no joining included (T-2508)", () => {
    const item = (submissionId: string, joiningId: string | null) => ({
      submissionId,
      joiningId,
      client: { name: "Deepa Foods" },
      requirement: { title: "Cook" },
      candidate: { name: "Deepa Rao" },
      feePaise: 100,
      blockedReason: null,
    });
    hooks.useBillableJoinings.mockReturnValue({ data: { items: [item("s1", "j1"), item("s2", null)] }, isPending: false });
    render(<TimelinesCompleted />);
    expect(screen.getAllByRole("link", { name: "Create bill" }).map((a) => a.getAttribute("href"))).toEqual([
      "/invoices?new=1&billSubmission=s1&billCandidate=Deepa+Rao",
      "/invoices?new=1&billSubmission=s2&billCandidate=Deepa+Rao",
    ]);
  });
});

describe("TodaysTasks", () => {
  it("marks a task past its India day as overdue, and one due today not (T-2392a)", () => {
    hooks.useTodaysTasks.mockReturnValue({
      isPending: false,
      data: { total: 9, items: [{ id: "a", title: "Call back", dueDate: "2026-12-21" }, { id: "b", title: "Send CV", dueDate: "2026-12-22" }] },
    });
    render(<TodaysTasks />);
    expect(screen.getByText("Overdue, due 21 Dec 2026")).toBeTruthy();
    expect(screen.getByText("Due 22 Dec 2026")).toBeTruthy();
    expect(screen.getByText("and 7 more")).toBeTruthy();
    expect(href(/View all/)).toBe("/tasks?due=DUE");
  });

  it("says nothing is due when the list is empty", () => {
    hooks.useTodaysTasks.mockReturnValue({ isPending: false, data: { total: 0, items: [] } });
    render(<TodaysTasks />);
    expect(screen.getByText("Nothing due today")).toBeTruthy();
  });
});

describe("HiringProgress", () => {
  it("shows a dash for a client with no submissions, as the Client report does, and 0% for none joined", () => {
    hooks.useClientProgress.mockReturnValue({
      isPending: false,
      data: {
        columns: [{ key: "client" }, { key: "success" }, { key: "joinings" }],
        items: [
          { id: "1", cells: ["Deepa Foods", null, 0] },
          { id: "2", cells: ["Deepa Mills", 0, 0] },
          { id: "3", cells: ["Deepa Tools", 33.3, 1] },
          { id: "others", cells: ["Other clients", 50, 4] },
        ],
        total: 12,
      },
    });
    render(<HiringProgress />);
    expect(screen.getByRole("heading", { name: /Hiring progress this month/ })).toBeTruthy();
    // The Others row is no client, and the card says it is cut and how it is ordered (T-2508).
    expect(screen.queryByText("Other clients")).toBeNull();
    expect(screen.getByText(/^Showing 3 of 12 clients, most joinings first\./)).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.getByText("0%")).toBeTruthy();
    expect(screen.getByText("33.3%")).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: "Deepa Foods success rate" }).getAttribute("aria-valuetext")).toBe("No submissions");
  });
});
