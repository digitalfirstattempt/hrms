// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PayrollView } from "./payroll-view";

const mocks = vi.hoisted(() => ({ search: "" }));
const payslip = {
  id: "p1", code: 7, month: "2026-12", weekStart: null, grossPaise: 1_600_000, earningsPaise: 0, unpaidLeavePaise: 0, deductionsPaise: 0, netPaise: 1_600_000, replaces: null,
  employee: { name: "Deepa", role: "RECRUITER", designation: null }, partMonth: { from: "2026-12-14", to: "2026-12-31", paidDays: 16, workingDays: 27 },
};
vi.mock("./queries", () => ({
  usePayslips: () => ({ data: { items: [payslip], total: 1, page: 1, pageSize: 20, totalGrossPaise: 1_600_000 }, isPending: false, error: null }),
  useDownloadPayslip: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("./disbursement-tab", () => ({ DisbursementTab: () => null }));
vi.mock("./payroll-cost-card", () => ({ PayrollCostCard: () => null }));
vi.mock("./run-payroll-dialog", () => ({ RunPayrollDialog: () => null }));
vi.mock("./void-payslip-dialog", () => ({ VoidPayslipDialog: () => null }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "BOSS" }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams(mocks.search), page: 1, setParams: vi.fn() }) }));

beforeEach(installDomPolyfills);
afterEach(cleanup);

describe("PayrollView (T-2508)", () => {
  it.each([
    ["month=2026-12&q=deepa", 'Gross pay on payslips for December 2026, matching "deepa"'],
    ["month=2026-12", "Gross pay on payslips for December 2026"],
    ["", "Gross pay on payslips, all months"],
  ])("labels the gross total by what it adds up: %s (PE-10)", (search, label) => {
    mocks.search = search;
    render(<PayrollView />);
    expect(screen.getByText(label)).toBeTruthy();
  });

  it("shows the days a part-month payslip pays (PE-8)", () => {
    render(<PayrollView />);
    expect(screen.getByText("14 Dec 2026 to 31 Dec 2026 · 16 of 27 working days")).toBeTruthy();
  });
});
