// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SettlementPayments } from "./settlement-payments";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useSettlementPayments: vi.fn(), usePaySettlement: vi.fn(), useReverseSettlementPayment: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./settlement-payment-queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));

let pay: Mutation;
let reverse: Mutation;
const totals = { approvedPaise: 9000000, paidPaise: 2500050, unpaidPaise: 6499950, unpaidCount: 2 };
const unpaid = (over: Record<string, unknown> = {}) => ({
  settlementId: "s1",
  employee: { name: "Deepa" },
  lastWorkingDay: "2026-10-09",
  netPaise: 4500000,
  state: "UNPAID",
  failedCount: 0,
  reversedCount: 0,
  payments: [],
  ...over,
});
const paidPayment = { id: "x1", status: "PAID", reference: "UTR-1", paidOn: "2026-10-10", amountPaise: 4500000, failureReason: null, reverseReason: null };
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, page: 1, pageSize: 20, total: items.length, totals, ...over });
const result = (data: unknown, over: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, ...over });
const show = (props: { month?: string; q?: string } = {}) => render(<SettlementPayments month={props.month ?? "2026-10"} q={props.q ?? ""} />);
const setup = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-13T19:00:00Z") });
  pay = { mutate: vi.fn(), isPending: false, error: null };
  reverse = { mutate: vi.fn(), isPending: false, error: null };
  q.usePaySettlement.mockReturnValue(pay);
  q.useReverseSettlementPayment.mockReturnValue(reverse);
  q.useSettlementPayments.mockReturnValue(result(page([unpaid()])));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("SettlementPayments list", () => {
  it("asks for the month's page with the search", () => {
    show({ q: "deepa" });
    expect(q.useSettlementPayments).toHaveBeenCalledWith({ month: "2026-10", q: "deepa", page: 1, pageSize: 20 });
  });

  it("shows the API's error", () => {
    q.useSettlementPayments.mockReturnValue(result(undefined, { error: new ApiError(500, ["Settlements failed."]) }));
    show();
    expect(screen.getByText("Settlements failed.")).toBeTruthy();
  });

  it("renders nothing while loading or when the month has no settlements", () => {
    q.useSettlementPayments.mockReturnValue(result(undefined, { isPending: true }));
    const first = show();
    expect(first.container.textContent).toBe("");
    first.unmount();
    q.useSettlementPayments.mockReturnValue(result(page([], { totals: { ...totals, approvedPaise: 0 } })));
    const second = show();
    expect(second.container.textContent).toBe("");
  });

  it("prints the month's totals from paise and each unpaid settlement", () => {
    show();
    expect(screen.getByText("Approved for 2026-10: ₹90,000, paid ₹25,000.50, still to pay ₹64,999.50 (2).")).toBeTruthy();
    const row = screen.getByText("Deepa").closest("tr")!;
    expect(within(row).getByText("9 Oct 2026")).toBeTruthy();
    expect(within(row).getByText("₹45,000")).toBeTruthy();
    expect(within(row).getByText("Unpaid")).toBeTruthy();
  });

  it("shows a paid settlement with its reference and date, plus refused and reversed counts and each earlier attempt", () => {
    q.useSettlementPayments.mockReturnValue(
      result(
        page([
          unpaid({
            state: "PAID",
            failedCount: 1,
            reversedCount: 2,
            payments: [
              paidPayment,
              { id: "x2", status: "FAILED", reference: "UTR-0", paidOn: "2026-10-09", amountPaise: 4500000, failureReason: "Account closed", reverseReason: null },
              { id: "x3", status: "REVERSED", reference: "UTR-R", paidOn: "2026-10-08", amountPaise: 4500000, failureReason: null, reverseReason: "Bank took it back" },
            ],
          }),
        ]),
      ),
    );
    show();
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.getByText("1 refused")).toBeTruthy();
    expect(screen.getByText("2 reversed")).toBeTruthy();
    expect(screen.getByText("UTR-1 · 10 Oct 2026")).toBeTruthy();
    expect(screen.getByText("Failed · UTR-0 · Account closed")).toBeTruthy();
    expect(screen.getByText("Reversed · UTR-R · Bank took it back")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Record a settlement payment/ })).toBeNull();
  });

  it("pages within the section", async () => {
    const user = setup();
    q.useSettlementPayments.mockReturnValue(result(page([unpaid()], { total: 45 })));
    show();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(q.useSettlementPayments).toHaveBeenLastCalledWith({ month: "2026-10", q: undefined, page: 2, pageSize: 20 });
  });
});

describe("SettlementPayments record payment", () => {
  it("needs a reference, then records a paid settlement with today's date in India", async () => {
    const user = setup();
    show();
    await user.click(screen.getByRole("button", { name: "Record a settlement payment for Deepa" }));
    expect(screen.getByText(/The settlement is ₹45,000, paid in full and once/)).toBeTruthy();
    expect(screen.getByLabelText(/^Date/)).toHaveProperty("value", "2026-10-14");
    await user.click(screen.getByRole("button", { name: "Record" }));
    expect(screen.getByText("Enter the bank reference.")).toBeTruthy();
    expect(pay.mutate).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/^Bank reference/), " UTR-55 ");
    fireEvent.change(screen.getByLabelText(/^Date/), { target: { value: "2026-10-12" } });
    await user.click(screen.getByRole("button", { name: "Record" }));
    const [body, opts] = pay.mutate.mock.calls[0];
    expect(body).toEqual({ settlementId: "s1", outcome: "PAID", reference: "UTR-55", paidOn: "2026-10-12", reason: undefined });
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Settlement of ₹45,000 recorded paid for Deepa.");
    expect(screen.queryByText("Record settlement payment")).toBeNull();
  });

  it("a refusal needs the bank's reason and is toasted as failed", async () => {
    const user = setup();
    show();
    await user.click(screen.getByRole("button", { name: "Record a settlement payment for Deepa" }));
    await user.click(screen.getByRole("radio", { name: /Refused it/ }));
    await user.type(screen.getByLabelText(/^Bank reference/), "UTR-F");
    await user.click(screen.getByRole("button", { name: "Record" }));
    expect(screen.getByText("Enter the bank's reason for the failure.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Bank's reason/), "Wrong IFSC");
    await user.click(screen.getByRole("button", { name: "Record" }));
    const [body, opts] = pay.mutate.mock.calls[0];
    expect(body).toMatchObject({ outcome: "FAILED", reason: "Wrong IFSC" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Failed payment recorded for Deepa.");
  });

  it("shows the API's 409 sentence, Saving… and Cancel closes", async () => {
    const user = setup();
    pay.error = new ApiError(409, ["Settlement already paid."]);
    pay.isPending = true;
    show();
    await user.click(screen.getByRole("button", { name: "Record a settlement payment for Deepa" }));
    expect(screen.getByText("Settlement already paid.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Record settlement payment")).toBeNull();
  });
});

describe("SettlementPayments reverse payment", () => {
  const withPaid = () => q.useSettlementPayments.mockReturnValue(result(page([unpaid({ state: "PAID", payments: [paidPayment] })])));

  it("needs a reason, then reverses the paid payment", async () => {
    const user = setup();
    withPaid();
    show();
    await user.click(screen.getByRole("button", { name: "Reverse the settlement payment UTR-1 for Deepa" }));
    expect(screen.getByText("Reverse this settlement payment?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reverse payment" }));
    expect(screen.getByText("Give a reason for the reversal.")).toBeTruthy();
    expect(reverse.mutate).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/^Reason/), " Money came back ");
    await user.click(screen.getByRole("button", { name: "Reverse payment" }));
    const [body, opts] = reverse.mutate.mock.calls[0];
    expect(body).toEqual({ id: "x1", reason: "Money came back" });
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("₹45,000 reversed. The settlement is unpaid again.");
    expect(screen.queryByText("Reverse this settlement payment?")).toBeNull();
  });

  it("shows the API's refusal and Reversing…; Cancel closes", async () => {
    const user = setup();
    withPaid();
    reverse.error = new ApiError(403, ["Only the Owner can reverse."]);
    reverse.isPending = true;
    show();
    await user.click(screen.getByRole("button", { name: /Reverse the settlement payment/ }));
    expect(screen.getByText("Only the Owner can reverse.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reversing…" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Reverse this settlement payment?")).toBeNull();
  });
});
