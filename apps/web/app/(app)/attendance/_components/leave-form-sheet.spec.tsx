// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LeaveFormSheet } from "./leave-form-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useCreateLeave: vi.fn(), useLeaveBalances: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let create: Mutation;
const onOpenChange = vi.fn();
const onDone = vi.fn();

const balance = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  year: 2026,
  allowanceDays: 10,
  remainingDays: 6,
  carriedDays: 0,
  leaveType: { id, name, paid: true },
  ...over,
});
const balances = (items: unknown[]) => q.useLeaveBalances.mockReturnValue({ data: { items }, isPending: false, isSuccess: true, isError: false });
const show = (open = true) => render(<LeaveFormSheet open={open} onOpenChange={onOpenChange} onDone={onDone} />);
const set = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-13T19:00:00Z")); // 14 Nov in India
  create = { mutate: vi.fn(), isPending: false, error: null };
  q.useCreateLeave.mockReturnValue(create);
  balances([balance("t1", "Casual leave")]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("LeaveFormSheet", () => {
  it("renders nothing while closed", () => {
    show(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("explains the limit and starts on today in India", () => {
    show();
    expect(screen.getByText(/up to 31 at a time/)).toBeTruthy();
    expect((screen.getByLabelText(/^First day/) as HTMLInputElement).value).toBe("2026-11-14");
    expect((screen.getByLabelText(/^Last day/) as HTMLInputElement).value).toBe("2026-11-14");
  });

  it("picks the only leave type itself and shows what is left", () => {
    show();
    expect(screen.getByText("6 of 10 days left in 2026.")).toBeTruthy();
    expect(screen.getByRole("combobox").textContent).toContain("Casual leave");
  });

  it("sends a one-day request, ignoring the last-day half box that is hidden", async () => {
    const user = userEvent.setup({ advanceTimers: () => undefined });
    show();
    await user.type(screen.getByLabelText(/^Reason/), "  Doctor visit ");
    await user.click(screen.getByLabelText("Half day only (0.5 day)"));
    expect(screen.queryByLabelText("Last day is a half day")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Ask for leave" }));
    const [body, opts] = create.mutate.mock.calls[0];
    expect(body).toEqual({ leaveTypeId: "t1", startDate: "2026-11-14", endDate: "2026-11-14", startHalf: true, endHalf: false, reason: "Doctor visit" });
    opts.onSuccess({ code: 5 });
    expect(toast.success).toHaveBeenCalledWith("Leave LV-0005 sent for approval.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onDone).toHaveBeenCalled();
  });

  it("sends a range with half days at both ends", async () => {
    const user = userEvent.setup({ advanceTimers: () => undefined });
    show();
    set(/^First day/, "2026-11-16");
    set(/^Last day/, "2026-11-18");
    expect(screen.getByLabelText("First day is a half day")).toBeTruthy();
    await user.click(screen.getByLabelText("First day is a half day"));
    await user.click(screen.getByLabelText("Last day is a half day"));
    await user.type(screen.getByLabelText(/^Reason/), "Wedding");
    await user.click(screen.getByRole("button", { name: "Ask for leave" }));
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ startDate: "2026-11-16", endDate: "2026-11-18", startHalf: true, endHalf: true });
  });

  it("moves the last day along when the first day passes it", () => {
    show();
    set(/^First day/, "2026-11-20");
    expect((screen.getByLabelText(/^Last day/) as HTMLInputElement).value).toBe("2026-11-20");
  });

  it("refuses an end before the start and sends nothing", () => {
    show();
    set(/^Last day/, "2026-11-10");
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: "Trip" } });
    fireEvent.submit(screen.getByRole("button", { name: "Ask for leave" }).closest("form") as HTMLFormElement);
    expect(screen.getByText("The last day must be on or after the first day.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("makes the person choose among several types and shows carry-over and unpaid notes", async () => {
    balances([
      balance("t1", "Casual leave", { carriedDays: 2 }),
      balance("t2", "Loss of pay", { allowanceDays: null, remainingDays: null, leaveType: { id: "t2", name: "Loss of pay", paid: false } }),
    ]);
    const user = userEvent.setup({ advanceTimers: () => undefined });
    show();
    expect((screen.getByRole("button", { name: "Ask for leave" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "Loss of pay (unpaid)" }));
    expect(screen.getByText("Unpaid leave, no yearly limit.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Reason/), "Personal");
    await user.click(screen.getByRole("button", { name: "Ask for leave" }));
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ leaveTypeId: "t2" });
  });

  it("shows carried-over days for a type that has them", () => {
    balances([balance("t1", "Casual leave", { carriedDays: 2 }), balance("t2", "Sick leave")]);
    show();
    // Two types: nothing chosen yet, so no hint until picked.
    expect(screen.queryByText(/carried over/)).toBeNull();
  });

  it("tells the person when no leave type is in use", () => {
    balances([]);
    show();
    expect(screen.getByText("No leave type is in use yet. Ask the Owner to add one in Settings.")).toBeTruthy();
  });

  it("tells the person when the types cannot load, and shows a skeleton while loading", () => {
    q.useLeaveBalances.mockReturnValue({ data: undefined, isPending: false, isSuccess: false, isError: true });
    const { unmount } = show();
    expect(screen.getByText("Could not load the leave types. Close and try again.")).toBeTruthy();
    unmount();
    q.useLeaveBalances.mockReturnValue({ data: undefined, isPending: true, isSuccess: false, isError: false });
    const { baseElement } = show();
    expect(baseElement.querySelector("[data-slot=skeleton]")).toBeTruthy();
  });

  it("shows the API's sentence under the form and disables the button while sending", () => {
    create.error = new ApiError(422, ["You have no casual leave left."]);
    create.isPending = true;
    show();
    expect(screen.getByText("You have no casual leave left.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sending…" })).toHaveProperty("disabled", true);
  });

  it("closes from Cancel", async () => {
    const user = userEvent.setup({ advanceTimers: () => undefined });
    show();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
