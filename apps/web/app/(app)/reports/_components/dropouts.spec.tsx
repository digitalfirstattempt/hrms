// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DropoutsTab } from "./dropouts";

vi.mock("@/lib/pipeline-config", async () => {
  const { STAGE_LABEL } = await import("@fa/shared");
  return { useStageName: () => (stage: keyof typeof STAGE_LABEL) => STAGE_LABEL[stage] };
});

const hooks = vi.hoisted(() => ({ useDropouts: vi.fn() }));
vi.mock("./queries", () => ({ useDropouts: hooks.useDropouts }));
vi.mock("./saved-filters", () => ({ SavedFilters: () => null }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({ searchParams: new URLSearchParams(), page: 1, setParams: vi.fn() }),
}));

const body = {
  from: "2026-11-01",
  to: "2026-11-03",
  generatedAt: "2026-11-03T00:00:00.000Z",
  noShows: {
    decided: 5,
    noShows: 2,
    noShowPercent: 40,
    cancelled: 1,
    notRescheduledDecided: 3,
    rescheduledDecided: 2,
    rescheduledNoShows: 1,
    rescheduledNoShowPercent: 50,
    notRescheduledNoShowPercent: 33.3,
    movesPerRescheduled: 1.5,
    rounds: [{ round: 1, decided: 5, noShows: 2, noShowPercent: 40 }],
  },
  dropped: 2,
  reasons: [
    { reasonId: "a", label: "Better offer", count: 1, percent: 50 },
    { reasonId: null, label: null, count: 1, percent: 50 },
  ],
  leakage: [{ stage: "SCREENING", count: 2, percent: 100 }],
};

function setup(result: Record<string, unknown>) {
  hooks.useDropouts.mockReturnValue({ data: undefined, error: null, isPending: false, isFetching: false, ...result });
  render(<DropoutsTab />);
}

beforeEach(() => {
  installDomPolyfills();
  hooks.useDropouts.mockReset();
});
afterEach(cleanup);

describe("DropoutsTab", () => {
  it("prints the API's rates, reasons and stages", () => {
    setup({ data: body });
    expect(screen.getByText("40.0%", { selector: "p, div" })).toBeTruthy();
    expect(screen.getByText("Moved to a new time")).toBeTruthy();
    expect(screen.getByText("Round 1")).toBeTruthy();
    expect(screen.getByText("Better offer")).toBeTruthy();
    expect(screen.getByText("No reason given")).toBeTruthy();
    expect(screen.getByText("Screening")).toBeTruthy();
    expect(screen.getByText(/moved 1.5 times/)).toBeTruthy();
  });

  it("shows a dash where there was nothing to divide and the empty state for a quiet period", () => {
    setup({ data: { ...body, noShows: { ...body.noShows, decided: 0, noShows: 0, noShowPercent: null, cancelled: 0 }, dropped: 0, reasons: [], leakage: [] } });
    expect(screen.getByText("No interviews or drops in this period")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });
});
