// @vitest-environment jsdom
import type { Role } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { IncentivesTab } from "./incentives-tab";

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams(), page: 1 }) }));
vi.mock("./expected-incentives", () => ({ ExpectedIncentives: () => <div data-testid="expected" /> }));
vi.mock("@/components/patterns/earnings-tiles", () => ({ EarningsTiles: () => null }));
vi.mock("./pay-sheet", () => ({ PaySheet: () => null }));
vi.mock("./reason-dialog", () => ({ ReasonDialog: () => null }));
vi.mock("./queries", () => ({
  useIncentives: () => ({ data: { items: [], total: 0, page: 1, pageSize: 20, totals: { pendingPaise: 0, approvedPaise: 0, paidPaise: 0 } }, isPending: false, error: null, isFetching: false }),
  useMyIncentiveEarnings: () => ({ data: undefined, isPending: false, error: null }),
  useApproveIncentive: () => ({ mutate: vi.fn(), isPending: false }),
}));

describe("IncentivesTab: the Expected section (T-2514)", () => {
  beforeEach(installDomPolyfills);
  afterEach(cleanup);

  it.each<[Role, number]>([
    ["RECRUITER", 1],
    ["TL", 1],
    ["MANAGER", 1],
    ["BOSS", 1],
    ["ACCOUNTS", 0],
  ])("a %s gets it %i times: Accounts reads raised incentives only", (role, times) => {
    render(<IncentivesTab role={role} setParams={vi.fn()} />);
    expect(screen.queryAllByTestId("expected")).toHaveLength(times);
  });

  it("points an empty list to the Expected section", () => {
    render(<IncentivesTab role="RECRUITER" setParams={vi.fn()} />);
    expect(screen.getByText("An incentive is raised on its due day. Until then it shows under Expected.")).toBeTruthy();
  });
});
