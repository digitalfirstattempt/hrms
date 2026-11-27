// @vitest-environment jsdom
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

const hooks = vi.hoisted(() => ({ useCurrentUser: vi.fn(), useInterviews: vi.fn(), useInterviewTotals: vi.fn(), useLineupCounts: vi.fn() }));
vi.mock("@/lib/session", () => ({ useCurrentUser: hooks.useCurrentUser }));
vi.mock("@/lib/interviews", () => ({
  useInterviews: hooks.useInterviews,
  useInterviewTotals: hooks.useInterviewTotals,
  useLineupCounts: hooks.useLineupCounts,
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

/** The totals in the order of `lineupTotalFilters`: All, Scheduled, Pending, Completed, No show, Selected, Rejected. */
const TOTALS = [40, 9, 3, 12, 1, 5, 2];

function setup({
  search = "",
  role = "RECRUITER",
  list = { data: page([{ id: "i1" }], 40), isPending: false, error: null, isFetching: false, isPlaceholderData: false } as Record<string, unknown>,
  totals = TOTALS.map((total) => ({ total, error: false })) as { total: number | undefined; error: boolean }[],
} = {}) {
  nav.search = search;
  hooks.useCurrentUser.mockReturnValue({ role });
  hooks.useInterviews.mockReturnValue(list);
  hooks.useInterviewTotals.mockReturnValue(totals);
  hooks.useLineupCounts.mockReturnValue({ data: hooksLineup });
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
  installDomPolyfills();
  nav.replace.mockReset();
  hooksLineup = { fresh: 2, rescheduled: 1, total: 3 };
  for (const hook of Object.values(hooks)) hook.mockReset();
});
afterEach(cleanup);

describe("InterviewsView: status tabs and counts", () => {
  it("shows All first, six statuses in pipeline order with counts, and the rest under More", () => {
    setup();
    const links = within(statusRow()).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["All40", "Scheduled9", "Pending3", "Completed12", "No show1", "Selected5", "Rejected2"]);
    expect(within(statusRow()).getByRole("button", { name: /More \+3/ })).toBeTruthy();
    expect(tab(/^All/).getAttribute("aria-current")).toBe("page");
  });

  it("links each tab to ?status= and keeps the time tab in the URL", () => {
    setup({ search: "when=PAST&page=3" });
    expect(tab(/^Pending/).getAttribute("href")).toBe("/interviews?when=PAST&status=PENDING");
    expect(tab(/^Scheduled/).getAttribute("href")).toBe("/interviews?when=PAST&status=SCHEDULED");
    expect(tab(/^All/).getAttribute("href")).toBe("/interviews?when=PAST");
  });

  it("shows a tab without a count while its count loads or failed", () => {
    setup({
      totals: [{ total: undefined, error: false }, { total: 9, error: false }, { total: undefined, error: true }],
      list: { data: undefined, isPending: true, error: null, isFetching: true, isPlaceholderData: false },
    });
    expect(tab(/^All/).textContent).toBe("All");
    expect(tab(/^Scheduled/).textContent).toBe("Scheduled9");
    expect(tab(/^Pending/).textContent).toBe("Pending");
    expect(tab(/^Completed/).textContent).toBe("Completed");
  });

  it("reads the counts for the time tab, narrowed by the search and the outcome", () => {
    setup({ search: "when=TODAY&q=deepa&outcome=SELECTED" });
    const [filters, enabled] = hooks.useInterviewTotals.mock.calls.at(-1)!;
    expect(enabled).toBe(true);
    expect(filters).toHaveLength(7);
    expect(filters[0]).toEqual({ q: "deepa", outcome: "SELECTED", when: "TODAY" });
    expect(filters[2]).toEqual({ q: "deepa", outcome: "SELECTED", when: "TODAY", result: "PENDING" });
    for (const filter of filters) expect(filter.when).toBe("TODAY");
  });

  it("shows the list's own total on All, so All never disagrees with the rows (T-2395)", () => {
    const totals = [1, 2, 0, 0, 0, 0, 0].map((total) => ({ total, error: false }));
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

  it("gives a tab under More the list's total while it is open, and marks More current", () => {
    setup({ search: "status=CANCELLED", list: { data: page([{ id: "i1" }], 4), isPending: false, error: null, isFetching: false, isPlaceholderData: false } });
    const more = within(statusRow()).getByRole("button", { name: /Cancelled/ });
    expect(more.textContent).toContain("4");
    expect(more.getAttribute("aria-current")).toBe("true");
  });

  it("does not show the previous list's total on a tab under More while the new list loads", () => {
    setup({ search: "status=CANCELLED", list: { data: page([{ id: "i1" }], 40), isPending: false, error: null, isFetching: true, isPlaceholderData: true } });
    expect(within(statusRow()).getByRole("button", { name: /Cancelled/ }).textContent).not.toContain("40");
  });
});

describe("InterviewsView: what is read", () => {
  it("reads the Upcoming list by default with no status", () => {
    setup();
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("UPCOMING", 1, 20, true, { outcome: undefined, q: undefined });
    expect(hooks.useLineupCounts).toHaveBeenLastCalledWith({ when: "UPCOMING" }, true);
    expect(screen.getByLabelText("Line-up counts")).toBeTruthy();
  });

  it("reads an interview status inside the time choice: when and status sent (T-2395)", () => {
    setup({ search: "when=PAST&status=NO_SHOW&page=2" });
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("PAST", 2, 20, true, { outcome: undefined, q: undefined, status: "NO_SHOW" });
    expect(tab(/^No show/).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByText(/on every date/)).toBeNull();
  });

  it("reads a result tab through result, and Pending too, in the default Upcoming list", () => {
    setup({ search: "status=PENDING" });
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("UPCOMING", 1, 20, true, { outcome: undefined, q: undefined, result: "PENDING" });
  });

  it("keeps the time choice shown and hides the line-up counts while a status is open", () => {
    setup({ search: "when=TODAY&status=SELECTED" });
    expect(whenSelect().textContent).toContain("Today");
    expect(hooks.useLineupCounts).toHaveBeenLastCalledWith({ when: "TODAY" }, false);
    expect(screen.queryByLabelText("Line-up counts")).toBeNull();
  });

  it("ignores an unknown status", () => {
    setup({ search: "when=TODAY&status=DONE" });
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("TODAY", 1, 20, true, { outcome: undefined, q: undefined });
    expect(whenSelect().textContent).toContain("Today");
  });

  it("sends the trimmed search and the dashboard outcome with the list", () => {
    setup({ search: "when=TODAY&q=%20deepa%20&outcome=NO_SHOW" });
    expect(hooks.useInterviews).toHaveBeenLastCalledWith("TODAY", 1, 20, true, { outcome: "NO_SHOW", q: "deepa" });
    expect(screen.getByText("Showing")).toBeTruthy();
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
    ["Line-up sheet", "/interviews?when=LINEUP"],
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

  it("lists Today, Upcoming, Past, then the Week view and the Line-up sheet", async () => {
    const user = setup();
    expect(whenSelect().textContent).toContain("Upcoming");
    await user.click(whenSelect());
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Today", "Upcoming", "Past", "Week view", "Line-up sheet"]);
  });
});

describe("InterviewsView: KPI strip", () => {
  it("links each card to the status tab it counts", () => {
    setup({ search: "when=TODAY" });
    const strip = screen.getByRole("group", { name: "Interview numbers: Today" });
    expect(within(strip).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "/interviews?when=TODAY&status=SCHEDULED",
      "/interviews?when=TODAY&status=PENDING",
      "/interviews?when=TODAY&status=NO_SHOW",
      "/interviews?when=TODAY&status=SELECTED",
    ]);
    expect(within(strip).getByText("9")).toBeTruthy();
    expect(within(strip).getByText("5")).toBeTruthy();
  });

  it("marks the card whose count failed", () => {
    const totals = TOTALS.map((total, i) => (i === 4 ? { total: undefined, error: true } : { total, error: false }));
    setup({ totals });
    const strip = screen.getByRole("group", { name: "Interview numbers: Upcoming" });
    expect(within(strip).getAllByText(/load this number/)).toHaveLength(1);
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
    expect(whenSelect().textContent).toContain(search === "when=WEEK" ? "Week view" : "Line-up sheet");
  });

  it.each([
    ["", "No interviews coming up."],
    ["when=TODAY", "No interviews today."],
    ["when=PAST", "No past interviews."],
    ["status=NOT_INTERESTED", "No not interested interviews."],
    ["when=TODAY&outcome=NO_SHOW", "No no show interviews here."],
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
  });
});
