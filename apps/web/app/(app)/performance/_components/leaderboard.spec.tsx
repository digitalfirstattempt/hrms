// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { Leaderboard } from "./leaderboard";

vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: "BOSS" }) }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./activity-sheet", () => ({ ActivitySheet: () => null }));
vi.mock("./target-sheet", () => ({ TargetSheet: () => null }));
vi.mock("./queries", () => ({
  useLeaderboard: () => ({
    isPending: false,
    isFetching: false,
    error: null,
    data: {
      page: 1,
      pageSize: 20,
      total: 1,
      points: { submission: 1, interview: 2, selection: 5, joining: 10 },
      items: [
        {
          rank: 2,
          userId: "r1",
          name: "Deepa Rao",
          reportsTo: null,
          submissions: 3,
          joinings: 1,
          interviews: 17,
          selections: 2,
          score: 57,
          badges: ["TOP_OF_MONTH"],
          submissionsTarget: 0,
          joiningsTarget: 0,
          todaySubmissions: 0,
          todayJoinings: 0,
          dailySubmissionsTarget: 0,
          dailyJoiningsTarget: 0,
          activity: { calls: 0, lineups: 0, interviews: 0, selections: 0 },
        },
      ],
    },
  }),
}));
beforeEach(installDomPolyfills);
afterEach(cleanup);

describe("Leaderboard (T-2508)", () => {
  it("names the hand-typed columns, the group it ranks and a badge that agrees with the rank", () => {
    render(<Leaderboard role="RECRUITER" month="2026-12" q="" page={1} sort="joinings" onSearch={vi.fn()} onSort={vi.fn()} onPage={vi.fn()} />);
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toEqual(expect.arrayContaining(["Logged calls", "Logged lineups", "Logged interviews", "Logged selections"]));
    expect(screen.getByText(/Only recruiters are ranked here/)).toBeTruthy();
    // Rank 2 by joinings may hold the top score.
    expect(screen.getByText("Top score")).toBeTruthy();
    expect(screen.queryByText("Top of the month")).toBeNull();
  });
});
