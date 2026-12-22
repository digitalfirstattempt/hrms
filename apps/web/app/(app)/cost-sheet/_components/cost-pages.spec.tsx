// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CostSheetView } from "./cost-sheet-view";
import { FundingView } from "./funding-view";

const people = { headcount: 7, payslipCount: 4, settlementCount: 3, weeklyCount: 1, unpaidCount: 0 };
const cost = {
  ...people, approvedTimesheets: 0, grossPaise: 11_200_000, benefitsPaise: 0, adjustmentsPaise: -321_759, employerContributionsPaise: 0,
  settlementPaise: 1_800_000, totalCostPaise: 12_678_241, weeklyPaise: 700_000,
};
const funding = {
  ...people, netPayPaise: 10_878_241, employerCostPaise: 0, settlementNetPaise: 1_800_000, requiredPaise: 12_678_241, advanceBalancePaise: 0, prefundedPaise: 0, fundsPaise: 0,
  shortagePaise: 12_678_241, surplusPaise: 0, disbursedPaise: 0, exposurePaise: 0, shortClients: 1, promisedPaise: 0, expectedPaise: 0, uncoveredPaise: 12_678_241,
};
const client = { clientId: "c1", clientName: "Deepa Alpha", clientCode: 1 };
const page = { total: 1, page: 1, pageSize: 20, month: "2026-12" };
vi.mock("./queries", () => {
  const idle = () => ({ mutate: vi.fn(), isPending: false });
  return {
    useCostSheet: () => ({ data: { ...page, items: [{ ...client, site: "Pune", ...cost }], totals: cost, undeployed: { people: 0, costPaise: 0 } }, isPending: false, error: null }),
    usePayrollFunding: () => ({ data: { ...page, items: [{ ...client, nextPromiseOn: null, ...funding }], totals: funding, payoutOn: "2027-01-07", alertDays: 5 }, isPending: false, error: null }),
    useDownloadCostSheet: idle,
    useDownloadPayrollFunding: idle,
  };
});
vi.mock("./funding-promises-dialog", () => ({ FundingPromisesDialog: () => null }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "BOSS" }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams("month=2026-12"), page: 1, setParams: vi.fn() }) }));

beforeEach(installDomPolyfills);
afterEach(cleanup);
const row = () => screen.getByRole("row", { name: /Deepa Alpha/ });

describe("CostSheetView (T-2508, D-22508b)", () => {
  it("shows settlements in their own column and calls nobody paid another way unpaid (CL-4)", () => {
    render(<CostSheetView />);
    expect(screen.getByRole("columnheader", { name: "Settlements" })).toBeTruthy();
    expect(within(row()).getByText("₹18,000")).toBeTruthy();
    expect(within(row()).getByText(/3 settled · 1 paid weekly, not in the cost/)).toBeTruthy();
    expect(screen.queryByText(/without a payslip/)).toBeNull();
    expect(screen.getByText("7 of 7")).toBeTruthy();
  });

  it("says how people are counted and what the total leaves out (CL-13, PE-12)", () => {
    render(<CostSheetView />);
    expect(screen.getByText(/Someone who moved between sites counts at each of them and once in the total\. Weekly pay of ₹7,000 for 1 person is not in the total\./)).toBeTruthy();
  });
});

describe("FundingView (T-2508, D-22508b)", () => {
  it("shows the settlements inside what is needed, and names the billing month (CL-5)", () => {
    render(<FundingView />);
    expect(within(row()).getByText("Settlements ₹18,000")).toBeTruthy();
    expect(screen.getByText(/staffing invoices for this billing month have already paid/)).toBeTruthy();
  });
});
