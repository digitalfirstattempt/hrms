// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PayrollCostCard } from "./payroll-cost-card";

const cost = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock("./queries", () => ({ usePayrollCost: () => cost, useDownloadStatutoryReturn: () => ({ mutate: vi.fn(), isPending: false }) }));

const report = (over: object) => ({
  month: "2026-12", payslips: 15, statutoryPayslips: 0, grossPaise: 34_700_000, earningsPaise: 500_000, unpaidLeavePaise: 321_759, deductionsPaise: 0,
  netPaise: 0, employerContributionsPaise: 0, settlements: 3, settlementPaise: 3_500_000, agencyCostPaise: 38_378_241, contributions: [], ...over,
});

afterEach(cleanup);

describe("PayrollCostCard (T-2508, D-22508b)", () => {
  it("shows final settlements as a line of the cost", () => {
    cost.data = report({});
    render(<PayrollCostCard month="2026-12" />);
    expect(screen.getByText("₹3,83,782.41")).toBeTruthy();
    expect(screen.getByText("Final settlements (3)").nextElementSibling?.textContent).toBe("₹35,000");
  });

  it("stays for a month that only settled people, and shows no settlement line without one", () => {
    cost.data = report({ payslips: 0 });
    const { rerender } = render(<PayrollCostCard month="2026-12" />);
    expect(screen.getByText("Final settlements (3)")).toBeTruthy();
    cost.data = report({ settlements: 0, settlementPaise: 0 });
    rerender(<PayrollCostCard month="2026-12" />);
    expect(screen.queryByText(/Final settlements/)).toBeNull();
  });

  it("is hidden when the month paid nobody", () => {
    cost.data = report({ payslips: 0, settlements: 0 });
    const { container } = render(<PayrollCostCard month="2026-12" />);
    expect(container.textContent).toBe("");
  });
});
