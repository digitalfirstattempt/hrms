// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InterviewsView } from "./interviews-view";

const nav = vi.hoisted(() => ({ replace: vi.fn(), search: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/interviews",
  useSearchParams: () => new URLSearchParams(nav.search),
}));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
vi.mock("@/lib/session", () => session);
const list = vi.hoisted(() => ({ useInterviews: vi.fn() }));
vi.mock("@/lib/interviews", () => list);
const q = vi.hoisted(() => ({ useInterviewWeek: vi.fn(), useInterviewChanges: vi.fn(), useScheduleInterview: vi.fn(), useUpdateInterview: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/patterns/submission-picker", () => ({ SubmissionPicker: () => <div>picker</div> }));

const interview = (id: string, scheduledAt: string, over: Record<string, unknown> = {}) => ({
  id,
  round: 2,
  scheduledAt,
  status: "SCHEDULED",
  location: null,
  interviewerName: null,
  notes: null,
  submission: { stage: "INTERVIEW", candidate: { name: `Deepa ${id}`, code: 7 }, requirement: { title: "Accountant", client: { name: "Deepa Textiles" } } },
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 25, ...over });
const mutation = () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null });

function show(role = "RECRUITER", search = "") {
  nav.search = search;
  session.useCurrentUser.mockReturnValue({ id: "u1", role });
  return render(<InterviewsView />);
}

beforeEach(() => {
  installDomPolyfills();
  vi.useFakeTimers({ toFake: ["Date"] });
  // Wed 11 Nov 2026, 10:30 in India.
  vi.setSystemTime(new Date("2026-11-11T05:00:00.000Z"));
  vi.clearAllMocks();
  list.useInterviews.mockReturnValue({ data: page([]), isPending: false, error: null, isFetching: false });
  q.useInterviewWeek.mockReturnValue({ data: [], isPending: false, error: null, isFetching: false });
  q.useInterviewChanges.mockReturnValue({ data: { items: [] }, isPending: false, error: null });
  q.useScheduleInterview.mockReturnValue(mutation());
  q.useUpdateInterview.mockReturnValue(mutation());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Interviews list", () => {
  it("shows a recruiter the Upcoming list, reading page 1 of that tab", () => {
    list.useInterviews.mockReturnValue({ data: page([interview("a", "2026-11-12T04:30:00.000Z")]), isPending: false, error: null, isFetching: false });
    show();
    expect(screen.getByRole("tab", { name: "Upcoming", selected: true })).toBeTruthy();
    expect(list.useInterviews).toHaveBeenCalledWith("UPCOMING", 1, expect.any(Number), true, undefined);
    const row = screen.getByRole("row", { name: /Deepa a/ });
    expect(within(row).getByText("12 Nov, 10:00 am")).toBeTruthy();
    expect(within(row).getByText(/Accountant, Deepa Textiles/)).toBeTruthy();
    expect(within(row).getByText("CAND-0007")).toBeTruthy();
  });

  it("shows a loading skeleton, then a load error with the API sentence", () => {
    list.useInterviews.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
    const { container } = show();
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(3);
    cleanup();
    list.useInterviews.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Server broke."]), isFetching: false });
    show();
    expect(screen.getByText("Server broke.")).toBeTruthy();
  });

  it("shows a 'No interviews' empty state per tab", () => {
    show("MANAGER", "when=PAST");
    expect(screen.getByText("No past interviews.")).toBeTruthy();
    cleanup();
    show("MANAGER", "when=TODAY");
    expect(screen.getByText("No interviews today.")).toBeTruthy();
    cleanup();
    show("MANAGER");
    expect(screen.getByText("No interviews coming up.")).toBeTruthy();
  });

  it("narrows to a dashboard outcome, names it and clears it", async () => {
    list.useInterviews.mockReturnValue({ data: page([]), isPending: false, error: null, isFetching: false });
    show("BOSS", "when=PAST&outcome=NO_SHOW");
    expect(list.useInterviews).toHaveBeenCalledWith("PAST", 1, expect.any(Number), true, "NO_SHOW");
    expect(screen.getByText("No no show interviews here.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Clear/ }));
    expect(nav.replace).toHaveBeenCalledWith("/interviews?when=PAST", { scroll: false });
  });

  it("changing the tab sets ?when, drops page and outcome", async () => {
    show("TL", "when=PAST&page=3&outcome=SELECTED");
    await userEvent.click(screen.getByRole("tab", { name: "Today" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/interviews?when=TODAY", { scroll: false });
    await userEvent.click(screen.getByRole("tab", { name: "Upcoming" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/interviews", { scroll: false });
  });

  it("pages forward through the server list", async () => {
    list.useInterviews.mockReturnValue({ data: page([interview("a", "2026-11-12T04:30:00.000Z")], { total: 60 }), isPending: false, error: null, isFetching: false });
    show();
    await userEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect(nav.replace).toHaveBeenCalledWith("/interviews?page=2", { scroll: false });
  });

  it("sends a page past the end back to the last page", () => {
    list.useInterviews.mockReturnValue({ data: page([], { page: 9, total: 30 }), isPending: false, error: null, isFetching: false });
    show("MANAGER", "page=9");
    expect(nav.replace).toHaveBeenCalledWith("/interviews?page=2", { scroll: false });
  });

  it("shows Accounts a No access state and reads nothing", () => {
    show("ACCOUNTS");
    expect(screen.getByText("No access")).toBeTruthy();
    expect(list.useInterviews).toHaveBeenCalledWith("UPCOMING", 1, expect.any(Number), false, undefined);
  });
});

describe("Schedule and reschedule sheets", () => {
  it("opens the schedule sheet from the header button and closes it with Cancel", async () => {
    show();
    await userEvent.click(screen.getByRole("button", { name: "Schedule interview" }));
    expect(screen.getByRole("dialog", { name: "Schedule interview" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the schedule sheet from ?new=1 once and drops the key", () => {
    show("RECRUITER", "new=1");
    expect(screen.getByRole("dialog", { name: "Schedule interview" })).toBeTruthy();
    expect(nav.replace).toHaveBeenCalledWith("/interviews", { scroll: false });
  });

  it("opens the reschedule sheet from a row's Edit button", async () => {
    list.useInterviews.mockReturnValue({ data: page([interview("a", "2026-11-12T04:30:00.000Z")]), isPending: false, error: null, isFetching: false });
    show();
    await userEvent.click(screen.getByRole("button", { name: "Reschedule round 2 for Deepa a" }));
    expect(screen.getByRole("dialog", { name: "Round 2: Deepa a" })).toBeTruthy();
  });
});

describe("Week view", () => {
  it("shows Monday to Sunday of this week in India time, marking today, and opens a round", async () => {
    q.useInterviewWeek.mockReturnValue({
      data: [
        interview("early", "2026-11-10T04:30:00.000Z"),
        // 19:00 UTC on the 10th is 00:30 on the 11th in India: it belongs to Wednesday.
        interview("late", "2026-11-10T19:00:00.000Z", { status: "COMPLETED" }),
      ],
      isPending: false,
      error: null,
      isFetching: false,
    });
    show("TL", "when=WEEK");
    expect(q.useInterviewWeek).toHaveBeenCalledWith("2026-11-09", true);
    expect(screen.getByRole("heading", { level: 2, name: "9 Nov 2026 – 15 Nov 2026" })).toBeTruthy();
    const tue = screen.getByRole("region", { name: "Tue, 10 Nov, 2026" });
    expect(within(tue).getByText("10:00 am")).toBeTruthy();
    const wed = screen.getByRole("region", { name: "Wed, 11 Nov, 2026" });
    expect(within(wed).getByText("12:30 am")).toBeTruthy();
    expect(within(wed).getByText("Today")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Thu, 12 Nov, 2026" })).getByText("No interviews.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "This week" })).toHaveProperty("disabled", true);
    await userEvent.click(within(tue).getByRole("button", { name: /Deepa early/ }));
    expect(screen.getByRole("dialog", { name: "Round 2: Deepa early" })).toBeTruthy();
  });

  it("steps weeks with Previous, Next and This week, keeping the URL clean for this week", async () => {
    show("MANAGER", "when=WEEK&week=2026-11-18");
    expect(q.useInterviewWeek).toHaveBeenCalledWith("2026-11-16", true);
    await userEvent.click(screen.getByRole("button", { name: "Previous week" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/interviews?when=WEEK", { scroll: false });
    await userEvent.click(screen.getByRole("button", { name: "Next week" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/interviews?when=WEEK&week=2026-11-23", { scroll: false });
    await userEvent.click(screen.getByRole("button", { name: "This week" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/interviews?when=WEEK", { scroll: false });
  });

  it("falls back to this week for a bad ?week and shows loading and error states", () => {
    q.useInterviewWeek.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
    const { container } = show("BOSS", "when=WEEK&week=2026-13-45");
    expect(q.useInterviewWeek).toHaveBeenCalledWith("2026-11-09", true);
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(1);
    cleanup();
    q.useInterviewWeek.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["Not yours."]), isFetching: false });
    show("BOSS", "when=WEEK");
    expect(screen.queryByRole("region", { name: "Week" })).toBeTruthy();
  });
});
