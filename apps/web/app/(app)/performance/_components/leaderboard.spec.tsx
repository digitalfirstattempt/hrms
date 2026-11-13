// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { Leaderboard } from "./leaderboard";

const mocks = vi.hoisted(() => ({ role: "BOSS", board: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("./queries", () => ({ useLeaderboard: (p: unknown) => mocks.board(p) }));
vi.mock("./activity-sheet", () => ({
  ActivitySheet: ({ person, canCorrect, onOpenChange }: { person: { name: string } | null; canCorrect: boolean; onOpenChange: (o: boolean) => void }) =>
    person ? (
      <div data-testid="activity">
        {person.name} {canCorrect ? "can correct" : "read only"}
        <button onClick={() => onOpenChange(false)}>close activity</button>
        <button onClick={() => onOpenChange(true)}>keep activity</button>
      </div>
    ) : null,
}));
vi.mock("./target-sheet", () => ({
  TargetSheet: ({ row, onOpenChange }: { row: { name: string } | null; onOpenChange: (o: boolean) => void }) =>
    row ? (
      <div data-testid="targets">
        targets {row.name}
        <button onClick={() => onOpenChange(false)}>close targets</button>
        <button onClick={() => onOpenChange(true)}>keep targets</button>
      </div>
    ) : null,
}));

const row = (over: Record<string, unknown> = {}) => ({
  userId: "u2",
  name: "Deepa",
  rank: 1,
  score: 55,
  interviews: 1,
  selections: 2,
  submissions: 8,
  submissionsTarget: 10,
  joinings: 3,
  joiningsTarget: 0,
  todaySubmissions: 1,
  dailySubmissionsTarget: 2,
  todayJoinings: 0,
  dailyJoiningsTarget: 0,
  reportsTo: { name: "Asha" },
  badges: ["TOP_OF_MONTH"],
  activity: { calls: 40, lineups: 6, interviews: 3, selections: 2 },
  ...over,
});
const points = { submission: 1, interview: 2, selection: 5, joining: 10 };
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, page: 1, pageSize: 25, total: items.length, points, ...over });
const result = (data: unknown, over: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...over });
const cb = { onSearch: vi.fn(), onSort: vi.fn(), onPage: vi.fn() };
const show = (over: Partial<Parameters<typeof Leaderboard>[0]> = {}) =>
  render(<Leaderboard role="RECRUITER" month="2026-10" q="" page={1} sort="joinings" {...cb} {...over} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-12T19:00:00Z"));
  mocks.role = "BOSS";
  mocks.board.mockReturnValue(result(page([row()])));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Leaderboard table", () => {
  it("asks the API with role, month, sort, search and page", () => {
    show({ q: "dee", page: 2, sort: "score" });
    expect(mocks.board).toHaveBeenCalledWith({ role: "RECRUITER", month: "2026-10", sort: "score", q: "dee", page: 2, pageSize: DEFAULT_PAGE_SIZE });
  });

  it("leaves the search out of the request when empty", () => {
    show();
    expect(mocks.board.mock.calls[0]?.[0].q).toBeUndefined();
  });

  it("shows rank, name, team lead, score and the counts it is made of", () => {
    show();
    expect(screen.getByText("Deepa")).toBeTruthy();
    expect(screen.getByText("Asha")).toBeTruthy();
    expect(screen.getByLabelText("Deepa score").textContent).toBe("55");
    expect(screen.getByText("1 interview · 2 selections")).toBeTruthy();
    expect(screen.getByText("Top of the month", { exact: false })).toBeTruthy();
    expect(screen.getByText("8 of 10")).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: "Deepa submissions today: 1 of 2" })).toBeTruthy();
  });

  it("prints the four activity columns", () => {
    show();
    for (const label of ["Calls", "Lineups", "Interviews", "Selections"]) expect(screen.getByRole("columnheader", { name: label })).toBeTruthy();
    expect(screen.getByText("40")).toBeTruthy();
  });

  it("shows a dash when a person has no team lead", () => {
    mocks.board.mockReturnValue(result(page([row({ reportsTo: null })])));
    show();
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("labels the team leads' table with the manager column", () => {
    show({ role: "TL" });
    expect(screen.getByRole("columnheader", { name: "Team lead" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Manager" })).toBeTruthy();
    expect(screen.getByLabelText("Search team leads")).toBeTruthy();
  });

  it("explains the score using the API's points and the ranking rule", () => {
    show();
    expect(screen.getByText(/Score is 1 point per submission, 2 per interview, 5 per selection, 10 per joining/)).toBeTruthy();
    expect(screen.getByText(/Ranked by joinings, then submissions/)).toBeTruthy();
    cleanup();
    show({ sort: "score" });
    expect(screen.getByText(/Ranked by score, then joinings, then submissions/)).toBeTruthy();
  });
});

describe("Leaderboard states", () => {
  it("shows a skeleton while loading, without the points sentence", () => {
    mocks.board.mockReturnValue(result(undefined, { isPending: true }));
    const { container } = show();
    expect(container.querySelectorAll("[data-slot=skeleton]")).toHaveLength(4);
    expect(screen.queryByText(/Score is/)).toBeNull();
  });

  it("shows the API's sentence on failure and No access on a 403", () => {
    mocks.board.mockReturnValue(result(undefined, { error: new ApiError(500, ["Leaderboard is unavailable."]) }));
    show();
    expect(screen.getByText("Leaderboard is unavailable.")).toBeTruthy();
    cleanup();
    mocks.board.mockReturnValue(result(undefined, { error: new ApiError(403, ["no"]) }));
    show();
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("explains an empty list for recruiters, team leads and a search", () => {
    mocks.board.mockReturnValue(result(page([])));
    show();
    expect(screen.getByText("No recruiters to rank yet")).toBeTruthy();
    expect(screen.getByText(/Recruiters in your team appear here/)).toBeTruthy();
    cleanup();
    show({ role: "TL" });
    expect(screen.getByText("No team leads to rank yet")).toBeTruthy();
    expect(screen.getByText(/Team leads in your team appear here/)).toBeTruthy();
    cleanup();
    show({ q: "zed" });
    expect(screen.getByText("No recruiter matches your search")).toBeTruthy();
    expect(screen.getByText("Try a different name.")).toBeTruthy();
  });

  it("sends a page past the end back and pages forward", () => {
    mocks.board.mockReturnValue(result(page([], { page: 5, total: 30 })));
    show({ page: 5 });
    expect(cb.onPage).toHaveBeenCalledWith(2);
    cleanup();
    cb.onPage.mockClear();
    mocks.board.mockReturnValue(result(page([row()], { page: 2, total: 60 })));
    show({ page: 2 });
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect(cb.onPage).toHaveBeenCalledWith(3);
  });
});

describe("Leaderboard actions", () => {
  it("searches by name", () => {
    show();
    const box = screen.getByLabelText("Search recruiters");
    fireEvent.change(box, { target: { value: " dee " } });
    fireEvent.submit(box.closest("form") as HTMLFormElement);
    expect(cb.onSearch).toHaveBeenCalledWith("dee");
  });

  it("switches the ranking between joinings and score", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("tab", { name: "Score" }));
    expect(cb.onSort).toHaveBeenCalledWith("score");
    cleanup();
    show({ sort: "score" });
    await user.click(screen.getByRole("tab", { name: "Joinings" }));
    expect(cb.onSort).toHaveBeenCalledWith("joinings");
  });

  it("opens a person's activity, lets the Owner correct it, and closes it", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Calls and activity of Deepa" }));
    expect(screen.getByTestId("activity").textContent).toContain("Deepa can correct");
    fireEvent.click(screen.getByRole("button", { name: "keep activity" }));
    expect(screen.getByTestId("activity")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "close activity" }));
    expect(screen.queryByTestId("activity")).toBeNull();
  });

  it("keeps the activity read-only for a Manager", () => {
    mocks.role = "MANAGER";
    show();
    fireEvent.click(screen.getByRole("button", { name: "Calls and activity of Deepa" }));
    expect(screen.getByTestId("activity").textContent).toContain("read only");
  });

  it("opens the targets sheet for this month and next, and closes it", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Set targets for Deepa" }));
    expect(screen.getByTestId("targets").textContent).toContain("targets Deepa");
    fireEvent.click(screen.getByRole("button", { name: "keep targets" }));
    expect(screen.getByTestId("targets")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "close targets" }));
    expect(screen.queryByTestId("targets")).toBeNull();
    cleanup();
    show({ month: "2026-11" });
    expect(screen.getByRole("button", { name: "Set targets for Deepa" })).toBeTruthy();
  });

  it("offers no targets for a past month", () => {
    show({ month: "2026-09" });
    expect(screen.queryByRole("button", { name: /Set targets/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Calls and activity of Deepa" })).toBeTruthy();
  });
});
