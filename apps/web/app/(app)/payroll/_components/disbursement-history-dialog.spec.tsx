// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { ReconciliationRow } from "./disbursement-queries";
import { DisbursementHistoryDialog } from "./disbursement-history-dialog";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useDisbursements: vi.fn(), useReverseDisbursement: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./disbursement-queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));

const row = { id: "p1", code: 5, month: "2026-10", weekStart: null, netPaise: 4000000, employee: { name: "Deepa" } } as unknown as ReconciliationRow;
const item = (over: Record<string, unknown> = {}) => ({
  id: "d1",
  status: "PAID",
  amountPaise: 1500050,
  reference: "UTR-1",
  paidOn: "2026-10-10",
  recordedBy: { name: "Deepa" },
  failureReason: null,
  reversedBy: null,
  reversedAt: null,
  reverseReason: null,
  ...over,
});
let reverse: Mutation;
const onOpenChange = vi.fn();
const show = (r: ReconciliationRow | null = row) => render(<DisbursementHistoryDialog row={r} onOpenChange={onOpenChange} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  reverse = { mutate: vi.fn(), isPending: false, error: null };
  q.useReverseDisbursement.mockReturnValue(reverse);
  q.useDisbursements.mockReturnValue({ data: { items: [item()] }, isPending: false, error: null });
});
afterEach(cleanup);

describe("DisbursementHistoryDialog", () => {
  it("renders nothing without a row", () => {
    show(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("describes the payslip and lists a payment with INR amount, reference, date and who recorded it", () => {
    show();
    expect(screen.getByText("Payments for PAY-0005")).toBeTruthy();
    expect(screen.getByText("Deepa, October 2026. Net pay ₹40,000.")).toBeTruthy();
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.getByText("₹15,000.50")).toBeTruthy();
    expect(screen.getByText("UTR-1")).toBeTruthy();
    expect(screen.getByText("10 Oct 2026 · recorded by Deepa")).toBeTruthy();
  });

  it("shows skeletons while loading, the empty sentence, and the API error", () => {
    q.useDisbursements.mockReturnValue({ data: undefined, isPending: true, error: null });
    const a = show();
    expect(a.baseElement.querySelectorAll('[data-slot="skeleton"]').length).toBe(2);
    a.unmount();
    q.useDisbursements.mockReturnValue({ data: { items: [] }, isPending: false, error: null });
    const b = show();
    expect(screen.getByText("Nothing has been recorded for this payslip yet.")).toBeTruthy();
    b.unmount();
    q.useDisbursements.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["History unavailable."]) });
    show();
    expect(screen.getByText("History unavailable.")).toBeTruthy();
  });

  it("explains a refused payment and a reversed one, with no Reverse button on either", () => {
    q.useDisbursements.mockReturnValue({
      data: {
        items: [
          item({ id: "d2", status: "FAILED", failureReason: "Account frozen" }),
          item({ id: "d3", status: "REVERSED", reversedBy: { name: "Deepa" }, reversedAt: "2026-10-12T19:00:00Z", reverseReason: "Bounced" }),
        ],
      },
      isPending: false,
      error: null,
    });
    show();
    expect(screen.getByText("Bank's reason: Account frozen")).toBeTruthy();
    expect(screen.getByText(/Reversed by Deepa, 13 Oct.*: Bounced/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Reverse the/ })).toBeNull();
  });

  it("a reversed row without its reverser prints no reversal line", () => {
    q.useDisbursements.mockReturnValue({ data: { items: [item({ status: "REVERSED" })] }, isPending: false, error: null });
    show();
    expect(screen.queryByText(/Reversed by/)).toBeNull();
  });

  it("reverses a paid payment after asking for a reason", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Reverse the ₹15,000.50 payment UTR-1" }));
    expect(screen.getByText("Reverse this payment?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reverse payment" }));
    expect(screen.getByText("Give a reason for the reversal.")).toBeTruthy();
    expect(reverse.mutate).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/^Reason/), " Bounced ");
    await user.click(screen.getByRole("button", { name: "Reverse payment" }));
    const [body, opts] = reverse.mutate.mock.calls[0];
    expect(body).toEqual({ id: "d1", reason: "Bounced" });
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("₹15,000.50 reversed. It is owed again.");
    expect(screen.queryByText("Reverse this payment?")).toBeNull();
  });

  it("shows the API's refusal, Reversing… and closes on Cancel", async () => {
    const user = userEvent.setup();
    reverse.error = new ApiError(409, ["Already reversed."]);
    reverse.isPending = true;
    show();
    await user.click(screen.getByRole("button", { name: /Reverse the/ }));
    expect(screen.getByText("Already reversed.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reversing…" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Reverse this payment?")).toBeNull();
  });
});
