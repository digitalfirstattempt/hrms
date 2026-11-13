// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { RunPayrollDialog } from "./run-payroll-dialog";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useRunPayroll: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let run: Mutation;
const onOpenChange = vi.fn();
const onDone = vi.fn();
const show = (open = true) => render(<RunPayrollDialog open={open} onOpenChange={onOpenChange} onDone={onDone} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  // 19:00 UTC on Tuesday 13 Oct 2026 is already Wednesday 14 Oct in India.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-13T19:00:00Z") });
  run = { mutate: vi.fn(), isPending: false, error: null };
  q.useRunPayroll.mockReturnValue(run);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("RunPayrollDialog", () => {
  it("renders nothing while closed", () => {
    show(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("starts on a monthly run for the current month in India", () => {
    show();
    expect(screen.getByRole("radio", { name: "Monthly" })).toHaveProperty("checked", true);
    expect(screen.getByLabelText(/^Month \*/)).toHaveProperty("value", "2026-10");
  });

  it("runs payroll for the typed month, shows the summary toast and reports the month", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    show();
    fireEvent.change(screen.getByLabelText(/^Month \*/), { target: { value: "2026-09" } });
    await user.click(screen.getByRole("button", { name: "Run payroll" }));
    const [body, opts] = run.mutate.mock.calls[0];
    expect(body).toEqual({ month: "2026-09" });
    opts.onSuccess({ month: "2026-09", weekStart: null, created: 2, alreadyGenerated: 0, missingSalary: 0, negativeNet: 0, negativeNetPeople: [], settled: 0, settledPeople: [], employerContributionsPaise: 0, agencyCostPaise: 0 });
    expect(toast.success).toHaveBeenCalledWith("Wrote 2 payslips for September 2026.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onDone).toHaveBeenCalledWith("2026-09");
  });

  it("disables the button when the month is cleared", () => {
    show();
    fireEvent.change(screen.getByLabelText(/^Month \*/), { target: { value: "" } });
    expect(screen.getByRole("button", { name: "Run payroll" })).toHaveProperty("disabled", true);
  });

  it("switches to weekly, starts on this week's Monday and sends the week", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    show();
    await user.click(screen.getByRole("radio", { name: "Weekly" }));
    expect(screen.getByLabelText(/^Week starting on/)).toHaveProperty("value", "2026-10-12");
    await user.click(screen.getByRole("button", { name: "Run payroll" }));
    expect(run.mutate.mock.calls[0][0]).toEqual({ week: "2026-10-12" });
  });

  it("refuses a week that is not a Monday and one after today", () => {
    show();
    fireEvent.click(screen.getByRole("radio", { name: "Weekly" }));
    const week = screen.getByLabelText(/^Week starting on/);
    fireEvent.change(week, { target: { value: "2026-10-13" } });
    expect(week.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("button", { name: "Run payroll" })).toHaveProperty("disabled", true);
    fireEvent.change(week, { target: { value: "2026-10-19" } });
    expect(screen.getByRole("button", { name: "Run payroll" })).toHaveProperty("disabled", true);
    fireEvent.change(week, { target: { value: "2026-10-05" } });
    expect(week.getAttribute("aria-invalid")).toBe("false");
    expect(screen.getByRole("button", { name: "Run payroll" })).toHaveProperty("disabled", false);
  });

  it("goes back to monthly from weekly", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    show();
    await user.click(screen.getByRole("radio", { name: "Weekly" }));
    await user.click(screen.getByRole("radio", { name: "Monthly" }));
    expect(screen.getByLabelText(/^Month \*/)).toBeTruthy();
  });

  it("shows Running… and disables the button while the run is in flight", () => {
    run.isPending = true;
    show();
    expect(screen.getByRole("button", { name: "Running…" })).toHaveProperty("disabled", true);
  });

  it("shows the API's sentence when a non-Owner is refused (403)", () => {
    run.error = new ApiError(403, ["Only the Owner can run payroll."]);
    show();
    expect(screen.getByText("Only the Owner can run payroll.")).toBeTruthy();
  });

  it("Cancel closes the dialog without running", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    show();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(run.mutate).not.toHaveBeenCalled();
  });
});
