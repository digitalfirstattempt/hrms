// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PayrollView } from "./payroll-view";

const mocks = vi.hoisted(() => ({
  role: "BOSS",
  params: new URLSearchParams(),
  setParams: vi.fn(),
  payslips: vi.fn(),
  download: { mutate: vi.fn(), isPending: false, variables: undefined as { id: string } | undefined },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({ searchParams: mocks.params, page: Number(mocks.params.get("page")) || 1, setParams: mocks.setParams }),
}));
vi.mock("./queries", () => ({ usePayslips: (p: unknown) => mocks.payslips(p), useDownloadPayslip: () => mocks.download }));
vi.mock("./disbursement-tab", () => ({ DisbursementTab: () => <div data-testid="disbursement-tab" /> }));
vi.mock("./payroll-cost-card", () => ({ PayrollCostCard: ({ month }: { month: string }) => <div data-testid="cost-card">{month}</div> }));
vi.mock("./payslip-detail-dialog", () => ({
  PayslipDetailDialog: ({ payslip, onOpenChange }: { payslip: { code: number } | null; onOpenChange: (o: boolean) => void }) =>
    payslip ? (
      <div data-testid="detail-dialog">
        detail {payslip.code}
        <button onClick={() => onOpenChange(false)}>close detail</button>
        <button onClick={() => onOpenChange(true)}>keep detail</button>
      </div>
    ) : null,
}));
vi.mock("./void-payslip-dialog", () => ({
  VoidPayslipDialog: ({ payslip, onOpenChange }: { payslip: { code: number } | null; onOpenChange: (o: boolean) => void }) =>
    payslip ? (
      <div data-testid="void-dialog">
        void {payslip.code}
        <button onClick={() => onOpenChange(false)}>close void</button>
      </div>
    ) : null,
}));
vi.mock("./run-payroll-dialog", () => ({
  RunPayrollDialog: ({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: (m: string) => void }) =>
    open ? (
      <div data-testid="run-dialog">
        <button onClick={() => onDone("2026-09")}>finish run</button>
        <button onClick={() => onOpenChange(false)}>close run</button>
      </div>
    ) : null,
}));

const slip = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  code: 1,
  month: "2026-10",
  weekStart: null,
  grossPaise: 5000000,
  earningsPaise: 0,
  deductionsPaise: 0,
  netPaise: 5000000,
  replaces: null,
  employee: { name: "Deepa", designation: "Recruiter lead", role: "RECRUITER" },
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, page: 1, pageSize: 20, total: items.length, totalGrossPaise: 7500000, ...over });
const result = (data: unknown, over: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...over });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.role = "BOSS";
  mocks.params = new URLSearchParams();
  mocks.download.isPending = false;
  mocks.download.variables = undefined;
  mocks.payslips.mockReturnValue(result(page([slip()])));
});
afterEach(cleanup);

describe("PayrollView access", () => {
  it("lets a Recruiter know they have no access, without calling the API", () => {
    mocks.role = "RECRUITER";
    render(<PayrollView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.getByText(/Recruiter can't open Payroll/)).toBeTruthy();
    expect(mocks.payslips).not.toHaveBeenCalled();
  });

  it("opens for Accounts", () => {
    mocks.role = "ACCOUNTS";
    render(<PayrollView />);
    expect(screen.getByRole("button", { name: /Run payroll/ })).toBeTruthy();
  });
});

describe("PayrollView payslip list", () => {
  it("shows each payslip with amounts in INR from paise and the gross total", () => {
    mocks.payslips.mockReturnValue(
      result(page([slip({ grossPaise: 5000000, earningsPaise: 150050, deductionsPaise: 480000, netPaise: 4670050 })], { totalGrossPaise: 5000000 })),
    );
    render(<PayrollView />);
    const row = screen.getByText("Deepa").closest("tr")!;
    expect(within(row).getByText("PAY-0001")).toBeTruthy();
    expect(within(row).getByText(/Recruiter lead/)).toBeTruthy();
    expect(within(row).getByText("October 2026")).toBeTruthy();
    expect(within(row).getByText("₹50,000")).toBeTruthy();
    expect(within(row).getByText("+ ₹1,500.50")).toBeTruthy();
    expect(within(row).getByText("− ₹4,800")).toBeTruthy();
    expect(within(row).getByText("₹46,700.50")).toBeTruthy();
    expect(screen.getByText("Gross pay, all months")).toBeTruthy();
    expect(screen.getAllByText("₹50,000").length).toBeGreaterThan(1);
  });

  it("falls back to the role, dashes for zero earnings and deductions, and a week label", () => {
    mocks.payslips.mockReturnValue(result(page([slip({ employee: { name: "Deepa", designation: null, role: "MANAGER" }, weekStart: "2026-10-05" })])));
    render(<PayrollView />);
    expect(screen.getByText(/Manager/)).toBeTruthy();
    expect(screen.getByText("Week of 5 Oct 2026")).toBeTruthy();
    expect(screen.getAllByText("–")).toHaveLength(2);
  });

  it("notes a re-issued payslip and who voided the first", () => {
    mocks.payslips.mockReturnValue(result(page([slip({ replaces: { code: 4, reason: "Wrong salary", voidedBy: { name: "Deepa" } } })])));
    render(<PayrollView />);
    expect(screen.getByText(/Re-issues/).textContent).toContain("PAY-0004");
    expect(screen.getByText(/Re-issues/).textContent).toContain("voided by Deepa");
    expect(screen.getByText(/Re-issues/).getAttribute("title")).toBe("Voided: Wrong salary");
  });

  it("sends the URL's search, month and page to the API", () => {
    mocks.params = new URLSearchParams("q=deepa&month=2026-09&page=2");
    render(<PayrollView />);
    expect(mocks.payslips).toHaveBeenCalledWith({ q: "deepa", month: "2026-09", page: 2, pageSize: 20 });
    expect(screen.getByText("Gross pay for September 2026")).toBeTruthy();
    expect(screen.getByTestId("cost-card").textContent).toBe("2026-09");
  });

  it("ignores a month in the URL that is not YYYY-MM", () => {
    mocks.params = new URLSearchParams("month=nonsense");
    render(<PayrollView />);
    expect(mocks.payslips).toHaveBeenCalledWith({ q: undefined, month: undefined, page: 1, pageSize: 20 });
  });

  it("searching and filtering by month change the URL and reset the page", async () => {
    const user = userEvent.setup();
    render(<PayrollView />);
    await user.type(screen.getByRole("textbox", { name: "Search payslips" }), "  Deepa {Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "Deepa", page: null });
    fireEvent.change(screen.getByLabelText("Filter by month"), { target: { value: "2026-08" } });
    expect(mocks.setParams).toHaveBeenCalledWith({ month: "2026-08", page: null });
  });

  it("shows a skeleton while loading", () => {
    mocks.payslips.mockReturnValue(result(undefined, { isPending: true }));
    const { container } = render(<PayrollView />);
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBe(5);
  });

  it("shows the API error, and the No access state for a 403", () => {
    mocks.payslips.mockReturnValue(result(undefined, { error: new ApiError(500, ["Database down."]) }));
    const { unmount } = render(<PayrollView />);
    expect(screen.getByText("Database down.")).toBeTruthy();
    unmount();
    mocks.payslips.mockReturnValue(result(undefined, { error: new ApiError(403, ["Forbidden"]) }));
    render(<PayrollView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("empty list: invites running payroll; with filters it says nothing matches", () => {
    mocks.payslips.mockReturnValue(result(page([])));
    const { unmount } = render(<PayrollView />);
    expect(screen.getByText("No payslips yet")).toBeTruthy();
    expect(screen.getByText("Run payroll for a month to write everyone's payslips.")).toBeTruthy();
    unmount();
    mocks.params = new URLSearchParams("q=zzz");
    render(<PayrollView />);
    expect(screen.getByText("No payslips match these filters")).toBeTruthy();
  });

  it("pages forward and back through the URL", async () => {
    const user = userEvent.setup();
    mocks.payslips.mockReturnValue(result(page([slip()], { total: 45 })));
    render(<PayrollView />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
    cleanup();
    mocks.params = new URLSearchParams("page=2");
    mocks.payslips.mockReturnValue(result(page([slip()], { total: 45, page: 2 })));
    render(<PayrollView />);
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: null });
  });

  it("jumps back to the last page when the URL is past the end", () => {
    mocks.params = new URLSearchParams("page=9");
    mocks.payslips.mockReturnValue(result(page([], { page: 9, total: 45 })));
    render(<PayrollView />);
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "3" });
  });
});

describe("PayrollView row actions", () => {
  it("View opens the detail dialog, and closing it clears it", async () => {
    const user = userEvent.setup();
    render(<PayrollView />);
    await user.click(screen.getByRole("button", { name: /View payslip PAY-0001 for Deepa, October 2026/ }));
    expect(screen.getByTestId("detail-dialog").textContent).toContain("detail 1");
    await user.click(screen.getByRole("button", { name: "keep detail" }));
    expect(screen.getByTestId("detail-dialog")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close detail" }));
    expect(screen.queryByTestId("detail-dialog")).toBeNull();
  });

  it("Void opens the void dialog for that payslip", async () => {
    const user = userEvent.setup();
    render(<PayrollView />);
    await user.click(screen.getByRole("button", { name: /Void payslip PAY-0001/ }));
    expect(screen.getByTestId("void-dialog").textContent).toContain("void 1");
    await user.click(screen.getByRole("button", { name: "close void" }));
    expect(screen.queryByTestId("void-dialog")).toBeNull();
  });

  it("PDF downloads the payslip and toasts the API's sentence on failure", async () => {
    const user = userEvent.setup();
    render(<PayrollView />);
    await user.click(screen.getByRole("button", { name: /Download payslip PAY-0001/ }));
    const [payslip, opts] = mocks.download.mutate.mock.calls[0];
    expect(payslip.id).toBe("p1");
    opts.onError(new ApiError(404, ["No such payslip."]));
    expect(toast.error).toHaveBeenCalledWith("No such payslip.");
  });

  it("disables the PDF button only for the payslip being downloaded", () => {
    mocks.payslips.mockReturnValue(result(page([slip(), slip({ id: "p2", code: 2 })])));
    mocks.download.isPending = true;
    mocks.download.variables = { id: "p2" };
    render(<PayrollView />);
    expect(screen.getByRole("button", { name: /Download payslip PAY-0001/ })).toHaveProperty("disabled", false);
    expect(screen.getByRole("button", { name: /Download payslip PAY-0002/ })).toHaveProperty("disabled", true);
  });
});

describe("PayrollView run payroll", () => {
  it("opens the run dialog and, when done, shows that month", async () => {
    const user = userEvent.setup();
    render(<PayrollView />);
    await user.click(screen.getByRole("button", { name: /Run payroll/ }));
    await user.click(screen.getByRole("button", { name: "finish run" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ month: "2026-09", q: null, page: null });
    await user.click(screen.getByRole("button", { name: "close run" }));
    expect(screen.queryByTestId("run-dialog")).toBeNull();
  });
});

describe("PayrollView tabs", () => {
  it("switches to Disbursement and clears the payslip filters", async () => {
    const user = userEvent.setup();
    render(<PayrollView />);
    await user.click(screen.getByRole("tab", { name: "Disbursement" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ tab: "disbursement", page: null, q: null, month: null, state: null, exceptions: null });
  });

  it("shows the disbursement tab, with no Run payroll button, and switches back", async () => {
    const user = userEvent.setup();
    mocks.params = new URLSearchParams("tab=disbursement");
    render(<PayrollView />);
    expect(screen.getByTestId("disbursement-tab")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Run payroll/ })).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Payslips" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ tab: null, page: null, q: null, month: null, state: null, exceptions: null });
  });
});
