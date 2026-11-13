// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PayslipDetailDialog } from "./payslip-detail-dialog";
import type { Payslip } from "./queries";

const base = {
  id: "p1",
  code: 3,
  month: "2026-10",
  weekStart: null,
  employee: { name: "Deepa" },
  grossPaise: 5000000,
  earnings: [],
  totalEarningsPaise: 0,
  unpaidLeaveDays: 0,
  unpaidLeavePaise: 0,
  deductions: [],
  deductionsPaise: 0,
  netPaise: 5000000,
  employerContributions: [],
  employerContributionsPaise: 0,
};
const slip = (over: Record<string, unknown> = {}) => ({ ...base, ...over }) as unknown as Payslip;
const onOpenChange = vi.fn();

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("PayslipDetailDialog", () => {
  it("renders nothing without a payslip", () => {
    render(<PayslipDetailDialog payslip={null} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows a plain payslip: gross, zero deductions and net in rupees from paise", () => {
    render(<PayslipDetailDialog payslip={slip()} onOpenChange={onOpenChange} />);
    expect(screen.getByText("PAY-0003")).toBeTruthy();
    expect(screen.getByText("Pay for October 2026.")).toBeTruthy();
    expect(screen.getByText("Gross pay").parentElement?.textContent).toContain("₹50,000.00");
    expect(screen.getByText("Deductions").parentElement?.textContent).toContain("₹0.00");
    expect(screen.getByText("Net pay").parentElement?.textContent).toContain("₹50,000.00");
    expect(screen.queryByText("Total earnings")).toBeNull();
    expect(screen.queryByText("Unpaid leave")).toBeNull();
    expect(screen.queryByText(/Paid by the agency/)).toBeNull();
  });

  it("lists earnings, an incentive, unpaid leave, deductions (incl. TDS) and employer contributions as sent", () => {
    render(
      <PayslipDetailDialog
        onOpenChange={onOpenChange}
        payslip={slip({
          grossPaise: 5000000,
          earnings: [
            { name: "Bonus", kind: "FLAT_PAISE", value: 200000, capPaise: null, amountPaise: 200000 },
            { name: "Incentive", kind: "FLAT_PAISE", value: 0, capPaise: null, amountPaise: 150050, incentive: true },
          ],
          totalEarningsPaise: 350050,
          unpaidLeaveDays: 1,
          unpaidLeavePaise: 166700,
          deductions: [
            { name: "Provident fund", kind: "PERCENT_OF_GROSS", value: 1200, capPaise: 180000, amountPaise: 180000 },
            { name: "Income tax", kind: "PERCENT_OF_GROSS", value: 0, capPaise: null, amountPaise: 300000, tds: true },
          ],
          deductionsPaise: 480000,
          netPaise: 4703350,
          employerContributions: [{ name: "Employer PF", kind: "PERCENT_OF_GROSS", value: 1200, capPaise: null, amountPaise: 600000 }],
          employerContributionsPaise: 600000,
        })}
      />,
    );
    expect(screen.getByText("Bonus").parentElement?.textContent).toContain("₹2,000.00");
    expect(screen.getByText("₹2,000 a month")).toBeTruthy();
    expect(screen.getByText("Approved incentives")).toBeTruthy();
    expect(screen.getByText("Incentive").parentElement?.parentElement?.textContent).toContain("+ ₹1,500.50");
    expect(screen.getByText("Total earnings").parentElement?.textContent).toContain("₹3,500.50");
    expect(screen.getByText("1 day without pay")).toBeTruthy();
    expect(screen.getByText("Unpaid leave").parentElement?.parentElement?.textContent).toContain("− ₹1,667.00");
    expect(screen.getByText("12% of gross pay, at most ₹1,800 a month")).toBeTruthy();
    expect(screen.getByText("On the projected yearly income")).toBeTruthy();
    expect(screen.getByText("Total deductions").parentElement?.textContent).toContain("− ₹4,800.00");
    expect(screen.getByText("Net pay").parentElement?.textContent).toContain("₹47,033.50");
    expect(screen.getByText("Paid by the agency on top of this pay. Not taken from net pay.")).toBeTruthy();
    expect(screen.getByText("Total employer contributions").parentElement?.textContent).toContain("₹6,000.00");
  });

  it("says days for several unpaid days and uses the week for a weekly payslip", () => {
    render(<PayslipDetailDialog payslip={slip({ unpaidLeaveDays: 3, unpaidLeavePaise: 1000, weekStart: "2026-10-05" })} onOpenChange={onOpenChange} />);
    expect(screen.getByText("3 days without pay")).toBeTruthy();
    expect(screen.getByText("Pay for the week of 5 Oct 2026.")).toBeTruthy();
  });

  it("Close asks the dialog to close", async () => {
    const user = userEvent.setup();
    render(<PayslipDetailDialog payslip={slip()} onOpenChange={onOpenChange} />);
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getAllByRole("button", { name: "Close" })[0]!);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
