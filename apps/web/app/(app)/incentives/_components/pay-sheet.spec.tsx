// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PaySheet } from "./pay-sheet";
import type { Incentive } from "./queries";

const q = vi.hoisted(() => ({ usePayIncentive: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
let pay: Mutation;

const incentive = {
  id: "i1",
  code: 7,
  ruleName: "Monthly joining bonus",
  amountPaise: 550000,
  recipient: { name: "Deepa" },
  candidate: { name: "Asha" },
} as unknown as Incentive;

const onOpenChange = vi.fn();

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-12T19:00:00Z"));
  pay = { mutate: vi.fn(), isPending: false, error: null };
  q.usePayIncentive.mockReturnValue(pay);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("PaySheet", () => {
  it("renders nothing while no incentive is chosen", () => {
    render(<PaySheet incentive={null} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows who is paid, the amount in rupees and defaults the date to today in India", () => {
    render(<PaySheet incentive={incentive} onOpenChange={onOpenChange} />);
    expect(screen.getByText("Pay incentive now")).toBeTruthy();
    expect(screen.getByText("Deepa")).toBeTruthy();
    expect(screen.getByText("₹5,500")).toBeTruthy();
    expect(screen.getByText(/INC-0007/)).toBeTruthy();
    expect(screen.getByText(/Asha/)).toBeTruthy();
    // 19:00 UTC on the 12th is already the 13th in Kolkata.
    const date = screen.getByLabelText(/^Date paid/) as HTMLInputElement;
    expect(date.value).toBe("2026-10-13");
    expect(date.max).toBe("2026-10-13");
  });

  it("leaves the candidate out when the incentive has none", () => {
    render(<PaySheet incentive={{ ...incentive, candidate: null } as unknown as Incentive} onOpenChange={onOpenChange} />);
    expect(screen.queryByText(/Asha/)).toBeNull();
  });

  it("sends the date, the bank transfer default and a trimmed reference, then toasts and closes", () => {
    render(<PaySheet incentive={incentive} onOpenChange={onOpenChange} />);
    fireEvent.change(screen.getByLabelText("Reference"), { target: { value: "  UTR123  " } });
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    const [vars, opts] = pay.mutate.mock.calls[0];
    expect(vars).toEqual({ id: "i1", body: { paidOn: "2026-10-13", method: "BANK_TRANSFER", reference: "UTR123" } });
    opts.onSuccess({ code: 7, amountPaise: 550000, recipient: { name: "Deepa" } });
    expect(toast.success).toHaveBeenCalledWith("INC-0007 paid: ₹5,500 to Deepa.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends a null reference when it is left empty", () => {
    render(<PaySheet incentive={incentive} onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    expect(pay.mutate.mock.calls[0][0].body.reference).toBeNull();
  });

  it("sends the method that was chosen", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<PaySheet incentive={incentive} onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole("combobox", { name: /Paid by/ }));
    const options = screen.getAllByRole("option");
    const second = options[1];
    expect(second).toBeTruthy();
    await user.click(second as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    expect(pay.mutate.mock.calls[0][0].body.method).not.toBe("BANK_TRANSFER");
  });

  it("shows the API's refusal (422) in the form and disables the button while saving", () => {
    pay.error = new ApiError(422, ["The date is before the day it was approved."]);
    pay.isPending = true;
    render(<PaySheet incentive={incentive} onOpenChange={onOpenChange} />);
    expect(screen.getByText("The date is before the day it was approved.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("closes without paying on Cancel", () => {
    render(<PaySheet incentive={incentive} onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(pay.mutate).not.toHaveBeenCalled();
  });
});
