// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { RecruiterWorkloadTab } from "./recruiter-workload";

vi.mock("@/lib/pipeline-config", async () => {
  const { STAGE_LABEL } = await import("@fa/shared");
  return { useStageName: () => (stage: keyof typeof STAGE_LABEL) => STAGE_LABEL[stage] };
});

const hooks = vi.hoisted(() => ({ useRecruiterWorkload: vi.fn() }));
vi.mock("./queries", () => ({ useRecruiterWorkload: hooks.useRecruiterWorkload }));
vi.mock("./saved-filters", () => ({ SavedFilters: () => null }));
vi.mock("./job-capacity-dialog", () => ({ JobCapacityDialog: () => null }));
const session = vi.hoisted(() => ({ role: "MANAGER" }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: session.role }) }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({ searchParams: new URLSearchParams(), page: 1, setParams: vi.fn() }),
}));

const row = { id: "r1", name: "Deepa Recruiter", teamLead: null, openJobs: 7, activeCandidates: 3, capacity: 5, ownCapacity: null, loadPercent: 140, level: "OVER" };
const body = { capacity: 5, generatedAt: "2026-11-02T00:00:00.000Z", items: [row], total: 1, page: 1, pageSize: 20, overCapacity: 1, openJobs: 7, activeCandidates: 3, unassignedJobs: 2 };

function setup(result: Record<string, unknown>) {
  hooks.useRecruiterWorkload.mockReturnValue({ data: undefined, error: null, isPending: false, isFetching: false, ...result });
  render(<RecruiterWorkloadTab />);
}

beforeEach(() => {
  installDomPolyfills();
  hooks.useRecruiterWorkload.mockReset();
  session.role = "MANAGER";
});
afterEach(cleanup);

describe("RecruiterWorkloadTab", () => {
  it("shows four cards and the row with its level once loaded", () => {
    setup({ data: body });
    expect(screen.getByText("Recruiters")).toBeTruthy();
    expect(screen.getByText("Over capacity", { selector: "p" })).toBeTruthy();
    expect(screen.getByText("Job assignments")).toBeTruthy();
    expect(screen.getByText("Open jobs with nobody")).toBeTruthy();
    expect(screen.getByText("Deepa Recruiter")).toBeTruthy();
    expect(screen.getByText("7 of 5")).toBeTruthy();
    expect(screen.getByText("Over capacity", { selector: "span" })).toBeTruthy();
  });

  it("measures each row against its own capacity, with a pencil for the Owner and Managers only (T-2070)", () => {
    setup({ data: { ...body, items: [{ ...row, capacity: 9, ownCapacity: 9, loadPercent: 77.8, level: "AVAILABLE" }] } });
    expect(screen.getByText("7 of 9")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set the capacity of Deepa Recruiter" })).toBeTruthy();
    cleanup();
    session.role = "TL";
    setup({ data: body });
    expect(screen.queryByRole("button", { name: "Set the capacity of Deepa Recruiter" })).toBeNull();
  });

  it("shows three cards for a Team Lead, whose unassigned count is null", () => {
    setup({ data: { ...body, unassignedJobs: null } });
    expect(screen.queryByText("Open jobs with nobody")).toBeNull();
    expect(screen.getByText("Job assignments")).toBeTruthy();
  });

  it("keeps the unassigned card out until data arrives, so nothing shifts in", () => {
    setup({ isPending: true });
    expect(screen.queryByText("Open jobs with nobody")).toBeNull();
    expect(screen.getByText("Recruiters")).toBeTruthy();
  });
});
