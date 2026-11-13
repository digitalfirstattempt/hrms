// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { PayrollCostCard } from "./payroll-cost-card";

const q = vi.hoisted(() => ({ usePayrollCost: vi.fn(), useDownloadStatutoryReturn: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

const cost = (over: Record<string, unknown> = {}) => ({
  payslips: 3,
  statutoryPayslips: 0,
  agencyCostPaise: 6500050,
  grossPaise: 5000000,
  earningsPaise: 0,
  unpaidLeavePaise: 0,
  contributions: [],
  ...over,
});
let download: { mutate: ReturnType<typeof vi.fn>; isPending: boolean };

beforeEach(() => {
  vi.clearAllMocks();
  download = { mutate: vi.fn(), isPending: false };
  q.useDownloadStatutoryReturn.mockReturnValue(download);
});
afterEach(cleanup);

describe("PayrollCostCard", () => {
  it("renders nothing while loading", () => {
    q.usePayrollCost.mockReturnValue({ data: undefined });
    const { container } = render(<PayrollCostCard month="2026-10" />);
    expect(container.textContent).toBe("");
  });

  it("renders nothing for a month with no payslips", () => {
    q.usePayrollCost.mockReturnValue({ data: cost({ payslips: 0 }) });
    const { container } = render(<PayrollCostCard month="2026-10" />);
    expect(container.textContent).toBe("");
  });

  it("prints the agency cost and gross from paise, hiding zero rows and statutory downloads", () => {
    q.usePayrollCost.mockReturnValue({ data: cost() });
    render(<PayrollCostCard month="2026-10" />);
    expect(screen.getByRole("region", { name: "Payroll cost for October 2026" })).toBeTruthy();
    expect(screen.getByText("₹65,000.50")).toBeTruthy();
    expect(screen.getByText("Gross pay").nextSibling?.textContent).toBe("₹50,000");
    expect(screen.queryByText("Earnings")).toBeNull();
    expect(screen.queryByText("Unpaid leave")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows earnings, unpaid leave as a negative and each employer contribution", () => {
    q.usePayrollCost.mockReturnValue({
      data: cost({ earningsPaise: 200000, unpaidLeavePaise: 50000, contributions: [{ name: "Employer PF", amountPaise: 180000 }] }),
    });
    render(<PayrollCostCard month="2026-10" />);
    expect(screen.getByText("Earnings").nextSibling?.textContent).toBe("₹2,000");
    expect(screen.getByText("Unpaid leave").nextSibling?.textContent).toBe("-₹500");
    expect(screen.getByText("Employer PF").nextSibling?.textContent).toBe("₹1,800");
  });

  it("offers the three statutory files and downloads the chosen layout", async () => {
    const user = userEvent.setup();
    q.usePayrollCost.mockReturnValue({ data: cost({ statutoryPayslips: 2 }) });
    render(<PayrollCostCard month="2026-10" />);
    expect(screen.getAllByRole("button")).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: /EPFO ECR file/ }));
    const [vars, opts] = download.mutate.mock.calls[0];
    expect(vars).toEqual({ month: "2026-10", layout: "EPFO_ECR" });
    opts.onError(new ApiError(403, ["Only the Owner can download returns."]));
    expect(toast.error).toHaveBeenCalledWith("Only the Owner can download returns.");
  });

  it("disables the downloads while one runs", () => {
    download.isPending = true;
    q.usePayrollCost.mockReturnValue({ data: cost({ statutoryPayslips: 1 }) });
    render(<PayrollCostCard month="2026-10" />);
    for (const button of screen.getAllByRole("button")) expect(button).toHaveProperty("disabled", true);
  });
});
