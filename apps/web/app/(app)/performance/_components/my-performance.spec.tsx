// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { MyPerformance } from "./my-performance";

const q = vi.hoisted(() => ({ useMyPerformance: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("@/lib/api/client", () => ({ api: {} }));

const mine = (over: Record<string, unknown> = {}) => ({
  score: 42,
  submissions: 8,
  interviews: 1,
  selections: 2,
  joinings: 3,
  submissionsTarget: 10,
  joiningsTarget: 4,
  todaySubmissions: 1,
  todayJoinings: 0,
  dailySubmissionsTarget: 2,
  dailyJoiningsTarget: 1,
  rank: 2,
  outOf: 5,
  badges: ["FIRST_JOINING"],
  points: { submission: 1, interview: 2, selection: 5, joining: 10 },
  ...over,
});
const loaded = (data: unknown) => ({ data, isPending: false, error: null });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  q.useMyPerformance.mockReturnValue(loaded(mine()));
});
afterEach(cleanup);

describe("MyPerformance", () => {
  it("asks for the month it is given", () => {
    render(<MyPerformance month="2026-10" role="RECRUITER" />);
    expect(q.useMyPerformance).toHaveBeenCalledWith("2026-10");
  });

  it("shows the score, what it is made of, the badges and the rank", () => {
    render(<MyPerformance month="2026-10" role="RECRUITER" />);
    expect(screen.getByLabelText("Your score").textContent).toBe("42");
    expect(screen.getByText(/8 submissions, 1 interview, 2 selections, 3 joinings\. 1 point per submission/)).toBeTruthy();
    expect(screen.getByText("First joining")).toBeTruthy();
    expect(screen.getByText("2nd of 5")).toBeTruthy();
    expect(screen.getByText(/Among the recruiters who report to your team lead/)).toBeTruthy();
  });

  it("shows targets with their meters", () => {
    render(<MyPerformance month="2026-10" role="RECRUITER" />);
    expect(screen.getByRole("progressbar", { name: "Submissions: 8 of 10" })).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: "Joinings: 3 of 4" })).toBeTruthy();
    expect(screen.getByText("Candidates put forward, against your target.")).toBeTruthy();
    expect(screen.getByText("Candidates who joined, against your target.")).toBeTruthy();
    expect(screen.getByText(/against your daily goals\./)).toBeTruthy();
  });

  it("says so when no target is set", () => {
    q.useMyPerformance.mockReturnValue(loaded(mine({ submissionsTarget: 0, joiningsTarget: 0, dailySubmissionsTarget: 0, dailyJoiningsTarget: 0 })));
    render(<MyPerformance month="2026-10" role="RECRUITER" />);
    expect(screen.getByText("Candidates put forward. No target set.")).toBeTruthy();
    expect(screen.getByText("Candidates who joined. No target set.")).toBeTruthy();
    expect(screen.getByText(/\(none set\)\./)).toBeTruthy();
  });

  it("names the team leads' group for a Team Lead", () => {
    render(<MyPerformance month="2026-10" role="TL" />);
    expect(screen.getByText(/Among the team leads who report to your manager/)).toBeTruthy();
  });

  it("shows a skeleton while loading and the API's sentence on failure", () => {
    q.useMyPerformance.mockReturnValue({ data: undefined, isPending: true, error: null });
    const { container } = render(<MyPerformance month="2026-10" role="RECRUITER" />);
    expect(container.querySelectorAll("[data-slot=skeleton]")).toHaveLength(4);
    cleanup();
    q.useMyPerformance.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Performance is unavailable."]) });
    render(<MyPerformance month="2026-10" role="RECRUITER" />);
    expect(screen.getByText("Performance is unavailable.")).toBeTruthy();
  });
});
