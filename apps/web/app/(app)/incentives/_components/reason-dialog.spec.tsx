// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Incentive, ReasonAction } from "./queries";
import { ReasonDialog } from "./reason-dialog";

const q = vi.hoisted(() => ({ useIncentiveReason: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
let mutation: Mutation;
const onOpenChange = vi.fn();

const incentive = { id: "i1", code: 12, amountPaise: 150000, recipient: { name: "Deepa" } } as unknown as Incentive;
const show = (action: ReasonAction) => render(<ReasonDialog request={{ action, incentive }} onOpenChange={onOpenChange} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mutation = { mutate: vi.fn(), isPending: false, error: null };
  q.useIncentiveReason.mockReturnValue(mutation);
});
afterEach(cleanup);

describe("ReasonDialog", () => {
  it("renders nothing without a request", () => {
    render(<ReasonDialog request={null} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    ["reject", "Reject INC-0012?", "Reject incentive", "rejected", "Keep it", /Deepa will not be paid ₹1,500/],
    ["cancel", "Cancel INC-0012?", "Cancel incentive", "cancelled", "Keep it", /Deepa will not be paid ₹1,500/],
    ["reverse", "Reverse the payment of INC-0012?", "Reverse payment", "reversed", "Close", /The ₹1,500 paid to Deepa is taken back/],
  ] as const)("words a %s for the person and amount", (action, title, button, _done, keep, description) => {
    show(action);
    expect(q.useIncentiveReason).toHaveBeenCalledWith(action);
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(description)).toBeTruthy();
    expect(screen.getByRole("button", { name: button })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: keep }).length).toBeGreaterThan(0);
  });

  it("asks for a reason and sends nothing when it is blank", () => {
    show("reject");
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Reject incentive" }));
    expect(screen.getByText("Give a reason.")).toBeTruthy();
    expect(mutation.mutate).not.toHaveBeenCalled();
  });

  it("sends the trimmed reason, toasts the outcome and closes", () => {
    show("cancel");
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: "  Candidate left in week one  " } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel incentive" }));
    const [vars, opts] = mutation.mutate.mock.calls[0];
    expect(vars).toEqual({ id: "i1", reason: "Candidate left in week one" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("INC-0012 cancelled.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("clears an earlier 'Give a reason.' once a reason is sent", () => {
    show("reverse");
    fireEvent.click(screen.getByRole("button", { name: "Reverse payment" }));
    expect(screen.getByText("Give a reason.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: "Wrong account" } });
    fireEvent.click(screen.getByRole("button", { name: "Reverse payment" }));
    expect(screen.queryByText("Give a reason.")).toBeNull();
    expect(mutation.mutate).toHaveBeenCalledTimes(1);
  });

  it("shows the API's 409 and a busy label while the request runs", () => {
    mutation.error = new ApiError(409, ["It was already paid out through payroll."]);
    mutation.isPending = true;
    show("reverse");
    expect(screen.getByText("It was already paid out through payroll.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Reversing…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("uses the busy wording of each action", () => {
    mutation.isPending = true;
    show("reject");
    expect(screen.getByRole("button", { name: "Rejecting…" })).toBeTruthy();
    cleanup();
    show("cancel");
    expect(screen.getByRole("button", { name: "Cancelling…" })).toBeTruthy();
  });

  it("closes from the keep button", () => {
    show("reject");
    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
