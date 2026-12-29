// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TargetProgress } from "./target-progress";
import { TopPerformers } from "./top-performers";

const hooks = vi.hoisted(() => ({ useTopPerformers: vi.fn(), useDashboard: vi.fn() }));
vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: "BOSS" }) }));
vi.mock("./manager-queries", () => ({ useTopPerformers: hooks.useTopPerformers }));
vi.mock("./queries", () => ({ useDashboard: hooks.useDashboard }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const board = (teamLeadsRanked: boolean) => (_month: string, role: string) => ({
  isPending: false,
  data: { teamLeadsRanked, items: [{ userId: role, name: role === "TL" ? "Deepa Lead" : "Deepa Rao", rank: 1, joinings: 2, score: 30 }] },
});

describe("TopPerformers (T-2508)", () => {
  it("has no Team leads tab while team leads are not ranked, and never asks for them", () => {
    hooks.useTopPerformers.mockImplementation(board(false));
    render(<TopPerformers />);
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByText("Deepa Rao")).toBeTruthy();
    expect(screen.getByText(/^Recruiters only, ranked by joinings/)).toBeTruthy();
    expect(hooks.useTopPerformers.mock.calls.every(([, role]) => role === "RECRUITER")).toBe(true);
  });

  it("shows the tab while they are", () => {
    hooks.useTopPerformers.mockImplementation(board(true));
    render(<TopPerformers />);
    fireEvent.click(screen.getByRole("tab", { name: "Team leads" }));
    expect(screen.getByText("Deepa Lead")).toBeTruthy();
    expect(screen.getByText(/^Team leads only/)).toBeTruthy();
  });
});

describe("TargetProgress (T-2508)", () => {
  const targets = { month: "2026-12", scope: "CHAIN", includesTeamLeads: false, submissions: 38, submissionsTarget: 50, joinings: 13, joiningsTarget: 20 };
  it.each([
    [{}, /your recruiters together\. Work by anyone else is not counted here\./],
    [{ includesTeamLeads: true }, /your recruiters and team leads together\./],
    [{ scope: "OWN" }, /your numbers$/],
  ])("says whose work it counts: %o", (extra, text) => {
    hooks.useDashboard.mockReturnValue({ isPending: false, data: { targets: { ...targets, ...extra } } });
    render(<TargetProgress />);
    expect(screen.getByText(text)).toBeTruthy();
  });
});
