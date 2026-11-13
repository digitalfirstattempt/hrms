// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { TeamsList } from "./teams-list";

const mocks = vi.hoisted(() => ({ role: "BOSS", teams: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("./queries", () => ({ useTeams: (p: unknown) => mocks.teams(p) }));
vi.mock("./team-target-sheet", () => ({
  TeamTargetSheet: ({ row, onOpenChange }: { row: { teamLead: { name: string } } | null; onOpenChange: (o: boolean) => void }) =>
    row ? (
      <div data-testid="team-sheet">
        {row.teamLead.name}
        <button onClick={() => onOpenChange(false)}>close team sheet</button>
        <button onClick={() => onOpenChange(true)}>keep team sheet</button>
      </div>
    ) : null,
}));

const team = (over: Record<string, unknown> = {}) => ({ teamLead: { id: "t1", name: "Asha" }, members: 4, submissions: 12, submissionsTarget: 20, joinings: 2, joiningsTarget: 0, ...over });
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, page: 1, pageSize: 25, total: items.length, ...over });
const result = (data: unknown, over: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...over });
const onPage = vi.fn();

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-12T19:00:00Z"));
  mocks.role = "BOSS";
  mocks.teams.mockReturnValue(result(page([team()])));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("TeamsList", () => {
  it("asks for the month and page and lists each team with its meters", () => {
    render(<TeamsList month="2026-10" page={2} onPage={onPage} />);
    expect(mocks.teams).toHaveBeenCalledWith({ month: "2026-10", page: 2, pageSize: DEFAULT_PAGE_SIZE });
    expect(screen.getByText("Asha")).toBeTruthy();
    expect(screen.getByText("4")).toBeTruthy();
    expect(screen.getByText("12 of 20")).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: "Asha team submissions: 12 of 20" })).toBeTruthy();
    // A target of 0 is just the number.
    expect(screen.getByText("2")).toBeTruthy();
  });

  it("lets the Owner set a team target for this month and opens the sheet", () => {
    render(<TeamsList month="2026-10" page={1} onPage={onPage} />);
    fireEvent.click(screen.getByRole("button", { name: "Set team target for Asha" }));
    expect(screen.getByTestId("team-sheet").textContent).toContain("Asha");
    fireEvent.click(screen.getByRole("button", { name: "keep team sheet" }));
    expect(screen.getByTestId("team-sheet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "close team sheet" }));
    expect(screen.queryByTestId("team-sheet")).toBeNull();
  });

  it("lets a Manager set it for next month but not for a past month", () => {
    mocks.role = "MANAGER";
    render(<TeamsList month="2026-11" page={1} onPage={onPage} />);
    expect(screen.getByRole("button", { name: "Set team target for Asha" })).toBeTruthy();
    cleanup();
    render(<TeamsList month="2026-09" page={1} onPage={onPage} />);
    expect(screen.queryByRole("button", { name: /Set team target/ })).toBeNull();
  });

  it("gives a Team Lead a read-only table", () => {
    mocks.role = "TL";
    render(<TeamsList month="2026-10" page={1} onPage={onPage} />);
    expect(screen.queryByRole("button", { name: /Set team target/ })).toBeNull();
    expect(screen.queryByText("Actions")).toBeNull();
  });

  it("shows a skeleton while loading, an error sentence, and No access on a 403", () => {
    mocks.teams.mockReturnValue(result(undefined, { isPending: true }));
    const { container } = render(<TeamsList month="2026-10" page={1} onPage={onPage} />);
    expect(container.querySelectorAll("[data-slot=skeleton]")).toHaveLength(3);
    cleanup();
    mocks.teams.mockReturnValue(result(undefined, { error: new ApiError(500, ["Teams are unavailable."]) }));
    render(<TeamsList month="2026-10" page={1} onPage={onPage} />);
    expect(screen.getByText("Teams are unavailable.")).toBeTruthy();
    cleanup();
    mocks.teams.mockReturnValue(result(undefined, { error: new ApiError(403, ["no"]) }));
    render(<TeamsList month="2026-10" page={1} onPage={onPage} />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("explains an empty list", () => {
    mocks.teams.mockReturnValue(result(page([])));
    render(<TeamsList month="2026-10" page={1} onPage={onPage} />);
    expect(screen.getByText("No teams yet")).toBeTruthy();
  });

  it("pages forward and back, and sends a page past the end to the last", () => {
    mocks.teams.mockReturnValue(result(page([team()], { page: 2, total: 60 })));
    render(<TeamsList month="2026-10" page={2} onPage={onPage} />);
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect(onPage).toHaveBeenCalledWith(3);
    cleanup();
    onPage.mockClear();
    mocks.teams.mockReturnValue(result(page([], { page: 5, total: 30 })));
    render(<TeamsList month="2026-10" page={5} onPage={onPage} />);
    expect(onPage).toHaveBeenCalledWith(2);
  });
});
