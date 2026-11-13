// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeeIdentity } from "./employee-identity";

const q = vi.hoisted(() => ({ useEmployeeIdentity: vi.fn(), useRevealIdentity: vi.fn(), useUpdateEmployeeIdentity: vi.fn() }));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("@/lib/session", () => session);
vi.mock("sonner", () => ({ toast }));

const identity = (over: Record<string, unknown> = {}) => ({
  aadhaar: "XXXX XXXX 1234",
  pan: "ABXXXXX34F",
  bankAccount: "XXXXXX7890",
  uan: null,
  esicNumber: null,
  bankName: "HDFC Bank",
  ifsc: "HDFC0001234",
  accountHolderName: null,
  ...over,
});

type Reveal = { mutate: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; isPending: boolean };
let reveal: Reveal;
const query = (over: Record<string, unknown> = {}) => ({ data: identity(), error: null, isPending: false, refetch: vi.fn(), ...over });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  reveal = { mutate: vi.fn(), reset: vi.fn(), isPending: false };
  q.useRevealIdentity.mockReturnValue(reveal);
  q.useUpdateEmployeeIdentity.mockReturnValue({ mutate: vi.fn(), error: null, isPending: false });
  q.useEmployeeIdentity.mockReturnValue(query());
  session.useCurrentUser.mockReturnValue({ id: "owner", role: "BOSS" });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const show = () => render(<EmployeeIdentity employeeId="emp-1" employeeName="Deepa" />);

describe("EmployeeIdentity", () => {
  it("shows masked values, plain bank fields and Not added for empty ones", () => {
    show();
    expect(screen.getByText("XXXX XXXX 1234")).toBeTruthy();
    expect(screen.getByText("HDFC Bank")).toBeTruthy();
    expect(screen.getByText("HDFC0001234")).toBeTruthy();
    // UAN, ESIC number and account holder are empty.
    expect(screen.getAllByText("Not added")).toHaveLength(3);
    expect(screen.getByText(/Stored encrypted and shown masked. Every reveal and change is logged/)).toBeTruthy();
  });

  it("says the details are the person's own when a Recruiter views themself, with no Edit", () => {
    session.useCurrentUser.mockReturnValue({ id: "emp-1", role: "RECRUITER" });
    show();
    expect(screen.getByText(/Your details. Only the Owner and Accounts can change them/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
  });

  it("gives Accounts no Edit on themself but Edit on someone else", () => {
    session.useCurrentUser.mockReturnValue({ id: "emp-1", role: "ACCOUNTS" });
    const { unmount } = show();
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
    unmount();
    session.useCurrentUser.mockReturnValue({ id: "acc", role: "ACCOUNTS" });
    show();
    expect(screen.getByRole("button", { name: /Edit/ })).toBeTruthy();
  });

  it("shows the read-only wording to a Manager viewing someone else", () => {
    session.useCurrentUser.mockReturnValue({ id: "mgr", role: "MANAGER" });
    show();
    expect(screen.getByText("Stored encrypted and shown masked. Every reveal is logged.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
  });

  it("shows loading skeletons and hides Edit while pending", () => {
    q.useEmployeeIdentity.mockReturnValue(query({ data: undefined, isPending: true }));
    show();
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
    expect(screen.queryByText("Bank name")).toBeNull();
  });

  it("shows the API error and refetches on Try again", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn();
    q.useEmployeeIdentity.mockReturnValue(query({ data: undefined, error: new ApiError(500, ["Server error"]), refetch }));
    show();
    expect(screen.getByText("Server error")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("shows No access on a 403", () => {
    q.useEmployeeIdentity.mockReturnValue(query({ data: undefined, error: new ApiError(403, ["Forbidden"]) }));
    show();
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("reveals one value, shows it, then hides it on request", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Reveal PAN" }));
    expect(reveal.mutate.mock.calls[0][0]).toEqual({ employeeId: "emp-1", field: "PAN" });
    act(() => reveal.mutate.mock.calls[0][1].onSuccess({ value: "ABCDE1234F" }));
    expect(screen.getByText("ABCDE1234F")).toBeTruthy();
    expect(reveal.reset).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Hide PAN" }));
    expect(screen.queryByText("ABCDE1234F")).toBeNull();
    expect(screen.getByText("ABXXXXX34F")).toBeTruthy();
  });

  it("masks a revealed value again after 30 seconds", () => {
    vi.useFakeTimers();
    show();
    act(() => screen.getByRole("button", { name: "Reveal Aadhaar number" }).click());
    act(() => reveal.mutate.mock.calls[0][1].onSuccess({ value: "123412341234" }));
    expect(screen.getByText("123412341234")).toBeTruthy();
    act(() => vi.advanceTimersByTime(29_000));
    expect(screen.getByText("123412341234")).toBeTruthy();
    act(() => vi.advanceTimersByTime(1_500));
    expect(screen.queryByText("123412341234")).toBeNull();
  });

  it("toasts the API sentence when a reveal fails", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Reveal PAN" }));
    reveal.mutate.mock.calls[0][1].onError(new ApiError(403, ["You cannot reveal this."]));
    expect(toast.error).toHaveBeenCalledWith("You cannot reveal this.");
  });

  it("disables Reveal and says Revealing while a reveal is in flight", () => {
    reveal.isPending = true;
    show();
    const button = screen.getByRole("button", { name: "Reveal PAN" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(within(button).getByText("Revealing…")).toBeTruthy();
  });

  it("opens the edit form for the Owner and returns to values on Cancel", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect(screen.getByRole("button", { name: "Save details" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: /Edit/ })).toBeTruthy();
  });
});
