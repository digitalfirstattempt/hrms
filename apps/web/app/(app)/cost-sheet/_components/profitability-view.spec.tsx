// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ProfitabilityView } from "./profitability-view";

const mocks = vi.hoisted(() => ({ search: "", mutate: vi.fn() }));
const figures = {
  headcount: 2, payslipCount: 1, settlementCount: 1, weeklyCount: 0, unpaidCount: 0,
  invoicedPaise: 0, writtenOffPaise: 0, noteAdjustmentPaise: 0, expectedFeePaise: 0, revenuePaise: 0,
  payrollCostPaise: 1_800_000, employerCostPaise: 0, settlementPaise: 1_700_000, totalCostPaise: 3_500_000,
  extrasCostPaise: 0, extrasMarkupPaise: 0, feeMarginPaise: -3_500_000, marginBasisPoints: null, outstandingPaise: 0,
};
vi.mock("./queries", () => ({
  usePayrollProfitability: () => ({
    data: { items: [{ ...figures, clientId: "c1", clientName: "Deepa Traders", clientCode: 7, sites: "Pune", siteCount: 1, site: null }], total: 1, page: 1, pageSize: 20, totals: figures },
    isPending: false,
    error: null,
  }),
  useDownloadPayrollProfitability: () => ({ mutate: mocks.mutate, isPending: false }),
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "BOSS" }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams(`month=2026-12${mocks.search}`), page: 1, setParams: vi.fn() }) }));

beforeEach(installDomPolyfills);
afterEach(() => {
  cleanup();
  mocks.search = "";
  mocks.mutate.mockReset();
});

describe("ProfitabilityView (T-2508, D-22508b)", () => {
  it("shows settlements in their own column and in the total cost", () => {
    render(<ProfitabilityView />);
    expect(screen.getByRole("columnheader", { name: "Settlements" })).toBeTruthy();
    const row = screen.getByRole("row", { name: /Deepa Traders/ });
    expect(within(row).getByText("₹17,000")).toBeTruthy();
    expect(within(row).getByText(/1 settled/)).toBeTruthy();
    expect(within(row).queryByText(/without a payslip/)).toBeNull();
    expect(screen.getByText("Total cost").parentElement?.parentElement?.textContent).toContain("₹35,000");
  });

  it("calls the outstanding figure by its billing month (CL-5)", () => {
    render(<ProfitabilityView />);
    expect(screen.getAllByText("Outstanding by billing month")).toHaveLength(2);
    expect(screen.queryByText(/dated in this month/)).toBeNull();
  });

  it.each([
    ["", undefined],
    ["&bySite=1", true],
  ])("exports the grouping on screen (%s, CL-6)", async (search, bySite) => {
    mocks.search = search;
    render(<ProfitabilityView />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Export CSV" }));
    expect(mocks.mutate.mock.calls[0][0]).toEqual({ month: "2026-12", q: undefined, bySite, format: "CSV" });
  });
});
