// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeeMfaReset } from "./employee-mfa-reset";

const mfa = vi.hoisted(() => ({ useMfaStatus: vi.fn(), useResetMfa: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/mfa", () => mfa);
vi.mock("sonner", () => ({ toast }));

type Mutation = { mutate: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
let reset: Mutation;

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  reset = { mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null };
  mfa.useResetMfa.mockReturnValue(reset);
  mfa.useMfaStatus.mockReturnValue({ data: { enabled: false } });
});
afterEach(cleanup);

const show = () => render(<EmployeeMfaReset employeeId="emp-1" employeeName="Deepa" />);
const open = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Reset two-step verification" }));

describe("EmployeeMfaReset", () => {
  it("explains the reset and keeps the dialog closed until asked", () => {
    show();
    expect(screen.getByText(/If Deepa lost their phone/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("resets without a code when the Owner has no second factor", async () => {
    const user = userEvent.setup();
    show();
    await open(user);
    expect(screen.getByText(/Deepa is signed out on every device/)).toBeTruthy();
    expect(screen.queryByLabelText(/Your authentication or recovery code/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Reset" }));
    const [args, opts] = reset.mutate.mock.calls[0];
    expect(args).toEqual({ userId: "emp-1", code: undefined });
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Two-step verification reset.");
    expect(reset.reset).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks for the Owner's own code when they have two-step verification on, and sends it trimmed", async () => {
    const user = userEvent.setup();
    mfa.useMfaStatus.mockReturnValue({ data: { enabled: true } });
    show();
    await open(user);
    await user.type(screen.getByLabelText(/Your authentication or recovery code/), "  123456 ");
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(reset.mutate.mock.calls[0][0]).toEqual({ userId: "emp-1", code: "123456" });
  });

  it("toasts the API sentence when the code is refused", async () => {
    const user = userEvent.setup();
    show();
    await open(user);
    await user.click(screen.getByRole("button", { name: "Reset" }));
    reset.mutate.mock.calls[0][1].onError(new ApiError(400, ["That code is not right."]));
    expect(toast.error).toHaveBeenCalledWith("That code is not right.");
  });

  it("shows the failed submit's error inside the dialog", async () => {
    const user = userEvent.setup();
    reset.error = new ApiError(409, ["Nothing to reset."]);
    show();
    await open(user);
    expect(screen.getByText("Nothing to reset.")).toBeTruthy();
  });

  it("Cancel closes the dialog and clears the mutation's error", async () => {
    const user = userEvent.setup();
    show();
    await open(user);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(reset.reset).toHaveBeenCalled();
    expect(reset.mutate).not.toHaveBeenCalled();
  });

  it("shows Resetting… and disables the button while running", async () => {
    const user = userEvent.setup();
    reset.isPending = true;
    show();
    await open(user);
    expect((screen.getByRole("button", { name: "Resetting…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("treats a still-loading status as no code needed", async () => {
    const user = userEvent.setup();
    mfa.useMfaStatus.mockReturnValue({ data: undefined });
    show();
    await open(user);
    expect(screen.queryByLabelText(/Your authentication or recovery code/)).toBeNull();
  });
});
