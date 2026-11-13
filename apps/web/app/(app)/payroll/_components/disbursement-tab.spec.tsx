// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DisbursementTab } from "./disbursement-tab";

const mocks = vi.hoisted(() => ({
  params: new URLSearchParams(),
  setParams: vi.fn(),
  reconciliation: vi.fn(),
  approve: { mutate: vi.fn(), isPending: false },
  exportFile: { mutate: vi.fn(), isPending: false },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({ searchParams: mocks.params, page: Number(mocks.params.get("page")) || 1, setParams: mocks.setParams }),
}));
vi.mock("./disbursement-queries", () => ({
  useReconciliation: (p: unknown) => mocks.reconciliation(p),
  useApprovePayslips: () => mocks.approve,
  useDownloadReconciliation: () => mocks.exportFile,
}));
vi.mock("./settlement-payments", () => ({ SettlementPayments: ({ month, q }: { month: string; q: string }) => <div data-testid="settlements">{`${month}|${q}`}</div> }));
vi.mock("./bank-file-dialog", () => ({ BankFileDialog: ({ open, month }: { open: boolean; month: string }) => (open ? <div data-testid="bank-dialog">{month}</div> : null) }));
vi.mock("./statement-import-dialog", () => ({ StatementImportDialog: ({ open }: { open: boolean }) => (open ? <div data-testid="statement-dialog" /> : null) }));
vi.mock("./record-disbursement-dialog", () => ({
  RecordDisbursementDialog: ({ row, onOpenChange }: { row: { code: number } | null; onOpenChange: (o: boolean) => void }) =>
    row ? (
      <div data-testid="record-dialog">
        record {row.code}
        <button onClick={() => onOpenChange(false)}>close record</button>
        <button onClick={() => onOpenChange(true)}>keep record</button>
      </div>
    ) : null,
}));
vi.mock("./revoke-approval-dialog", () => ({
  RevokeApprovalDialog: ({ row, onOpenChange }: { row: { code: number } | null; onOpenChange: (o: boolean) => void }) =>
    row ? (
      <div data-testid="revoke-dialog">
        revoke {row.code}
        <button onClick={() => onOpenChange(false)}>close revoke</button>
      </div>
    ) : null,
}));
vi.mock("./disbursement-history-dialog", () => ({
  DisbursementHistoryDialog: ({ row, onOpenChange }: { row: { code: number } | null; onOpenChange: (o: boolean) => void }) =>
    row ? (
      <div data-testid="history-dialog">
        history {row.code}
        <button onClick={() => onOpenChange(false)}>close history</button>
      </div>
    ) : null,
}));
vi.mock("./batch-disbursement-dialog", () => ({
  BatchDisbursementDialog: ({ open, payslipIds, owedPaise, onOpenChange, onDone }: { open: boolean; payslipIds: string[]; owedPaise: number; onOpenChange: (o: boolean) => void; onDone: () => void }) =>
    open ? (
      <div data-testid="batch-dialog">
        {payslipIds.join(",")}|{owedPaise}
        <button onClick={onDone}>finish batch</button>
        <button onClick={() => onOpenChange(false)}>close batch</button>
      </div>
    ) : null,
}));

const row = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  code: 1,
  month: "2026-10",
  weekStart: null,
  netPaise: 4000000,
  disbursedPaise: 1000000,
  balancePaise: 3000000,
  state: "PART_PAID",
  exception: null,
  approvedAt: "2026-10-10T05:00:00Z",
  approvedBy: { name: "Deepa" },
  canApprove: true,
  canRevoke: false,
  employee: { name: "Deepa" },
  ...over,
});
const totals = { duePaise: 9000000, disbursedPaise: 2500050, balancePaise: 6499950, exceptionCount: 2, unapprovedCount: 3 };
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, page: 1, pageSize: 20, total: items.length, totals, ...over });
const result = (data: unknown, over: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...over });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-13T19:00:00Z") });
  mocks.params = new URLSearchParams();
  mocks.approve.isPending = false;
  mocks.exportFile.isPending = false;
  mocks.reconciliation.mockReturnValue(result(page([row()])));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setup = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

describe("DisbursementTab summary", () => {
  it("defaults to the current month in India and prints the totals as INR from paise", () => {
    render(<DisbursementTab />);
    expect(mocks.reconciliation).toHaveBeenCalledWith({ month: "2026-10", q: undefined, state: undefined, exceptionsOnly: undefined, page: 1, pageSize: 20 });
    expect(screen.getByRole("heading", { name: "October 2026" })).toBeTruthy();
    expect(screen.getByText("₹90,000")).toBeTruthy();
    expect(screen.getByText("₹25,000.50")).toBeTruthy();
    expect(screen.getByText("₹64,999.50")).toBeTruthy();
    expect(screen.getByText("Need attention").parentElement?.textContent).toContain("2");
    expect(screen.getByTestId("settlements").textContent).toBe("2026-10|");
  });

  it("reads month, search, state and exceptions from the URL; a bad month or state is ignored", () => {
    mocks.params = new URLSearchParams("month=2026-08&q=deepa&state=PAID&exceptions=1&page=2");
    render(<DisbursementTab />);
    expect(mocks.reconciliation).toHaveBeenCalledWith({ month: "2026-08", q: "deepa", state: "PAID", exceptionsOnly: true, page: 2, pageSize: 20 });
    cleanup();
    mocks.reconciliation.mockClear();
    mocks.params = new URLSearchParams("month=oct&state=BOGUS");
    render(<DisbursementTab />);
    expect(mocks.reconciliation).toHaveBeenCalledWith({ month: "2026-10", q: undefined, state: undefined, exceptionsOnly: undefined, page: 1, pageSize: 20 });
  });

  it("shows a failed read as a note on each tile and the API's sentence", () => {
    mocks.reconciliation.mockReturnValue(result(undefined, { error: new ApiError(500, ["Reconciliation failed."]), isPending: false }));
    render(<DisbursementTab />);
    expect(screen.getAllByText("Couldn’t load this number.")).toHaveLength(4);
    expect(screen.getByText("Reconciliation failed.")).toBeTruthy();
  });

  it("shows a skeleton table while loading", () => {
    mocks.reconciliation.mockReturnValue(result(undefined, { isPending: true }));
    const { container } = render(<DisbursementTab />);
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThanOrEqual(5);
  });

  it("empty month points to the Payslips tab; with a filter it says nothing matches", () => {
    mocks.reconciliation.mockReturnValue(result(page([])));
    const { unmount } = render(<DisbursementTab />);
    expect(screen.getByText("No payslips this month")).toBeTruthy();
    expect(screen.getByText("Run payroll for the month on the Payslips tab first.")).toBeTruthy();
    unmount();
    mocks.params = new URLSearchParams("exceptions=1");
    render(<DisbursementTab />);
    expect(screen.getByText("No payslips match these filters")).toBeTruthy();
  });

  it("jumps to the last page when the URL page is past the end", () => {
    mocks.params = new URLSearchParams("page=9");
    mocks.reconciliation.mockReturnValue(result(page([], { page: 9, total: 45 })));
    render(<DisbursementTab />);
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "3" });
  });

  it("pages through the URL", async () => {
    const user = setup();
    mocks.reconciliation.mockReturnValue(result(page([row()], { total: 45 })));
    render(<DisbursementTab />);
    await user.click(screen.getByRole("button", { name: /^Next$/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
    cleanup();
    mocks.params = new URLSearchParams("page=2");
    mocks.reconciliation.mockReturnValue(result(page([row()], { total: 45, page: 2 })));
    render(<DisbursementTab />);
    await user.click(screen.getByRole("button", { name: /^Previous$/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: null });
  });
});

describe("DisbursementTab filters", () => {
  it("month switch, search, state and exceptions change the URL and reset the page", async () => {
    const user = setup();
    render(<DisbursementTab />);
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ month: "2026-09", page: null });
    await user.type(screen.getByRole("textbox", { name: "Search payslips" }), "Deepa{Enter}");
    expect(mocks.setParams).toHaveBeenLastCalledWith({ q: "Deepa", page: null });
    await user.click(screen.getByRole("checkbox", { name: "Only those needing attention" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ exceptions: "1", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by payment state" }));
    await user.click(screen.getByRole("option", { name: "Part paid" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ state: "PART_PAID", page: null });
  });

  it("unticking exceptions and picking All states remove their keys", async () => {
    const user = setup();
    mocks.params = new URLSearchParams("exceptions=1&state=PAID");
    render(<DisbursementTab />);
    await user.click(screen.getByRole("checkbox", { name: "Only those needing attention" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ exceptions: null, page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by payment state" }));
    await user.click(screen.getByRole("option", { name: "All states" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ state: null, page: null });
  });
});

describe("DisbursementTab approval", () => {
  it("approves the month, naming how many the caller must leave to another approver", async () => {
    const user = setup();
    render(<DisbursementTab />);
    await user.click(screen.getByRole("button", { name: "Approve for payment (3)" }));
    const [body, opts] = mocks.approve.mutate.mock.calls[0];
    expect(body).toEqual({ month: "2026-10" });
    opts.onSuccess({ approved: 2, needOtherApprover: 1 });
    expect(toast.success).toHaveBeenCalledWith("2 payslips approved for payment. 1 you ran yourself need another approver.");
    opts.onSuccess({ approved: 3, needOtherApprover: 0 });
    expect(toast.success).toHaveBeenLastCalledWith("3 payslips approved for payment.");
    opts.onError(new ApiError(403, ["Only the Owner can approve."]));
    expect(toast.error).toHaveBeenCalledWith("Only the Owner can approve.");
  });

  it("has nothing to approve when every payslip is approved", () => {
    mocks.reconciliation.mockReturnValue(result(page([row()], { totals: { ...totals, unapprovedCount: 0 } })));
    render(<DisbursementTab />);
    expect(screen.getByRole("button", { name: "Approve for payment" })).toHaveProperty("disabled", true);
  });

  it("shows Approving… while the approval runs", () => {
    mocks.approve.isPending = true;
    render(<DisbursementTab />);
    expect(screen.getByRole("button", { name: "Approving…" })).toHaveProperty("disabled", true);
  });

  it("approves one payslip; a second-approver case is explained and errors are toasted", async () => {
    const user = setup();
    mocks.reconciliation.mockReturnValue(result(page([row({ approvedAt: null, approvedBy: null, state: "PENDING", balancePaise: 4000000, disbursedPaise: 0 })])));
    render(<DisbursementTab />);
    expect(screen.getByText("Awaiting approval")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Approve PAY-0001 for Deepa for payment" }));
    const [body, opts] = mocks.approve.mutate.mock.calls[0];
    expect(body).toEqual({ payslipIds: ["p1"] });
    opts.onSuccess({ approved: 1 });
    expect(toast.success).toHaveBeenCalledWith("PAY-0001 approved for payment.");
    opts.onSuccess({ approved: 0 });
    expect(toast.error).toHaveBeenCalledWith("You can't approve a payslip you ran yourself. Another approver must.");
    opts.onError(new ApiError(409, ["Already approved."]));
    expect(toast.error).toHaveBeenCalledWith("Already approved.");
  });

  it("disables Approve on a row the caller may not approve, and Record and the batch tick on an unapproved row", () => {
    mocks.reconciliation.mockReturnValue(result(page([row({ approvedAt: null, approvedBy: null, canApprove: false })])));
    render(<DisbursementTab />);
    expect(screen.getByRole("button", { name: /Approve PAY-0001/ })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: /Record a payment for PAY-0001/ })).toHaveProperty("disabled", true);
    expect(screen.getByRole("checkbox", { name: /Select PAY-0001/ })).toHaveProperty("disabled", true);
  });
});

describe("DisbursementTab rows", () => {
  it("prints net, paid and owed from paise, who approved and the state", () => {
    render(<DisbursementTab />);
    const tr = screen.getByText("PAY-0001").closest("tr")!;
    expect(within(tr).getByText("₹40,000")).toBeTruthy();
    expect(within(tr).getByText("₹10,000")).toBeTruthy();
    expect(within(tr).getByText("₹30,000")).toBeTruthy();
    expect(within(tr).getByText("Approved by Deepa")).toBeTruthy();
    expect(within(tr).getByText("Part paid")).toBeTruthy();
    expect(within(tr).getByText("October 2026")).toBeTruthy();
  });

  it("badges a failed or reversed payment but not the part-paid exception (the state already says it)", () => {
    mocks.reconciliation.mockReturnValue(
      result(page([row({ exception: "FAILED" }), row({ id: "p2", code: 2, exception: "REVERSED" }), row({ id: "p3", code: 3, exception: "PART_PAID" })])),
    );
    render(<DisbursementTab />);
    expect(screen.getByText("Payment failed")).toBeTruthy();
    expect(screen.getByText("Payment reversed")).toBeTruthy();
    expect(screen.getAllByText("Part paid")).toHaveLength(3);
  });

  it("disables Record on a fully paid payslip and the batch tick on a settled one", () => {
    mocks.reconciliation.mockReturnValue(result(page([row({ state: "PAID", balancePaise: 0 })])));
    render(<DisbursementTab />);
    expect(screen.getByRole("button", { name: /Record a payment for PAY-0001/ })).toHaveProperty("disabled", true);
    expect(screen.getByRole("checkbox", { name: /Select PAY-0001/ })).toHaveProperty("disabled", true);
  });

  it("Record, Revoke and History open their dialogs for that payslip and can be closed", async () => {
    const user = setup();
    mocks.reconciliation.mockReturnValue(result(page([row({ canRevoke: true })])));
    render(<DisbursementTab />);
    await user.click(screen.getByRole("button", { name: /Record a payment for PAY-0001/ }));
    expect(screen.getByTestId("record-dialog").textContent).toContain("record 1");
    await user.click(screen.getByRole("button", { name: "keep record" }));
    expect(screen.getByTestId("record-dialog")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close record" }));
    expect(screen.queryByTestId("record-dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Revoke approval of PAY-0001/ }));
    expect(screen.getByTestId("revoke-dialog").textContent).toContain("revoke 1");
    await user.click(screen.getByRole("button", { name: "close revoke" }));
    expect(screen.queryByTestId("revoke-dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Payment history of PAY-0001/ }));
    expect(screen.getByTestId("history-dialog").textContent).toContain("history 1");
    await user.click(screen.getByRole("button", { name: "close history" }));
    expect(screen.queryByTestId("history-dialog")).toBeNull();
  });

  it("hides Revoke when the API does not allow it", () => {
    render(<DisbursementTab />);
    expect(screen.queryByRole("button", { name: /Revoke approval/ })).toBeNull();
  });
});

describe("DisbursementTab batch payment", () => {
  it("ticks rows, totals what is owed, opens the batch dialog and clears the ticks when done", async () => {
    const user = setup();
    mocks.reconciliation.mockReturnValue(result(page([row(), row({ id: "p2", code: 2, balancePaise: 500050 })])));
    render(<DisbursementTab />);
    const batchButton = screen.getByRole("button", { name: /Record batch payment/ });
    expect(batchButton).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("checkbox", { name: /Select PAY-0001/ }));
    await user.click(screen.getByRole("checkbox", { name: /Select PAY-0002/ }));
    expect(screen.getByRole("button", { name: "Record batch payment (2)" })).toHaveProperty("disabled", false);
    await user.click(screen.getByRole("button", { name: "Record batch payment (2)" }));
    expect(screen.getByTestId("batch-dialog").textContent).toContain("p1,p2|3500050");
    await user.click(screen.getByRole("button", { name: "finish batch" }));
    expect(screen.queryByTestId("batch-dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Record batch payment" })).toHaveProperty("disabled", true);
  });

  it("unticks a row, and a filter change clears the ticks", async () => {
    const user = setup();
    render(<DisbursementTab />);
    const tick = screen.getByRole("checkbox", { name: /Select PAY-0001/ });
    await user.click(tick);
    expect(screen.getByRole("button", { name: "Record batch payment (1)" })).toBeTruthy();
    await user.click(tick);
    expect(screen.getByRole("button", { name: "Record batch payment" })).toBeTruthy();
    await user.click(tick);
    await user.click(screen.getByRole("checkbox", { name: "Only those needing attention" }));
    expect(screen.getByRole("button", { name: "Record batch payment" })).toBeTruthy();
  });

  it("the batch dialog can be closed without paying", async () => {
    const user = setup();
    render(<DisbursementTab />);
    await user.click(screen.getByRole("checkbox", { name: /Select PAY-0001/ }));
    await user.click(screen.getByRole("button", { name: "Record batch payment (1)" }));
    await user.click(screen.getByRole("button", { name: "close batch" }));
    expect(screen.queryByTestId("batch-dialog")).toBeNull();
  });
});

describe("DisbursementTab export, bank file and statement", () => {
  it("exports the CSV for the filters on screen and toasts a refusal", async () => {
    const user = setup();
    mocks.params = new URLSearchParams("q=deepa&state=PAID&exceptions=1");
    render(<DisbursementTab />);
    await user.click(screen.getByRole("button", { name: /Export CSV/ }));
    const [vars, opts] = mocks.exportFile.mutate.mock.calls[0];
    expect(vars).toEqual({ month: "2026-10", q: "deepa", state: "PAID", exceptionsOnly: true });
    opts.onError(new ApiError(403, ["Not allowed."]));
    expect(toast.error).toHaveBeenCalledWith("Not allowed.");
  });

  it("exports with no filters as bare month and shows Preparing… while it runs", async () => {
    const user = setup();
    render(<DisbursementTab />);
    await user.click(screen.getByRole("button", { name: /Export CSV/ }));
    expect(mocks.exportFile.mutate.mock.calls[0][0]).toEqual({ month: "2026-10", q: undefined, state: undefined, exceptionsOnly: undefined });
    cleanup();
    mocks.exportFile.isPending = true;
    render(<DisbursementTab />);
    expect(screen.getByRole("button", { name: /Preparing…/ })).toHaveProperty("disabled", true);
  });

  it("opens the bank file and statement import dialogs", async () => {
    const user = setup();
    render(<DisbursementTab />);
    await user.click(screen.getByRole("button", { name: /Bank file/ }));
    expect(screen.getByTestId("bank-dialog").textContent).toBe("2026-10");
    await user.click(screen.getByRole("button", { name: /Import statement/ }));
    expect(screen.getByTestId("statement-dialog")).toBeTruthy();
  });
});
