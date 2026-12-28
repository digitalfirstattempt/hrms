// @vitest-environment jsdom
import type { PermissionAction, PermissionModule } from "@fa/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InterviewsView } from "./interviews-view";

const nav = vi.hoisted(() => ({ search: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/interviews",
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ replace: nav.replace }),
}));

/** Actions the Owner blocked for this person, as `module.action`. */
const perms = vi.hoisted(() => ({ blocked: [] as string[] }));
const hooks = vi.hoisted(() => ({
  useCurrentUser: vi.fn(),
  useInterviews: vi.fn(),
  useInterviewTotals: vi.fn(),
  useLineupCounts: vi.fn(),
  useInterviewCounts: vi.fn(),
}));
vi.mock("@/lib/permissions", async () => {
  const { defaultPermission } = await import("@fa/shared");
  return { useCan: (m: PermissionModule, a: PermissionAction) => !perms.blocked.includes(`${m}.${a}`) && defaultPermission(hooks.useCurrentUser().role, m, a) };
});
vi.mock("@/lib/session", () => ({ useCurrentUser: hooks.useCurrentUser }));
vi.mock("@/lib/interviews", () => ({
  useInterviews: hooks.useInterviews,
  useInterviewTotals: hooks.useInterviewTotals,
  useLineupCounts: hooks.useLineupCounts,
  useInterviewCounts: hooks.useInterviewCounts,
}));
vi.mock("./interview-sheet", () => ({ InterviewSheet: ({ open }: { open: boolean }) => (open ? <div>sheet open</div> : null) }));
vi.mock("./interview-week", () => ({ InterviewWeek: () => <div>week view</div> }));
vi.mock("./lineup-view", () => ({ LineupView: () => <div>line-up view</div> }));
vi.mock("./interview-table", () => ({
  InterviewTable: ({ onPage }: { onPage: (page: number) => void }) => (
    <button type="button" onClick={() => onPage(2)}>
      table next page
    </button>
  ),
}));

type Row = { id: string };
const page = (items: Row[], total = items.length, at = 1) => ({ items, total, page: at, pageSize: 20 });

/** The totals in the order of `lineupTotalFilters`: All, Scheduled, Rescheduled, Not attended (T-2470), Cancelled (T-2560). */
const TOTALS = [40, 30, 9, 1, 5];
const PRE = { phase: "PRE_ATTENDANCE" } as const;

/** `GET /interviews/counts` (T-2462). */
const KPIS = { today: 4, thisWeek: 11, upcoming: 7, pending: 3, selected: 6, noShow: 2, previous: { today: 4, thisWeek: 10, selected: 3, noShow: 2 } };

function setup({
  search = "",
  role = "RECRUITER",
  list = { data: page([{ id: "i1" }], 40), isPending: false, error: null, isFetching: false, isPlaceholderData: false } as Record<string, unknown>,
  totals = TOTALS.map((total) => ({ total, error: false })) as { total: number | undefined; error: boolean }[],
  kpis = { data: KPIS, isError: false } as { data: typeof KPIS | undefined; isError: boolean },
} = {}) {
  nav.search = search;
  hooks.useCurrentUser.mockReturnValue({ role });
  hooks.useInterviews.mockReturnValue(list);
  hooks.useInterviewTotals.mockReturnValue(totals);
  hooks.useLineupCounts.mockReturnValue({ data: hooksLineup });
  hooks.useInterviewCounts.mockReturnValue(kpis);
  render(<InterviewsView />);
  return userEvent.setup();
}

let hooksLineup = { fresh: 2, rescheduled: 1, total: 3 };

const statusRow = () => screen.getByRole("navigation", { name: "Interview status" });
const tab = (name: RegExp) => within(statusRow()).getByRole("link", { name });
const whenSelect = () => screen.getByRole("combobox", { name: "When" });
async function choose(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(whenSelect());
  await user.click(screen.getByRole("option", { name }));
}
const lastReplace = () => nav.replace.mock.calls.at(-1)?.[0] as string | undefined;

beforeEach(() => {
  perms.blocked = [];
  installDomPolyfills();
  // 9 Dec 2026, 19:00 UTC: already Thursday 10 Dec in India; the India week is 7 to 13 Dec.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-09T19:00:00.000Z"));
  nav.replace.mockReset();
  hooksLineup = { fresh: 2, rescheduled: 1, total: 3 };
  for (const hook of Object.values(hooks)) hook.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("InterviewsView: page title (T-2507)", () => {
  it.each([
    ["", "Interviews"],
    ["when=PAST&status=PENDING", "Interviews"],
    ["when=WEEK", "Interviews"],
    ["when=LINEUP", "Day sheet"],
  ])("?%s is titled %s, the sidebar's name", (search, title) => {
    setup({ search });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
  });
});

describe("InterviewsView: status tabs and counts", () => {
  it("shows All first, then Scheduled, Rescheduled, Not attended and Cancelled with counts, nothing under More (T-2470, T-2560)", () => {
    setup();
    const links = within(statusRow()).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["All40", "Scheduled30", "Rescheduled9", "Not attended1", "Cancelled5"]);
    expect(within(statusRow()).queryByRole("button", { name: /More/ })).toBeNull();
    expect(tab(/^All/).getAttribute("aria-current")).toBe("page");
  });

  it("links each tab to ?status= and keeps the time tab in the URL", () => {
    setup({ search: "when=PAST&page=3" });
    expect(tab(/^Rescheduled/).getAttribute("href")).toBe("/interviews?when=PAST&status=RESCHEDULED");
    expect(tab(/^Not attended/).getAttribute("href")).toBe("/interviews?when=PAST&status=NO_SHOW");
    expect(tab(/^No result/).getAttribute("href")).toBe("/interviews?when=PAST&status=SCHEDULED");
    expect(tab(/^All/).getAttribute("href")).toBe("/interviews?when=PAST");
  });

  it("shows a tab without a count while its count loads or failed", () => {
    setup({
      totals: [{ total: undefined, error: false }, { total: 9, error: false }, { total: undefined, error: true }],
      list: { data: undefined, isPending: true, error: null, isFetching: true, isPlaceholderData: false },
    });
    expect(tab(/^All/).textContent).toBe("All");
    expect(tab(/^Scheduled/).textContent).toBe("Scheduled9");
    expect(tab(/^Rescheduled/).textContent).toBe("Rescheduled");
    expect(tab(/^Not attended/).textContent).toBe("Not attended");
  });

  it("reads the counts for the time tab, narrowed by the search and the outcome", () => {
    setup({ search: "when=TODAY&q=deepa&outcome=SELECTED" });
    const [filters, enabled] = hooks.useInterviewTotals.mock.calls.at(-1)!;
    expect(enabled).toBe(true);
    expect(filters).toHaveLength(5);
    // "All" lists what the dashboard counted, attended rounds too (T-2507); the tabs stay before attendance.
    expect(filters[0]).toEqual({ q: "deepa", outcome: "SELECTED", when: "TODAY" });
    expect(filters[2]).toEqual({ q: "deepa", outcome: "SELECTED", when: "TODAY", ...PRE, preAttendance: "RESCHEDULED" });
    for (const filter of filters.slice(1, 4)) expect(filter).toMatchObject({ when: "TODAY", ...PRE });
    expect(filters[4]).toEqual({ q: "deepa", outcome: "SELECTED", when: "TODAY", preAttendance: "CANCELLED" });
  });

  it("shows the list's own total on All, so All never disagrees with the rows (T-2395)", () => {
    const totals = [1, 2, 0, 0].map((total) => ({ total, error: false }));
    setup({ totals, list: { data: page([{ id: "i1" }, { id: "i2" }], 2), isPending: false, error: null, isFetching: false, isPlaceholderData: false } });
    expect(tab(/^All/).textContent).toBe("All2");
    expect(tab(/^Scheduled/).textContent).toBe("Scheduled2");
  });

  it("keeps the count read for All while a status tab is open or the list is a placeholder", () => {
    setup({ search: "status=SCHEDULED", list: { data: page([{ id: "i1" }], 9), isPending: false, error: null, isFetching: false, isPlaceholderData: false } });
    expect(tab(/^All/).textContent).toBe("All40");
    cleanup();
    setup({ list: { data: page([{ id: "i1" }], 3), isPending: false, error: null, isFetching: true, isPlaceholderData: true } });
    expect(tab(/^All/).textContent).toBe("All40");
  });

  it("shows the list's total as the Total chip next to the line-up kinds (T-2395)", () => {
    hooksLineup = { fresh: 0, rescheduled: 0, total: 0 };
    setup({ list: { data: page([{ id: "i1" }], 1), isPending: false, error: null, isFetching: false, isPlaceholderData: false } });
    const chips = screen.getByLabelText("Line-up counts");
    expect(chips.textContent).toBe("Fresh line-ups0Rescheduled line-ups0Total1");
  });

  it("gives an open tab with no count the list's total", () => {
    setup({
      search: "status=NO_SHOW",
      totals: [{ total: 40, error: false }],
      list: { data: page([{ id: "i1" }], 4), isPending: false, error: null, isFetching: false, isPlaceholderData: false },
    });
    expect(tab(/^Not attended/).textContent).toBe("Not attended4");
  });

  it("shows a status a card opened off the tabs as a Showing chip with Clear, no tab open", async () => {
    const user = setup({ search: "when=PAST&status=SELECTED&page=2" });
    expect(screen.getByText("Showing").parentElement?.textContent).toContain("Result: selected");
    expect(within(statusRow()).queryAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: /Clear\s*Result: selected filter/ }));
    expect(lastReplace()).toBe("/interviews?when=PAST");
  });

  it("shows no Showing chip for All or a tab", () => {
    setup({ search: "status=RESCHEDULED" });
    expect(screen.queryByText("Showing")).toBeNull();
  });
});

describe("InterviewsView: what is read", () => {
  it("reads the Upcoming list by default with no status", () => {
    setup();
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("UPCOMING", 1, 20, true, { outcome: undefined, q: undefined, ...PRE });
    expect(hooks.useLineupCounts).toHaveBeenLastCalledWith({ when: "UPCOMING" }, true);
    expect(screen.getByLabelText("Line-up counts")).toBeTruthy();
  });

  it("reads a tab inside the time choice and before attendance: when, phase and preAttendance sent (T-2395, T-2470)", () => {
    setup({ search: "when=PAST&status=NO_SHOW&page=2" });
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("PAST", 2, 20, true, { outcome: undefined, q: undefined, ...PRE, preAttendance: "NO_SHOW" });
    expect(tab(/^Not attended/).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByText(/on every date/)).toBeNull();
  });

  it("reads the Cancelled tab without the phase, as a tab with no Showing chip, and says what it holds when empty (T-2560)", () => {
    const list = { data: page([]), isPending: false, error: null, isFetching: false, isPlaceholderData: false };
    setup({ search: "when=PAST&status=CANCELLED", list });
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("PAST", 1, 20, true, { outcome: undefined, q: undefined, preAttendance: "CANCELLED" });
    expect(tab(/^Cancelled/).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByText("Showing")).toBeNull();
    expect(screen.getByText("No cancelled interviews.")).toBeTruthy();
    expect(screen.getByText(/whose only interview was cancelled/)).toBeTruthy();
    cleanup();
    setup({ search: "when=PAST&status=CANCELLED&q=deepa", list });
    expect(screen.queryByText(/whose only interview was cancelled/)).toBeNull();
  });

  it("reads Pending through result, still before attendance, in the default Upcoming list", () => {
    setup({ search: "status=PENDING" });
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("UPCOMING", 1, 20, true, { outcome: undefined, q: undefined, ...PRE, result: "PENDING" });
  });

  it("reads an off-tab status or result without the phase, as its KPI card counts it", () => {
    setup({ search: "when=PAST&status=SELECTED" });
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("PAST", 1, 20, true, { outcome: undefined, q: undefined, result: "SELECTED" });
    cleanup();
    setup({ search: "when=PAST&status=COMPLETED" });
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("PAST", 1, 20, true, { outcome: undefined, q: undefined, status: "COMPLETED" });
  });

  it("keeps the time choice shown and hides the line-up counts while a status is open", () => {
    setup({ search: "when=TODAY&status=SELECTED" });
    expect(whenSelect().textContent).toContain("Today");
    expect(hooks.useLineupCounts).toHaveBeenLastCalledWith({ when: "TODAY" }, false);
    expect(screen.queryByLabelText("Line-up counts")).toBeNull();
  });

  it("ignores an unknown status", () => {
    setup({ search: "when=TODAY&status=DONE" });
    // All of Today is every round not cancelled, as the Today card counts it (T-2508).
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("TODAY", 1, 20, true, { outcome: "ALL", q: undefined });
    expect(whenSelect().textContent).toContain("Today");
  });

  it("sends the trimmed search and the dashboard outcome with the list", () => {
    setup({ search: "when=TODAY&q=%20deepa%20&outcome=NO_SHOW" });
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("TODAY", 1, 20, true, { outcome: "NO_SHOW", q: "deepa" });
    expect(screen.getByText("Showing")).toBeTruthy();
  });

  it.each(["COMPLETED", "SELECTED", "ALL"])("opens the dashboard's %s link on every round it counted, not only those before attendance (T-2507)", (outcome) => {
    setup({ search: `when=TODAY&outcome=${outcome}` });
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("TODAY", 1, 20, true, { outcome, q: undefined });
  });

  it("names the dashboard's whole-day link and clears it back to the normal tab", async () => {
    const user = setup({ search: "when=TODAY&outcome=ALL" });
    expect(screen.getByText("All except cancelled")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /All except cancelled filter/ }));
    expect(lastReplace()).toBe("/interviews?when=TODAY");
  });
});

describe("InterviewsView: URL state", () => {
  it("rewrites an older ?result= link to ?status= and already reads it as that tab", () => {
    setup({ search: "result=HOLD&when=PAST" });
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("PAST", 1, 20, true, { outcome: undefined, q: undefined, result: "HOLD" });
    expect(nav.replace).toHaveBeenCalledTimes(1);
    expect(lastReplace()).toBe("/interviews?when=PAST&status=HOLD");
  });

  it("drops an unknown ?result= and leaves a URL without it alone", () => {
    setup({ search: "result=x" });
    expect(lastReplace()).toBe("/interviews");
    cleanup();
    nav.replace.mockReset();
    setup({ search: "status=HOLD" });
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("keeps the status and search, and clears the outcome and page, when the time choice changes", async () => {
    const user = setup({ search: "status=SELECTED&outcome=SELECTED&q=deepa&page=4" });
    await choose(user, "Past");
    expect(lastReplace()).toBe("/interviews?status=SELECTED&q=deepa&when=PAST");
  });

  it("drops ?when for Upcoming, the default", async () => {
    const user = setup({ search: "when=TODAY" });
    await choose(user, "Upcoming");
    expect(lastReplace()).toBe("/interviews");
  });

  it.each([
    ["Week view", "/interviews?when=WEEK"],
    ["Day sheet", "/interviews?when=LINEUP"],
  ])("opens the %s from the same select with the old ?when value, clearing the list's filters", async (name, url) => {
    const user = setup({ search: "when=PAST&status=SELECTED&q=deepa&page=2" });
    await choose(user, name);
    expect(lastReplace()).toBe(url);
  });

  it("pages in place, keeping the status and the time tab", async () => {
    const user = setup({ search: "when=PAST&status=REJECTED" });
    await user.click(screen.getByRole("button", { name: "table next page" }));
    expect(lastReplace()).toBe("/interviews?when=PAST&status=REJECTED&page=2");
  });

  it("sends a page past the end back to the last page", () => {
    setup({ search: "status=REJECTED&page=9", list: { data: page([], 25, 9), isPending: false, error: null, isFetching: false, isPlaceholderData: false } });
    expect(lastReplace()).toBe("/interviews?status=REJECTED&page=2");
  });

  it("searches from the tab row: sets ?q= and goes back to page 1", async () => {
    const user = setup({ search: "status=SCHEDULED&page=2" });
    await user.click(screen.getByRole("button", { name: "Search interviews" }));
    await user.type(screen.getByRole("textbox", { name: "Search interviews" }), "deepa{Enter}");
    expect(lastReplace()).toBe("/interviews?status=SCHEDULED&q=deepa");
  });
});

describe("InterviewsView: the time choice in the header", () => {
  it("is one select in the page header's action row, not a second tab row", () => {
    setup({ search: "when=PAST" });
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(whenSelect().closest('[data-slot="page-actions"]')).not.toBeNull();
    expect(whenSelect().textContent).toContain("Past");
  });

  it("lists Today, Upcoming, Past, then the Week view and the Day sheet", async () => {
    const user = setup();
    expect(whenSelect().textContent).toContain("Upcoming");
    await user.click(whenSelect());
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Today", "Upcoming", "Past", "Week view", "Day sheet"]);
  });
});

describe("InterviewsView: KPI strip (T-2462)", () => {
  it("reads the six numbers in one call and links each card to the view it counts", () => {
    setup({ search: "when=TODAY&status=SELECTED&q=deepa" });
    expect(hooks.useInterviewCounts).toHaveBeenLastCalledWith(true);
    const strip = screen.getByRole("group", { name: "Interview numbers" });
    expect(within(strip).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "/interviews?when=TODAY",
      "/interviews?when=WEEK",
      "/interviews",
      "/interviews?when=PAST&status=PENDING",
      "/interviews?when=PAST&status=SELECTED&from=2026-12-07&to=2026-12-13",
      "/interviews?when=PAST&status=NO_SHOW&from=2026-12-07&to=2026-12-13",
    ]);
    expect(within(strip).getByText("11")).toBeTruthy();
    expect(within(strip).getByText("up 10% vs last week")).toBeTruthy();
    expect(within(strip).getByText("up 100% vs last week")).toBeTruthy();
  });

  it("does not take the tab counts for the cards", () => {
    setup();
    const strip = screen.getByRole("group", { name: "Interview numbers" });
    expect(within(strip).queryByText("40")).toBeNull();
  });

  it("marks every card when the counts failed, and shows skeletons while they load", () => {
    setup({ kpis: { data: undefined, isError: true } });
    expect(within(screen.getByRole("group", { name: "Interview numbers" })).getAllByText(/load this number/)).toHaveLength(6);
    cleanup();
    setup({ kpis: { data: undefined, isError: false } });
    expect(screen.getByRole("group", { name: "Interview numbers" }).querySelectorAll('[data-slot="skeleton"]')).toHaveLength(6);
  });
});

describe("InterviewsView: a day range from a card (T-2462)", () => {
  it("narrows the list, the tab counts and the line-up chip to the days, and names them", () => {
    setup({ search: "when=PAST&status=SELECTED&from=2026-12-07&to=2026-12-13" });
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("PAST", 1, 20, true, {
      outcome: undefined,
      q: undefined,
      from: "2026-12-07",
      to: "2026-12-13",
      result: "SELECTED",
    });
    const [filters] = hooks.useInterviewTotals.mock.calls.at(-1)!;
    for (const filter of filters) expect(filter).toMatchObject({ from: "2026-12-07", to: "2026-12-13" });
    expect(screen.getByText("Days")).toBeTruthy();
  });

  it("sends the range to the line-up chip read", () => {
    setup({ search: "from=2026-12-07&to=2026-12-13" });
    expect(hooks.useLineupCounts).toHaveBeenLastCalledWith({ when: "UPCOMING", from: "2026-12-07", to: "2026-12-13" }, true);
  });

  it("clears the days with Clear and goes back to page 1", async () => {
    const user = setup({ search: "when=PAST&status=NO_SHOW&from=2026-12-07&to=2026-12-13&page=2" });
    await user.click(screen.getByRole("button", { name: /Clear\s*days filter/ }));
    expect(lastReplace()).toBe("/interviews?when=PAST&status=NO_SHOW");
  });

  it("ignores a broken range", () => {
    setup({ search: "when=PAST&from=2026-12-13&to=2026-12-07" });
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("PAST", 1, 20, true, { outcome: undefined, q: undefined, ...PRE });
    expect(screen.queryByText("Days")).toBeNull();
  });

  it("drops the days when the time choice changes", async () => {
    const user = setup({ search: "when=PAST&status=SELECTED&from=2026-12-07&to=2026-12-13" });
    await choose(user, "Today");
    expect(lastReplace()).toBe("/interviews?when=TODAY&status=SELECTED");
  });
});

describe("InterviewsView: other views and states", () => {
  it.each([
    ["when=WEEK", "week view"],
    ["when=LINEUP", "line-up view"],
  ])("keeps %s working without the strip, the status tabs or a list read", (search, text) => {
    setup({ search: `${search}&status=SELECTED` });
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Interview status" })).toBeNull();
    expect(screen.queryByRole("group", { name: /Interview numbers/ })).toBeNull();
    expect(hooks.useInterviews.mock.calls.at(-1)![3]).toBe(false);
    expect(hooks.useInterviewTotals.mock.calls.at(-1)![1]).toBe(false);
    expect(hooks.useInterviewCounts.mock.calls.at(-1)![0]).toBe(false);
    expect(whenSelect().textContent).toContain(search === "when=WEEK" ? "Week view" : "Day sheet");
  });

  it.each([
    ["", "No interviews coming up."],
    ["when=TODAY", "No interviews today."],
    ["when=PAST", "No past interviews."],
    ["status=NOT_INTERESTED", "No not interested interviews."],
    ["when=TODAY&outcome=ALL", "No interviews today."],
    ["when=TODAY&outcome=NO_SHOW", "No not attended interviews here."],
    ["status=SELECTED&q=zz", "No interviews match this search."],
  ])("names the empty list for %s", (search, title) => {
    setup({ search, list: { data: page([]), isPending: false, error: null, isFetching: false, isPlaceholderData: false } });
    expect(screen.getByText(title)).toBeTruthy();
  });

  it("shows skeletons while the list loads and the table once it is in", () => {
    setup({ list: { data: undefined, isPending: true, error: null, isFetching: true, isPlaceholderData: false } });
    expect(screen.queryByRole("button", { name: "table next page" })).toBeNull();
    cleanup();
    setup();
    expect(screen.getByRole("button", { name: "table next page" })).toBeTruthy();
  });

  it("opens the schedule sheet from the primary action", async () => {
    const user = setup();
    expect(screen.queryByText("sheet open")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Schedule interview" }));
    expect(screen.getByText("sheet open")).toBeTruthy();
  });

  it("shows No access and reads nothing for a role that cannot open the page", () => {
    setup({ role: "ACCOUNTS" });
    expect(screen.queryByRole("navigation", { name: "Interview status" })).toBeNull();
    expect(hooks.useInterviews.mock.calls.every((call) => call[3] === false)).toBe(true);
    expect(hooks.useInterviewTotals.mock.calls.every((call) => call[1] === false)).toBe(true);
    expect(hooks.useInterviewCounts.mock.calls.every((call) => call[0] === false)).toBe(true);
  });
});

describe("InterviewsView with blocked actions (T-2136)", () => {
  it("has no Schedule interview button when create is blocked", () => {
    perms.blocked = ["interviews.create"];
    setup({});
    expect(screen.queryByRole("button", { name: "Schedule interview" })).toBeNull();
  });
});
