// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE, type Role } from "@fa/shared";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { IncentivesTab } from "./incentives-tab";

const mocks = vi.hoisted(() => ({
  params: new URLSearchParams(),
  page: 1,
  incentives: vi.fn(),
  approve: { mutate: vi.fn(), isPending: false },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.params, page: mocks.page, setParams: vi.fn() }) }));
vi.mock("./queries", () => ({ useIncentives: (p: unknown) => mocks.incentives(p), useApproveIncentive: () => mocks.approve }));
vi.mock("./reason-dialog", () => ({
  ReasonDialog: ({ request, onOpenChange }: { request: { action: string; incentive: { id: string } } | null; onOpenChange: (o: boolean) => void }) =>
    request ? (
      <div data-testid="reason">
        {request.action} {request.incentive.id}
        <button onClick={() => onOpenChange(false)}>close reason</button>
        <button onClick={() => onOpenChange(true)}>keep reason</button>
      </div>
    ) : null,
}));
vi.mock("./pay-sheet", () => ({
  PaySheet: ({ incentive, onOpenChange }: { incentive: { id: string } | null; onOpenChange: (o: boolean) => void }) =>
    incentive ? (
      <div data-testid="pay">
        pay {incentive.id}
        <button onClick={() => onOpenChange(false)}>close pay</button>
        <button onClick={() => onOpenChange(true)}>keep pay</button>
      </div>
    ) : null,
}));

const inc = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  code: 1,
  month: "2026-10",
  dueOn: "2026-10-20",
  status: "PENDING",
  amountPaise: 550000,
  ruleName: "Monthly bonus",
  kind: "PER_JOINING",
  basisPoints: null,
  ratePaise: 500000,
  feePaise: null,
  joiningCount: null,
  recipient: { name: "Deepa" },
  candidate: null,
  approvedBy: null,
  paidOn: null,
  method: null,
  reference: null,
  paidVia: null,
  payslip: null,
  reason: null,
  ...over,
});
const totals = { pendingCount: 2, pendingPaise: 1100000, approvedCount: 1, approvedPaise: 770000, paidCount: 3, paidPaise: 1650000 };
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, page: 1, pageSize: 20, total: items.length, totals, ...over });
const result = (data: unknown, over: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...over });
const setParams = vi.fn();
const show = (role: Role) => render(<IncentivesTab role={role} setParams={setParams} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.params = new URLSearchParams();
  mocks.page = 1;
  mocks.approve.isPending = false;
  mocks.incentives.mockReturnValue(result(page([inc()])));
});
afterEach(cleanup);

describe("IncentivesTab list", () => {
  it("prints the totals as rupees with their counts", () => {
    show("BOSS");
    expect(screen.getByText("Pending approval (2)")).toBeTruthy();
    expect(screen.getByText("₹11,000")).toBeTruthy();
    expect(screen.getByText("Approved, to pay (1)")).toBeTruthy();
    expect(screen.getByText("₹7,700")).toBeTruthy();
    expect(screen.getByText("Paid (3)")).toBeTruthy();
    expect(screen.getByText("₹16,500")).toBeTruthy();
  });

  it("shows a row with person, code, rule, month, due day in India style and amount", () => {
    show("BOSS");
    expect(screen.getByText("Deepa")).toBeTruthy();
    expect(screen.getByText("INC-0001")).toBeTruthy();
    expect(screen.getByText("Monthly bonus")).toBeTruthy();
    expect(screen.getByText("₹5,000 per joining")).toBeTruthy();
    expect(screen.getByText("October 2026")).toBeTruthy();
    expect(screen.getByText("20 Oct 2026")).toBeTruthy();
    expect(screen.getByText("₹5,500")).toBeTruthy();
    expect(screen.getByText("Pending approval")).toBeTruthy();
  });

  it("asks the API with the search, status and page from the URL", () => {
    mocks.params = new URLSearchParams("q=deepa&status=PAID");
    mocks.page = 3;
    show("BOSS");
    expect(mocks.incentives).toHaveBeenCalledWith({ q: "deepa", status: "PAID", page: 3, pageSize: DEFAULT_PAGE_SIZE });
  });

  it("ignores a status that is not one of the known ones", () => {
    mocks.params = new URLSearchParams("status=BOGUS");
    show("BOSS");
    expect(mocks.incentives).toHaveBeenCalledWith({ q: undefined, status: undefined, page: 1, pageSize: DEFAULT_PAGE_SIZE });
  });

  it("shows the candidate before the working-out, and the fee only to roles that may see it", () => {
    const item = inc({ kind: "PERCENT_OF_FEE", basisPoints: 1000, ratePaise: null, feePaise: 5000000, candidate: { name: "Asha" } });
    mocks.incentives.mockReturnValue(result(page([item])));
    show("MANAGER");
    expect(screen.getByText(/Asha · 10% of ₹50,000/)).toBeTruthy();
    cleanup();
    show("RECRUITER");
    expect(screen.getByText(/Asha · 10% of the fee/)).toBeTruthy();
  });

  it("describes a slab incentive as joinings times rate", () => {
    mocks.incentives.mockReturnValue(result(page([inc({ kind: "SLAB", ratePaise: 150000, joiningCount: 3 })])));
    show("BOSS");
    expect(screen.getByText("3 joinings × ₹1,500")).toBeTruthy();
  });

  it("notes who approved an approved incentive", () => {
    mocks.incentives.mockReturnValue(result(page([inc({ status: "APPROVED", approvedBy: { name: "Meera" } })])));
    show("BOSS");
    expect(screen.getByText("Approved")).toBeTruthy();
    expect(screen.getByText("by Meera")).toBeTruthy();
  });

  it("shows a paid-on-payslip note with the payslip code", () => {
    mocks.incentives.mockReturnValue(result(page([inc({ status: "PAID", payslip: { code: 12 } })])));
    show("BOSS");
    expect(screen.getByText("On payslip PAY-0012")).toBeTruthy();
  });

  it("shows a hand payment with its date, method and reference", () => {
    mocks.incentives.mockReturnValue(result(page([inc({ status: "PAID", paidOn: "2026-10-21", method: "UPI", reference: "UTR99", paidVia: "DIRECT" })])));
    show("BOSS");
    expect(screen.getByText("21 Oct 2026 · UPI · UTR99")).toBeTruthy();
  });

  it("shows a bare paid line when the hand payment has no date, method or reference", () => {
    mocks.incentives.mockReturnValue(result(page([inc({ status: "PAID", paidVia: "DIRECT" })])));
    show("BOSS");
    expect(screen.getByText("Paid", { selector: "span.inline-flex, span" })).toBeTruthy();
  });

  it("prints the reason of a rejected incentive", () => {
    mocks.incentives.mockReturnValue(result(page([inc({ status: "REJECTED", reason: "Target not met" })])));
    show("BOSS");
    expect(screen.getByText("Target not met")).toBeTruthy();
  });
});

describe("IncentivesTab states", () => {
  it("shows skeleton rows while loading, with no totals", () => {
    mocks.incentives.mockReturnValue(result(undefined, { isPending: true }));
    show("BOSS");
    expect(screen.getByText("Pending approval")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows the API's sentence when the read fails", () => {
    mocks.incentives.mockReturnValue(result(undefined, { error: new ApiError(500, ["Incentives are unavailable."]) }));
    show("BOSS");
    expect(screen.getByText("Incentives are unavailable.")).toBeTruthy();
  });

  it("shows No access for a 403", () => {
    mocks.incentives.mockReturnValue(result(undefined, { error: new ApiError(403, ["Forbidden"]) }));
    show("BOSS");
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("explains an empty list, and an empty filtered list differently", () => {
    mocks.incentives.mockReturnValue(result(page([])));
    show("BOSS");
    expect(screen.getByText("No incentives yet")).toBeTruthy();
    cleanup();
    mocks.params = new URLSearchParams("q=zzz");
    show("BOSS");
    expect(screen.getByText("No incentives match these filters")).toBeTruthy();
  });

  it("sends a page past the end back to the last page", () => {
    mocks.incentives.mockReturnValue(result(page([], { page: 4, total: 30 })));
    show("BOSS");
    expect(setParams).toHaveBeenCalledWith({ page: "2" });
  });
});

describe("IncentivesTab filters and paging", () => {
  it("searches and resets the page", () => {
    show("BOSS");
    const box = screen.getByLabelText("Search incentives");
    fireEvent.change(box, { target: { value: " deepa " } });
    fireEvent.submit(box.closest("form") as HTMLFormElement);
    expect(setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
  });

  it("filters by a status", async () => {
    const user = userEvent.setup();
    show("BOSS");
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(screen.getByRole("option", { name: "Paid" }));
    expect(setParams).toHaveBeenCalledWith({ status: "PAID", page: null });
  });

  it("clears the status with All statuses", async () => {
    const user = userEvent.setup();
    mocks.params = new URLSearchParams("status=PAID");
    show("BOSS");
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(screen.getByRole("option", { name: "All statuses" }));
    expect(setParams).toHaveBeenCalledWith({ status: null, page: null });
  });

  it("moves to the next page and back to the first", async () => {
    const user = userEvent.setup();
    mocks.incentives.mockReturnValue(result(page([inc()], { page: 2, total: 60 })));
    show("BOSS");
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(setParams).toHaveBeenCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(setParams).toHaveBeenCalledWith({ page: null });
  });
});

describe("IncentivesTab actions by role", () => {
  const all = [
    inc({ id: "p", code: 1, status: "PENDING" }),
    inc({ id: "a", code: 2, status: "APPROVED" }),
    inc({ id: "d", code: 3, status: "PAID", paidVia: "DIRECT" }),
    inc({ id: "s", code: 4, status: "PAID", paidVia: "PAYSLIP", payslip: { code: 5 } }),
    inc({ id: "x", code: 5, status: "REJECTED" }),
  ];
  beforeEach(() => mocks.incentives.mockReturnValue(result(page(all))));

  it("lets the Owner approve, reject, cancel, pay and reverse", () => {
    show("BOSS");
    expect(screen.getByRole("button", { name: "Approve INC-0001 for Deepa" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reject INC-0001 for Deepa" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel INC-0001 for Deepa" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pay INC-0002 to Deepa now" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel INC-0002 for Deepa" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reverse the payment of INC-0003" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reverse the payment of INC-0004" })).toBeNull();
    expect(screen.queryByRole("button", { name: /INC-0005/ })).toBeNull();
  });

  it("lets a Manager decide but not pay or reverse", () => {
    show("MANAGER");
    expect(screen.getByRole("button", { name: "Approve INC-0001 for Deepa" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel INC-0002 for Deepa" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Pay / })).toBeNull();
    expect(screen.queryByRole("button", { name: /Reverse/ })).toBeNull();
  });

  it("lets Accounts pay and reverse but not approve or cancel", () => {
    show("ACCOUNTS");
    expect(screen.getByRole("button", { name: "Pay INC-0002 to Deepa now" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reverse the payment of INC-0003" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Cancel/ })).toBeNull();
  });

  it("gives a Recruiter no action column at all", () => {
    show("RECRUITER");
    expect(screen.queryByText("Actions")).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve|Pay|Cancel|Reverse|Reject/ })).toBeNull();
  });

  it("approves and toasts that the person is told", () => {
    show("BOSS");
    fireEvent.click(screen.getByRole("button", { name: "Approve INC-0001 for Deepa" }));
    const [id, opts] = mocks.approve.mutate.mock.calls[0];
    expect(id).toBe("p");
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("INC-0001 approved. Deepa is told.");
  });

  it("toasts the API's sentence when approving is refused", () => {
    show("BOSS");
    fireEvent.click(screen.getByRole("button", { name: "Approve INC-0001 for Deepa" }));
    mocks.approve.mutate.mock.calls[0][1].onError(new ApiError(409, ["Already decided."]));
    expect(toast.error).toHaveBeenCalledWith("Already decided.");
  });

  it("disables Approve while an approval runs", () => {
    mocks.approve.isPending = true;
    show("BOSS");
    expect((screen.getByRole("button", { name: "Approve INC-0001 for Deepa" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("opens the reason dialog for reject, cancel and reverse and closes it", () => {
    show("BOSS");
    fireEvent.click(screen.getByRole("button", { name: "Reject INC-0001 for Deepa" }));
    expect(screen.getByTestId("reason").textContent).toContain("reject p");
    fireEvent.click(screen.getByRole("button", { name: "keep reason" }));
    expect(screen.getByTestId("reason")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "close reason" }));
    expect(screen.queryByTestId("reason")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel INC-0002 for Deepa" }));
    expect(screen.getByTestId("reason").textContent).toContain("cancel a");
    fireEvent.click(screen.getByRole("button", { name: "close reason" }));
    fireEvent.click(screen.getByRole("button", { name: "Reverse the payment of INC-0003" }));
    expect(within(screen.getByTestId("reason")).getByText(/reverse d/)).toBeTruthy();
  });

  it("opens the pay sheet for an approved incentive and closes it", () => {
    show("ACCOUNTS");
    fireEvent.click(screen.getByRole("button", { name: "Pay INC-0002 to Deepa now" }));
    expect(screen.getByTestId("pay").textContent).toContain("pay a");
    fireEvent.click(screen.getByRole("button", { name: "keep pay" }));
    expect(screen.getByTestId("pay")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "close pay" }));
    expect(screen.queryByTestId("pay")).toBeNull();
  });
});
