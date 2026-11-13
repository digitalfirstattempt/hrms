// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import Page from "../page";
import { PerformanceView } from "./performance-view";

const mocks = vi.hoisted(() => ({
  role: "BOSS",
  params: new URLSearchParams(),
  setParams: vi.fn(),
  ranked: false,
  nav: { noItem: false, noAccess: false },
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({
    searchParams: mocks.params,
    get: (k: string) => mocks.params.get(k) ?? "",
    page: Number(mocks.params.get("page")) || 1,
    setParams: mocks.setParams,
  }),
}));
vi.mock("./queries", () => ({ useTeamLeadsRanked: () => mocks.ranked }));
vi.mock("./my-performance", () => ({ MyPerformance: ({ month, role }: { month: string; role: string }) => <div data-testid="mine">{`${role} ${month}`}</div> }));
vi.mock("./leaderboard", () => ({
  Leaderboard: (p: { role: string; month: string; q: string; page: number; sort: string; onSort: (s: "joinings" | "score") => void; onSearch: (q: string) => void; onPage: (n: number) => void }) => (
    <div data-testid="board">
      {`${p.role} ${p.month} q=${p.q} page=${p.page} sort=${p.sort}`}
      <button onClick={() => p.onSort("score")}>sort score</button>
      <button onClick={() => p.onSort("joinings")}>sort joinings</button>
      <button onClick={() => p.onSearch("dee")}>search dee</button>
      <button onClick={() => p.onSearch("")}>clear search</button>
      <button onClick={() => p.onPage(3)}>board page 3</button>
      <button onClick={() => p.onPage(1)}>board page 1</button>
    </div>
  ),
}));
vi.mock("./teams-list", () => ({
  TeamsList: ({ onPage }: { onPage: (n: number) => void }) => (
    <div data-testid="teams">
      <button onClick={() => onPage(2)}>teams page 2</button>
    </div>
  ),
}));
vi.mock("./rewards-list", () => ({
  RewardsList: ({ showRecipient, emptyHint, onPage }: { showRecipient: boolean; emptyHint: string; onPage: (n: number) => void }) => (
    <div data-testid="rewards">
      {`recipient=${showRecipient} hint=${emptyHint}`}
      <button onClick={() => onPage(2)}>rewards page 2</button>
      <button onClick={() => onPage(1)}>rewards page 1</button>
    </div>
  ),
}));
vi.mock("./reward-sheet", () => ({
  RewardSheet: ({ open, month, onOpenChange }: { open: boolean; month: string; onOpenChange: (o: boolean) => void }) =>
    open ? (
      <div data-testid="reward-sheet">
        {month}
        <button onClick={() => onOpenChange(false)}>close reward sheet</button>
      </div>
    ) : null,
}));
vi.mock("@fa/shared", async (importOriginal) => {
  const real = await importOriginal<typeof import("@fa/shared")>();
  return {
    ...real,
    findNavItem: (slug: string, role: never) => (mocks.nav.noItem ? undefined : real.findNavItem(slug, role)),
    canAccess: (role: never, item: never) => (mocks.nav.noAccess ? false : real.canAccess(role, item)),
  };
});

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-12T19:00:00Z"));
  mocks.role = "BOSS";
  mocks.params = new URLSearchParams();
  mocks.ranked = false;
  mocks.nav.noItem = false;
  mocks.nav.noAccess = false;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("PerformanceView access", () => {
  it("renders nothing when the module is not in the role's nav", () => {
    mocks.nav.noItem = true;
    const { container } = render(<PerformanceView />);
    expect(container.textContent).toBe("");
  });

  it("says No access when the role may not open it", () => {
    mocks.nav.noAccess = true;
    render(<PerformanceView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });
});

describe("Recruiter view", () => {
  beforeEach(() => {
    mocks.role = "RECRUITER";
  });

  it("shows only their own month, rank and rewards, in India's month", () => {
    render(<PerformanceView />);
    expect(screen.getByTestId("mine").textContent).toBe("RECRUITER 2026-10");
    expect(screen.getByRole("heading", { name: "Your rewards" })).toBeTruthy();
    expect(screen.getByTestId("rewards").textContent).toContain("recipient=false");
    expect(screen.getByTestId("rewards").textContent).toContain("Rewards and badges your managers give you show up here.");
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("button", { name: /Give reward/ })).toBeNull();
  });

  it("uses a month from the URL and goes back to this month with no param", () => {
    mocks.params = new URLSearchParams("month=2026-08");
    render(<PerformanceView />);
    expect(screen.getByTestId("mine").textContent).toBe("RECRUITER 2026-08");
    fireEvent.click(screen.getByRole("button", { name: "This month" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ month: null, page: null });
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ month: "2026-07", page: null });
  });

  it("ignores a month that is not a month", () => {
    mocks.params = new URLSearchParams("month=banana");
    render(<PerformanceView />);
    expect(screen.getByTestId("mine").textContent).toBe("RECRUITER 2026-10");
  });

  it("pages the rewards through the URL", () => {
    render(<PerformanceView />);
    fireEvent.click(screen.getByRole("button", { name: "rewards page 2" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
    fireEvent.click(screen.getByRole("button", { name: "rewards page 1" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: null });
  });
});

describe("Owner and Manager view", () => {
  it("shows the leaderboard by default with Give reward", () => {
    render(<PerformanceView />);
    expect(screen.getByRole("heading", { name: "Performance" })).toBeTruthy();
    expect(screen.getByTestId("board").textContent).toContain("RECRUITER 2026-10 q= page=1 sort=joinings");
    expect(screen.getByRole("button", { name: /Give reward/ })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Team leads" })).toBeNull();
  });

  it("opens the Give reward sheet on the viewed month and closes it", () => {
    mocks.params = new URLSearchParams("month=2026-09");
    render(<PerformanceView />);
    fireEvent.click(screen.getByRole("button", { name: /Give reward/ }));
    expect(screen.getByTestId("reward-sheet").textContent).toContain("2026-09");
    fireEvent.click(screen.getByRole("button", { name: "close reward sheet" }));
    expect(screen.queryByTestId("reward-sheet")).toBeNull();
  });

  it("reads search, sort and page from the URL", () => {
    mocks.params = new URLSearchParams("q=dee&sort=score&page=2");
    render(<PerformanceView />);
    expect(screen.getByTestId("board").textContent).toContain("q=dee page=2 sort=score");
  });

  it("changes sort, search and page through the URL", () => {
    render(<PerformanceView />);
    fireEvent.click(screen.getByRole("button", { name: "sort score" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ sort: "score", page: null });
    fireEvent.click(screen.getByRole("button", { name: "sort joinings" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ sort: null, page: null });
    fireEvent.click(screen.getByRole("button", { name: "search dee" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "dee", page: null });
    fireEvent.click(screen.getByRole("button", { name: "clear search" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ q: null, page: null });
    fireEvent.click(screen.getByRole("button", { name: "board page 3" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "3" });
    fireEvent.click(screen.getByRole("button", { name: "board page 1" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: null });
  });

  it("switches to the Teams and Rewards tabs, clearing the list state", async () => {
    const user = userEvent.setup();
    render(<PerformanceView />);
    await user.click(screen.getByRole("tab", { name: "Teams" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ tab: "teams", page: null, q: null, sort: null });
    await user.click(screen.getByRole("tab", { name: "Rewards" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ tab: "rewards", page: null, q: null, sort: null });
  });

  it("goes back to the leaderboard by removing the tab param", async () => {
    const user = userEvent.setup();
    mocks.params = new URLSearchParams("tab=rewards");
    render(<PerformanceView />);
    await user.click(screen.getByRole("tab", { name: "Leaderboard" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ tab: null, page: null, q: null, sort: null });
  });

  it("shows teams with paging through the URL", () => {
    mocks.params = new URLSearchParams("tab=teams");
    render(<PerformanceView />);
    expect(screen.getByTestId("teams")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "teams page 2" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
  });

  it("shows rewards with the recipient and a hint that says to give one", () => {
    mocks.params = new URLSearchParams("tab=rewards");
    render(<PerformanceView />);
    expect(screen.getByTestId("rewards").textContent).toContain("recipient=true");
    expect(screen.getByTestId("rewards").textContent).toContain("Give a reward or badge to recognise someone's month.");
    fireEvent.click(screen.getByRole("button", { name: "rewards page 2" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
  });

  it("falls back to the leaderboard for an unknown tab", () => {
    mocks.params = new URLSearchParams("tab=nonsense");
    render(<PerformanceView />);
    expect(screen.getByTestId("board")).toBeTruthy();
  });

  it("offers the team leads' list only when the Owner ranks team leads, and switches to it", async () => {
    const user = userEvent.setup();
    mocks.ranked = true;
    render(<PerformanceView />);
    expect(screen.getByTestId("board").textContent).toContain("RECRUITER");
    await user.click(screen.getByRole("tab", { name: "Team leads" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ group: "tl", page: null, q: null });
  });

  it("goes back to recruiters by dropping the group", async () => {
    const user = userEvent.setup();
    mocks.ranked = true;
    mocks.params = new URLSearchParams("group=tl");
    render(<PerformanceView />);
    await user.click(screen.getByRole("tab", { name: "Recruiters" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ group: null, page: null, q: null });
  });

  it("shows the team leads' board from ?group=tl", () => {
    mocks.ranked = true;
    mocks.params = new URLSearchParams("group=tl");
    render(<PerformanceView />);
    expect(screen.getByTestId("board").textContent).toContain("TL 2026-10");
  });

  it("ignores ?group=tl when team leads are not ranked", () => {
    mocks.params = new URLSearchParams("group=tl");
    render(<PerformanceView />);
    expect(screen.getByTestId("board").textContent).toContain("RECRUITER");
  });

  it("gives a Manager the same rewards hint and button", () => {
    mocks.role = "MANAGER";
    render(<PerformanceView />);
    expect(screen.getByRole("button", { name: /Give reward/ })).toBeTruthy();
  });
});

describe("Team Lead view", () => {
  beforeEach(() => {
    mocks.role = "TL";
  });

  it("has no Give reward and a read-only rewards hint", () => {
    mocks.params = new URLSearchParams("tab=rewards");
    render(<PerformanceView />);
    expect(screen.queryByRole("button", { name: /Give reward/ })).toBeNull();
    expect(screen.getByTestId("rewards").textContent).toContain("Rewards for your team show up here.");
    expect(screen.queryByTestId("reward-sheet")).toBeNull();
  });

  it("shows their own performance only when team leads are ranked, and no group switch", () => {
    render(<PerformanceView />);
    expect(screen.queryByRole("heading", { name: "Your performance" })).toBeNull();
    cleanup();
    mocks.ranked = true;
    mocks.params = new URLSearchParams("group=tl");
    render(<PerformanceView />);
    expect(screen.getByRole("heading", { name: "Your performance" })).toBeTruthy();
    expect(screen.getByTestId("mine").textContent).toBe("TL 2026-10");
    expect(screen.queryByRole("tab", { name: "Team leads" })).toBeNull();
    expect(screen.getByTestId("board").textContent).toContain("RECRUITER");
  });
});

describe("performance page", () => {
  it("renders the view inside the page", () => {
    render(<Page />);
    expect(screen.getByRole("heading", { name: "Performance" })).toBeTruthy();
  });
});
