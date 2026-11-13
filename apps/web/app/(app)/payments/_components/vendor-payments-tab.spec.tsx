// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { VendorPaymentsTab } from "./vendor-payments-tab";

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  step: { mutate: vi.fn(), isPending: false },
  list: vi.fn(),
  role: "BOSS",
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => ({ useApprovePayoutStep: () => mocks.step, useVendorPayoutList: mocks.list }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1 }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/components/patterns/payout-tiles", () => ({ PayoutTiles: () => <div>tiles</div> }));
vi.mock("@/components/patterns/vendor-liability-badge", () => ({ VendorLiabilityBadge: () => <span>liability badge</span> }));
vi.mock("@/components/patterns/search-box", () => ({
  SearchBox: ({ onSearch }: { onSearch: (v: string) => void }) => (
    <button type="button" onClick={() => onSearch("deepa")}>
      run search
    </button>
  ),
}));

const payout = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  code: 7,
  vendor: { id: "v1", name: "Deepa Staffing" },
  candidate: { id: "c1", name: "Deepa Candidate" },
  joiningDate: "2026-09-01",
  dueOn: "2026-12-01",
  status: "DUE",
  amountPaise: 5000000,
  adjustmentPaise: 0,
  paidPaise: 0,
  outstandingPaise: 5000000,
  tdsPaise: null,
  paidOn: null,
  method: null,
  reference: null,
  approval: "ELIGIBLE",
  eligibility: "ELIGIBLE",
  blockedBy: [],
  holdReason: null,
  approvedBy: null,
  replacementEndsOn: null,
  liabilityToRecord: false,
  droppedInPeriodOn: null,
  liability: null,
  cancelledReason: null,
  invoice: null,
  ...over,
});

const data = (items: unknown[]) => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 20,
  totals: {},
  commission: { eligibleCount: 1, eligiblePaise: 100, blockedCount: 2, blockedPaise: 200, upcomingCount: 3, upcomingPaise: 300 },
  approvals: { eligibleCount: 4, eligiblePaise: 400, approvedCount: 5, approvedPaise: 500, heldCount: 6, heldPaise: 600, pendingCount: 7, pendingPaise: 700 },
});

const cb = { setParams: vi.fn(), onReasonStep: vi.fn(), onPay: vi.fn(), onReverse: vi.fn(), onCancel: vi.fn(), onLedger: vi.fn(), onLiability: vi.fn() };
type Flags = { canWrite?: boolean; canApprove?: boolean; canHold?: boolean; canRecordLiability?: boolean; canDecideLiability?: boolean };
const show = (flags: Flags = {}) =>
  render(
    <VendorPaymentsTab
      canWrite={flags.canWrite ?? false}
      canApprove={flags.canApprove ?? false}
      canHold={flags.canHold ?? false}
      canRecordLiability={flags.canRecordLiability ?? false}
      canDecideLiability={flags.canDecideLiability ?? false}
      {...cb}
    />,
  );
const all: Flags = { canWrite: true, canApprove: true, canHold: true, canRecordLiability: true, canDecideLiability: true };
const rows = (items: unknown[]) => mocks.list.mockReturnValue({ data: data(items), isPending: false, error: null, isFetching: false });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-13T12:00:00.000Z"));
  mocks.q = new URLSearchParams();
  mocks.role = "BOSS";
  mocks.step.isPending = false;
  rows([payout()]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("VendorPaymentsTab states", () => {
  it("prints the commission and approval tiles from the API", () => {
    show();
    expect(screen.getByText("Eligible (1)")).toBeTruthy();
    expect(screen.getByText("Blocked (2)")).toBeTruthy();
    expect(screen.getByText("Coming up (3)")).toBeTruthy();
    expect(screen.getByText("Eligible, to approve (4)")).toBeTruthy();
    expect(screen.getByText("Approved (5)")).toBeTruthy();
    expect(screen.getByText("Held (6)")).toBeTruthy();
    expect(screen.getByText("Pending (7)")).toBeTruthy();
  });

  it("shows loading, then the load error", () => {
    mocks.list.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
    const view = show();
    expect(screen.getByText("Eligible")).toBeTruthy();
    expect(screen.queryByText("No vendor payouts yet")).toBeNull();
    view.unmount();
    mocks.list.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Payouts failed to load."]), isFetching: false });
    show();
    expect(screen.getByText(/Payouts failed to load\./)).toBeTruthy();
  });

  it("explains an empty list, and an empty filtered one", () => {
    rows([]);
    const view = show();
    expect(screen.getByText("No vendor payouts yet")).toBeTruthy();
    view.unmount();
    mocks.q = new URLSearchParams("liabilityToRecord=true");
    show();
    expect(screen.getByText("No vendor payouts match these filters")).toBeTruthy();
  });

  it("passes the filters from the URL to the query and ignores unknown values", () => {
    mocks.q = new URLSearchParams("q=deepa&status=PAID&eligibility=BLOCKED&approval=HELD&liabilityToRecord=true");
    show();
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ q: "deepa", status: "PAID", eligibility: "BLOCKED", approval: "HELD", liabilityToRecord: true }));
    cleanup();
    mocks.q = new URLSearchParams("status=NOPE&approval=NOPE&eligibility=NOPE");
    show();
    expect(mocks.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: undefined, approval: undefined, eligibility: undefined, q: undefined, liabilityToRecord: undefined }));
  });

  it("writes the search and every filter to the URL, resetting the page", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "run search" }));
    expect(cb.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    const pick = async (label: string, option: string | RegExp) => {
      await user.click(screen.getByRole("combobox", { name: label }));
      await user.click(await screen.findByRole("option", { name: option }));
    };
    await pick("Filter by payout status", "Paid");
    expect(cb.setParams).toHaveBeenCalledWith({ status: "PAID", page: null });
    await pick("Filter by approval", /^Held$/);
    expect(cb.setParams).toHaveBeenCalledWith({ approval: "HELD", page: null });
    await pick("Filter by eligibility", /^Blocked/);
    expect(cb.setParams).toHaveBeenCalledWith({ eligibility: "BLOCKED", page: null });
    await pick("Filter by liability", "Liability to record");
    expect(cb.setParams).toHaveBeenCalledWith({ liabilityToRecord: "true", page: null });
  });

  it("clears each filter with its All option", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("status=PAID&approval=HELD&eligibility=BLOCKED&liabilityToRecord=true");
    show();
    const clear = async (label: string, option: string) => {
      await user.click(screen.getByRole("combobox", { name: label }));
      await user.click(await screen.findByRole("option", { name: option }));
    };
    await clear("Filter by payout status", "All statuses");
    expect(cb.setParams).toHaveBeenCalledWith({ status: null, page: null });
    await clear("Filter by approval", "All approval states");
    expect(cb.setParams).toHaveBeenCalledWith({ approval: null, page: null });
    await clear("Filter by eligibility", "All eligibility");
    expect(cb.setParams).toHaveBeenCalledWith({ eligibility: null, page: null });
    await clear("Filter by liability", "All payouts");
    expect(cb.setParams).toHaveBeenCalledWith({ liabilityToRecord: null, page: null });
  });
});

describe("VendorPaymentsTab row text", () => {
  it("shows the vendor, code, candidate, amount and Not billed", () => {
    show();
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
    expect(screen.getByText(/Deepa Candidate/)).toBeTruthy();
    expect(screen.getByText("Not billed")).toBeTruthy();
  });

  it("shows the client invoice number when billed", () => {
    rows([payout({ invoice: { number: "INV-0042", standing: "PAID" } })]);
    show();
    expect(screen.getByText("INV-0042")).toBeTruthy();
  });

  it("marks an overdue due day in red and leaves a future one plain", () => {
    rows([payout({ dueOn: "2026-11-01" }), payout({ id: "p2", dueOn: "2026-12-30" })]);
    show();
    const overdue = screen.getByText("1 Nov 2026");
    expect(overdue.className).toContain("text-danger");
    expect(screen.getByText("30 Dec 2026").className).not.toContain("text-danger");
  });

  it("shows an adjustment, a part payment and TDS under the amount", () => {
    rows([payout({ adjustmentPaise: -100000, paidPaise: 1000000, outstandingPaise: 3900000, tdsPaise: 50000 })]);
    show();
    expect(screen.getByText(/−/)).toBeTruthy();
    expect(screen.getByText(/owed$/)).toBeTruthy();
    expect(screen.getByText(/^TDS /)).toBeTruthy();
    expect(screen.getByText(/^Part paid/)).toBeTruthy();
  });

  it("shows a positive adjustment with a plus", () => {
    rows([payout({ adjustmentPaise: 100000 })]);
    show();
    expect(screen.getByText(/\+/)).toBeTruthy();
  });

  it("shows how and when a paid payout was paid", () => {
    rows([payout({ status: "PAID", approval: "PAID", paidPaise: 5000000, outstandingPaise: 0, paidOn: "2026-11-10", method: "UPI", reference: "UTR123" })]);
    show();
    expect(screen.getByText(/10 Nov 2026 · .* · UTR123/)).toBeTruthy();
  });

  it("shows the hold reason, the approver and the replacement period", () => {
    rows([
      payout({ approval: "HELD", holdReason: "Bank detail mismatch." }),
      payout({ id: "p2", approval: "APPROVED", approvedBy: { name: "Deepa Owner" }, replacementEndsOn: "2027-01-01" }),
    ]);
    show();
    expect(screen.getByText("Bank detail mismatch.")).toBeTruthy();
    expect(screen.getByText("By Deepa Owner")).toBeTruthy();
    expect(screen.getByText(/Eligible from 1 Jan 2027/)).toBeTruthy();
  });

  it("says why a payout is blocked", () => {
    rows([payout({ eligibility: "BLOCKED", blockedBy: ["CLIENT_NOT_PAID", "LIABILITY_OPEN"] })]);
    show();
    expect(screen.getByText("Blocked: Client invoice not paid in full; Replacement liability awaiting a decision")).toBeTruthy();
  });

  it("flags a liability to record and shows a recorded liability, but not a rejected one", () => {
    rows([
      payout({ liabilityToRecord: true, droppedInPeriodOn: "2026-10-20" }),
      payout({ id: "p2", liability: { status: "APPROVED" } }),
      payout({ id: "p3", liability: { status: "REJECTED" } }),
    ]);
    show();
    expect(screen.getByText("Liability to record")).toBeTruthy();
    expect(screen.getByText(/Dropped 20 Oct 2026/)).toBeTruthy();
    expect(screen.getAllByText("liability badge")).toHaveLength(1);
  });

  it("shows the reason a payout was cancelled", () => {
    rows([payout({ status: "CANCELLED", approval: "CANCELLED", cancelledReason: "Candidate left in week one." })]);
    show();
    expect(screen.getByText("Candidate left in week one.")).toBeTruthy();
  });
});

describe("VendorPaymentsTab actions", () => {
  it("has no action column for a reader", () => {
    show();
    expect(screen.queryByText("Actions")).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve|Pay|Ledger/ })).toBeNull();
  });

  it("approves an eligible payout and toasts the result", async () => {
    const user = userEvent.setup();
    show({ canApprove: true });
    await user.click(screen.getByRole("button", { name: /^Approve PAY-0007 to Deepa Staffing for payment|^Approve .* to Deepa Staffing for payment/ }));
    expect(mocks.step.mutate).toHaveBeenCalledWith({ id: "p1", step: "approve" }, expect.anything());
    const opts = mocks.step.mutate.mock.calls[0][1];
    opts.onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith(expect.stringContaining("approved for payment."));
    opts.onError(new Error("Refused by API."));
    expect(mocks.toast.error).toHaveBeenCalledWith("Refused by API.");
  });

  it("releases a held payout", async () => {
    const user = userEvent.setup();
    rows([payout({ approval: "HELD" })]);
    show({ canApprove: true });
    await user.click(screen.getByRole("button", { name: /^Release the hold on/ }));
    expect(mocks.step.mutate).toHaveBeenCalledWith({ id: "p1", step: "release" }, expect.anything());
    mocks.step.mutate.mock.calls[0][1].onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith(expect.stringContaining("released from hold."));
  });

  it("disables approve while a step is running", () => {
    mocks.step.isPending = true;
    show({ canApprove: true });
    expect((screen.getByRole("button", { name: /for payment$/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("only the Owner may approve a not-yet-eligible payout anyway", async () => {
    const user = userEvent.setup();
    rows([payout({ approval: "PENDING", eligibility: "BLOCKED", blockedBy: [] })]);
    show({ canApprove: true });
    await user.click(screen.getByRole("button", { name: /anyway$/ }));
    expect(cb.onReasonStep).toHaveBeenCalledWith({ payout: expect.objectContaining({ id: "p1" }), step: "override-approve" });
    cleanup();
    mocks.role = "MANAGER";
    show({ canApprove: true });
    expect(screen.queryByRole("button", { name: /anyway$/ })).toBeNull();
  });

  it("holds a due payout and takes an approval back", async () => {
    const user = userEvent.setup();
    rows([payout({ approval: "APPROVED" })]);
    show({ canHold: true });
    await user.click(screen.getByRole("button", { name: /^Take back the approval/ }));
    expect(cb.onReasonStep).toHaveBeenCalledWith({ payout: expect.objectContaining({ id: "p1" }), step: "revoke-approval" });
    await user.click(screen.getByRole("button", { name: /^Hold / }));
    expect(cb.onReasonStep).toHaveBeenCalledWith({ payout: expect.objectContaining({ id: "p1" }), step: "hold" });
  });

  it("does not offer Hold on a payout that is already held", () => {
    rows([payout({ approval: "HELD" })]);
    show({ canHold: true });
    expect(screen.queryByRole("button", { name: /^Hold / })).toBeNull();
  });

  it("disables Pay until approved, then pays, opens the ledger and cancels", async () => {
    const user = userEvent.setup();
    show({ canWrite: true });
    const pay = screen.getByRole("button", { name: /^Record a payment of/ }) as HTMLButtonElement;
    expect(pay.disabled).toBe(true);
    expect(pay.title).toBe("Approve the payout before paying it");
    cleanup();
    rows([payout({ approval: "APPROVED" })]);
    show({ canWrite: true });
    const ready = screen.getByRole("button", { name: /^Record a payment of/ }) as HTMLButtonElement;
    expect(ready.disabled).toBe(false);
    await user.click(ready);
    expect(cb.onPay).toHaveBeenCalledWith(expect.objectContaining({ id: "p1" }));
    await user.click(screen.getByRole("button", { name: /^Payments and adjustments of/ }));
    expect(cb.onLedger).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /^Cancel PAY|^Cancel .* to Deepa Staffing/ }));
    expect(cb.onCancel).toHaveBeenCalled();
  });

  it("offers Reverse, not Cancel, once something is paid", async () => {
    const user = userEvent.setup();
    rows([payout({ paidPaise: 1000000, approval: "APPROVED" })]);
    show({ canWrite: true });
    expect(screen.queryByRole("button", { name: /^Cancel / })).toBeNull();
    await user.click(screen.getByRole("button", { name: /^Reverse the latest payment/ }));
    expect(cb.onReverse).toHaveBeenCalled();
  });

  it("a cancelled payout has no pay, ledger, liability or cancel buttons", () => {
    rows([payout({ status: "CANCELLED", approval: "CANCELLED" })]);
    show(all);
    expect(screen.queryByRole("button", { name: /Record a payment|Payments and adjustments|Replacement liability|^Cancel / })).toBeNull();
  });

  it("opens the liability sheet for those who may record, or when one exists", async () => {
    const user = userEvent.setup();
    show({ canRecordLiability: true });
    await user.click(screen.getByRole("button", { name: /^Replacement liability of/ }));
    expect(cb.onLiability).toHaveBeenCalled();
    cleanup();
    rows([payout({ liability: { status: "PROPOSED" } })]);
    show({ canApprove: true });
    expect(screen.getByRole("button", { name: /^Replacement liability of/ })).toBeTruthy();
    cleanup();
    rows([payout()]);
    show({ canApprove: true });
    expect(screen.queryByRole("button", { name: /^Replacement liability of/ })).toBeNull();
  });
});
