// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PayoutApprovalDialog, type ReasonStep } from "./payout-approval-dialog";
import { PayoutLiabilitySheet } from "./payout-liability-sheet";

type Options = { onSuccess?: (value: unknown) => void; onError?: (e: Error) => void };
type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  step: undefined as unknown,
  record: undefined as unknown,
  net: undefined as unknown,
  approval: undefined as unknown,
  ledger: vi.fn(),
  list: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({
  useLiabilityStep: () => mocks.step,
  useRecordLiability: () => mocks.record,
  useNetClawback: () => mocks.net,
  useApprovePayoutStep: () => mocks.approval,
  usePayoutLedger: mocks.ledger,
  useVendorPayoutList: mocks.list,
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/datetime")>()), todayInIndia: () => "2026-10-12" }));

let step: Mutation;
let record: Mutation;
let net: Mutation;
let approval: Mutation;

const payout = (over: Record<string, unknown> = {}) => ({
  id: "po1",
  code: 12,
  status: "DUE",
  vendor: { id: "v1", name: "Deepa Staffing" },
  candidate: { name: "Deepa Candidate" },
  amountPaise: 1000000,
  outstandingPaise: 750000,
  joiningDate: "2026-09-01",
  replacementEndsOn: "2026-11-30",
  ...over,
});
const liability = (over: Record<string, unknown> = {}) => ({
  id: "l1",
  status: "PROPOSED",
  amountPaise: 300000,
  reason: "DROPOUT",
  droppedOn: "2026-10-05",
  daysServed: 34,
  periodDays: 90,
  rule: "PRO_RATA",
  recordedBy: { name: "Deepa Accounts" },
  note: null,
  decidedBy: null,
  decisionNote: null,
  reducedPaise: null,
  clawbackPaise: null,
  recoveredAt: null,
  recoveredBy: null,
  nettedIntoPayoutCode: null,
  ...over,
});
const ledger = (liabilities: unknown[]) => ({ data: { payments: [], adjustments: [], liabilities }, isPending: false, error: null });
const open = (value = payout(), canRecord = true, canDecide = true) => render(<PayoutLiabilitySheet payout={value as never} canRecord={canRecord} canDecide={canDecide} onOpenChange={vi.fn()} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  step = mut();
  record = mut();
  net = mut();
  approval = mut();
  mocks.step = step;
  mocks.record = record;
  mocks.net = net;
  mocks.approval = approval;
  mocks.ledger.mockReturnValue(ledger([]));
  mocks.list.mockReturnValue({ data: { items: [] } });
});
afterEach(cleanup);

describe("PayoutLiabilitySheet", () => {
  it("renders nothing for no payout", () => {
    render(<PayoutLiabilitySheet payout={null} canRecord canDecide onOpenChange={vi.fn()} />);
    expect(screen.queryByText(/No liability recorded/)).toBeNull();
  });

  it("shows the payout header with the replacement period end, or without it", () => {
    open();
    expect(screen.getByText(/Deepa Candidate · joined 1 Sep\w* 2026 · replacement period to 30 Nov 2026/)).toBeTruthy();
    cleanup();
    open(payout({ replacementEndsOn: null }));
    expect(screen.queryByText(/replacement period to/)).toBeNull();
  });

  it("shows loading and a load error", () => {
    mocks.ledger.mockReturnValue({ data: undefined, isPending: true, error: null });
    const view = open();
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
    view.unmount();
    mocks.ledger.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["No access."]) });
    open();
    expect(screen.getByText(/No access/)).toBeTruthy();
  });

  it("says no liability is recorded and offers the form to a recorder", () => {
    open();
    expect(screen.getByText("No liability recorded.")).toBeTruthy();
    expect(screen.getByRole("form", { name: "Record a liability" })).toBeTruthy();
  });

  it("hides the record form from a reader, from a cancelled payout and while a live liability exists", () => {
    open(payout(), false, false);
    expect(screen.queryByRole("form", { name: "Record a liability" })).toBeNull();
    cleanup();
    open(payout({ status: "CANCELLED" }));
    expect(screen.queryByRole("form", { name: "Record a liability" })).toBeNull();
    cleanup();
    mocks.ledger.mockReturnValue(ledger([liability()]));
    open();
    expect(screen.queryByRole("form", { name: "Record a liability" })).toBeNull();
  });

  it("offers the form again when the only liability was rejected", () => {
    mocks.ledger.mockReturnValue(ledger([liability({ status: "REJECTED", decidedBy: { name: "Deepa Owner" }, decisionNote: "Not valid" })]));
    open();
    expect(screen.getByRole("form", { name: "Record a liability" })).toBeTruthy();
    expect(screen.getByText("Rejected by Deepa Owner: Not valid")).toBeTruthy();
  });

  it("records a dropout with the day and a null note, then toasts", async () => {
    const user = userEvent.setup();
    open();
    expect((screen.getByLabelText(/Day they left/) as HTMLInputElement).value).toBe("2026-10-12");
    await user.click(screen.getByRole("button", { name: "Record liability" }));
    expect(record.mutate).toHaveBeenCalledWith({ id: "po1", body: { reason: "DROPOUT", droppedOn: "2026-10-12", note: null } }, expect.any(Object));
    (record.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Liability recorded. It waits for approval.");
  });

  it("records a replaced placement with a note", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("combobox", { name: /Why/ }));
    await user.click(await screen.findByRole("option", { name: "Placement replaced" }));
    await user.type(screen.getByLabelText("Note"), " Client asked ");
    await user.click(screen.getByRole("button", { name: "Record liability" }));
    expect(record.mutate).toHaveBeenCalledWith({ id: "po1", body: { reason: "REPLACED", droppedOn: "2026-10-12", note: "Client asked" } }, expect.any(Object));
  });

  it("shows the API's 422 and a busy button on the record form", () => {
    record.error = new ApiError(422, ["The day is outside the replacement period."]);
    record.isPending = true;
    open();
    expect(screen.getByText("The day is outside the replacement period.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
  });

  it("shows a proposed liability with amount, reason, days and rule, and a note", () => {
    mocks.ledger.mockReturnValue(ledger([liability({ note: "Left after a fight" })]));
    open();
    expect(screen.getByText("₹3,000")).toBeTruthy();
    expect(screen.getByText("Waiting for approval")).toBeTruthy();
    expect(screen.getByText(/Candidate dropped out on 5 Oct 2026, day 34 of 90 · Pro rata by days not served · recorded by Deepa Accounts/)).toBeTruthy();
    expect(screen.getByText("Left after a fight")).toBeTruthy();
  });

  it("approves a proposed liability for a decider, sending the trimmed note", async () => {
    const user = userEvent.setup();
    mocks.ledger.mockReturnValue(ledger([liability()]));
    open();
    await user.type(screen.getByLabelText("Note"), " Looks right ");
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(step.mutate).toHaveBeenCalledWith({ id: "l1", step: "approve", note: "Looks right" }, expect.any(Object));
    (step.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Liability approved.");
    (step.mutate.mock.calls[0]?.[1] as Options).onError?.(new Error("Already decided."));
    expect(mocks.toast.error).toHaveBeenCalledWith("Already decided.");
  });

  it("will not reject without a reason, then rejects with one", async () => {
    const user = userEvent.setup();
    mocks.ledger.mockReturnValue(ledger([liability()]));
    open();
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(mocks.toast.error).toHaveBeenCalledWith("Give a reason to reject.");
    expect(step.mutate).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("Note"), "Not a dropout");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(step.mutate).toHaveBeenCalledWith({ id: "l1", step: "reject", note: "Not a dropout" }, expect.any(Object));
    (step.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Liability rejected.");
  });

  it("gives a recorder who cannot decide no Approve or Reject", () => {
    mocks.ledger.mockReturnValue(ledger([liability()]));
    open(payout(), true, false);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByLabelText("Note")).toBeNull();
  });

  it("disables the decision buttons while a step runs", () => {
    step.isPending = true;
    mocks.ledger.mockReturnValue(ledger([liability()]));
    open();
    expect(screen.getByRole("button", { name: "Approve" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Reject" }).hasAttribute("disabled")).toBe(true);
  });

  it("shows an approved liability's held back and claw-back figures, who approved and the recovery", () => {
    mocks.ledger.mockReturnValue(
      ledger([
        liability({
          status: "APPROVED",
          decidedBy: { name: "Deepa Owner" },
          decisionNote: null,
          reducedPaise: 200000,
          clawbackPaise: 100000,
          recoveredAt: "2026-10-06T19:00:00Z",
          recoveredBy: { name: "Deepa Accounts" },
          nettedIntoPayoutCode: 15,
        }),
      ]),
    );
    open();
    expect(screen.getByText("Approved by Deepa Owner")).toBeTruthy();
    expect(screen.getByText(/₹2,000 held back from what was owed · ₹1,000 to take back · recovered 7 Oct 2026 by Deepa Accounts · netted into VPY-0015/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Mark claw-back recovered/ })).toBeNull();
  });

  it("falls back to zero and 'someone' when the API sent no figures or recoverer", () => {
    mocks.ledger.mockReturnValue(ledger([liability({ status: "APPROVED", decidedBy: { name: "Deepa Owner" }, recoveredAt: "2026-10-06T00:00:00Z", recoveredBy: null })]));
    open();
    expect(screen.getByText(/₹0 held back from what was owed · ₹0 to take back · recovered 6 Oct 2026 by someone/)).toBeTruthy();
  });

  it("marks an open claw-back as recovered with the note", async () => {
    const user = userEvent.setup();
    mocks.ledger.mockReturnValue(ledger([liability({ status: "APPROVED", decidedBy: { name: "Deepa Owner" }, decisionNote: "ok", reducedPaise: 0, clawbackPaise: 100000 })]));
    open();
    expect(screen.getByText("Approved by Deepa Owner: ok")).toBeTruthy();
    await user.type(screen.getByLabelText("Note"), "Refund ref 5");
    await user.click(screen.getByRole("button", { name: "Mark claw-back recovered" }));
    expect(step.mutate).toHaveBeenCalledWith({ id: "l1", step: "recover", note: "Refund ref 5" }, expect.any(Object));
    (step.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Claw-back marked as recovered.");
  });

  it("sends no note when none is typed", async () => {
    const user = userEvent.setup();
    mocks.ledger.mockReturnValue(ledger([liability({ status: "APPROVED", decidedBy: { name: "Deepa Owner" }, clawbackPaise: 100000 })]));
    open();
    await user.click(screen.getByRole("button", { name: "Mark claw-back recovered" }));
    expect(step.mutate).toHaveBeenCalledWith({ id: "l1", step: "recover", note: undefined }, expect.any(Object));
  });

  it("nets an open claw-back into another due payout that owes more than the claw-back", async () => {
    const user = userEvent.setup();
    mocks.ledger.mockReturnValue(ledger([liability({ status: "APPROVED", decidedBy: { name: "Deepa Owner" }, clawbackPaise: 100000 })]));
    mocks.list.mockReturnValue({
      data: {
        items: [
          { id: "po1", code: 12, outstandingPaise: 900000 },
          { id: "po2", code: 14, outstandingPaise: 50000 },
          { id: "po3", code: 15, outstandingPaise: 450000 },
        ],
      },
    });
    open();
    expect(mocks.list).toHaveBeenCalledWith({ vendorId: "v1", status: "DUE", pageSize: 50 });
    expect(screen.getByRole("button", { name: "Net into payout" }).hasAttribute("disabled")).toBe(true);
    await user.click(screen.getByRole("combobox", { name: "Payout to net against" }));
    expect(screen.queryByRole("option", { name: /VPY-0012/ })).toBeNull();
    expect(screen.queryByRole("option", { name: /VPY-0014/ })).toBeNull();
    await user.click(await screen.findByRole("option", { name: "VPY-0015 · owes ₹4,500" }));
    await user.click(screen.getByRole("button", { name: "Net into payout" }));
    expect(net.mutate).toHaveBeenCalledWith({ id: "l1", payoutId: "po3" }, expect.any(Object));
    (net.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith("Claw-back netted into the payout.");
    (net.mutate.mock.calls[0]?.[1] as Options).onError?.(new Error("Payout is not due."));
    expect(mocks.toast.error).toHaveBeenCalledWith("Payout is not due.");
  });

  it("says when no due payout owes enough, and tolerates a list still loading", () => {
    mocks.ledger.mockReturnValue(ledger([liability({ status: "APPROVED", decidedBy: { name: "Deepa Owner" }, clawbackPaise: 100000 })]));
    mocks.list.mockReturnValue({ data: undefined });
    open();
    expect(screen.getByRole("combobox", { name: "Payout to net against" }).textContent).toContain("No due payout owes enough");
  });

  it("gives a reader no netting form", () => {
    mocks.ledger.mockReturnValue(ledger([liability({ status: "APPROVED", decidedBy: { name: "Deepa Owner" }, clawbackPaise: 100000 })]));
    open(payout(), false, true);
    expect(screen.queryByRole("combobox", { name: "Payout to net against" })).toBeNull();
  });
});

describe("PayoutApprovalDialog", () => {
  const target = (stepName: ReasonStep["step"]): ReasonStep => ({ payout: payout() as never, step: stepName });
  const render_ = (t: ReasonStep | null, onOpenChange = vi.fn()) => render(<PayoutApprovalDialog target={t} onOpenChange={onOpenChange} />);

  it("renders nothing without a target", () => {
    render_(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["hold", "Hold payout VPY-0012?", /Deepa Staffing will not be paid ₹7,500 on VPY-0012 until the hold is released/, "Hold payout", "VPY-0012 is on hold."],
    ["revoke-approval", "Take approval back VPY-0012?", /VPY-0012 \(₹7,500 to Deepa Staffing\) can't be paid until it is approved again/, "Take approval back", "Approval of VPY-0012 taken back."],
    ["override-approve", "Approve anyway VPY-0012?", /not eligible yet\. As Owner you can approve ₹7,500 to Deepa Staffing early/, "Approve anyway", "VPY-0012 approved as an exception."],
  ] as const)("%s: words the dialog and sends the step with the trimmed reason", async (stepName, title, description, action, doneToast) => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render_(target(stepName), onOpenChange);
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    expect(screen.getByText(description)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: action }));
    expect(screen.getByText("Give a reason.")).toBeTruthy();
    expect(approval.mutate).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/Reason/), "  Because  ");
    await user.click(screen.getByRole("button", { name: action }));
    expect(approval.mutate).toHaveBeenCalledWith({ id: "po1", step: stepName, reason: "Because" }, expect.any(Object));
    (approval.mutate.mock.calls[0]?.[1] as Options).onSuccess?.({});
    expect(mocks.toast.success).toHaveBeenCalledWith(doneToast);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the API's 403 with the pending label, and Close dismisses", async () => {
    const user = userEvent.setup();
    approval.error = new ApiError(403, ["Only the Owner can approve early."]);
    approval.isPending = true;
    const onOpenChange = vi.fn();
    render_(target("override-approve"), onOpenChange);
    expect(screen.getByText("Only the Owner can approve early.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approving…" }).hasAttribute("disabled")).toBe(true);
    const close = screen.getAllByRole("button", { name: "Close" }).find((b) => b.closest("form"));
    await user.click(close as HTMLElement);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("labels the pending buttons of the other two steps", () => {
    approval.isPending = true;
    render_(target("hold"));
    expect(screen.getByRole("button", { name: "Holding…" })).toBeTruthy();
    cleanup();
    render_(target("revoke-approval"));
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
  });
});
