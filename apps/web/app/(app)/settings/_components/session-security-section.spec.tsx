// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SessionSecuritySection } from "./session-security-section";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean };
const mocks = vi.hoisted(() => ({ role: "BOSS", q: { useDeviceSessions: vi.fn(), useLoginRecords: vi.fn(), useRevokeDevice: vi.fn(), useRevokeOtherDevices: vi.fn() } }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./session-security-queries", () => mocks.q);
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast }));

let revoke: Mutation;
let revokeOthers: Mutation;

const device = (over: Record<string, unknown> = {}) => ({ id: "d1", userAgent: "Chrome on Mac", ip: "10.0.0.1", current: false, createdAt: "2026-11-01T19:00:00.000Z", lastSeenAt: "2026-11-02T19:00:00.000Z", ...over });
const record = (over: Record<string, unknown> = {}) => ({ id: "r1", result: "SUCCESS", userName: "Deepa Recruiter", email: "deepa@example.com", userAgent: "Chrome", ip: "10.0.0.2", createdAt: "2026-11-01T19:00:00.000Z", ...over });
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, error: null, isPending: false, refetch: vi.fn() });

function setup(devices: unknown = page([device({ id: "d0", current: true }), device()]), records: unknown = page([record()])) {
  revoke = { mutate: vi.fn(), isPending: false };
  revokeOthers = { mutate: vi.fn(), isPending: false };
  mocks.q.useDeviceSessions.mockReturnValue(devices);
  mocks.q.useLoginRecords.mockReturnValue(records);
  mocks.q.useRevokeDevice.mockReturnValue(revoke);
  mocks.q.useRevokeOtherDevices.mockReturnValue(revokeOthers);
  render(<SessionSecuritySection />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.role = "BOSS";
});
afterEach(cleanup);

describe("devices", () => {
  it("marks this device and gives no sign-out for it, with times in India time", () => {
    setup();
    expect(screen.getByText("This device")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Sign out Chrome/ })).toHaveLength(1);
    expect(screen.getAllByText(/signed in 2 Nov 2026/).length).toBe(2);
  });

  it("names an unknown device and address when the API sends none", () => {
    setup(page([device({ userAgent: "", ip: "" })]));
    expect(screen.getByText("Unknown device")).toBeTruthy();
    expect(screen.getByText(/Unknown address/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out unknown device" })).toBeTruthy();
  });

  it("confirms, signs one device out, and toasts", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Sign out Chrome on Mac" }));
    expect(screen.getByText("Sign out this device?")).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Sign out" }));
    expect(revoke.mutate.mock.calls[0][0]).toBe("d1");
    act(() => revoke.mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Device signed out.");
    revoke.mutate.mock.calls[0][1].onError(new ApiError(404, ["Device not found."]));
    expect(toast.error).toHaveBeenCalledWith("Device not found.");
  });

  it("signs out every other device after a confirm", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Sign out other devices/ }));
    expect(screen.getByText("Sign out every other device?")).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Sign out" }));
    expect(revokeOthers.mutate.mock.calls[0][0]).toBeUndefined();
    act(() => revokeOthers.mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Other devices signed out.");
  });

  it("disables Sign out other devices with fewer than two devices", () => {
    setup(page([device({ current: true })]));
    expect((screen.getByRole("button", { name: /Sign out other devices/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows empty, loading and error states and pages", async () => {
    setup(page([], { total: 0 }));
    expect(screen.getByText("No devices")).toBeTruthy();
    cleanup();
    setup({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    expect((screen.getByRole("button", { name: /Sign out other devices/ }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    const refetch = vi.fn();
    const user = setup({ data: undefined, error: new ApiError(500, ["Devices failed."]), isPending: false, refetch });
    await user.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
    cleanup();
    const paged = setup(page([device()], { total: 25 }));
    await paged.click(screen.getAllByRole("button", { name: /Next/ })[0]);
    expect(mocks.q.useDeviceSessions).toHaveBeenLastCalledWith(2, expect.any(Number));
  });
});

describe("sign-in history", () => {
  it("lets the Owner switch between mine and everyone's, showing who for everyone", async () => {
    const user = setup();
    expect(mocks.q.useLoginRecords).toHaveBeenLastCalledWith(expect.objectContaining({ everyone: false }));
    expect(screen.queryByText(/deepa@example.com/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Everyone" }));
    expect(mocks.q.useLoginRecords).toHaveBeenLastCalledWith(expect.objectContaining({ everyone: true, page: 1 }));
    expect(screen.getByText("Deepa Recruiter · deepa@example.com")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Mine" }));
    expect(mocks.q.useLoginRecords).toHaveBeenLastCalledWith(expect.objectContaining({ everyone: false }));
  });

  it("flags an attempt for an address that is no one", async () => {
    const user = setup(page([device()]), page([record({ userName: null, email: "ghost@example.com", result: "WRONG_PASSWORD" })]));
    await user.click(screen.getByRole("button", { name: "Everyone" }));
    expect(screen.getByText("ghost@example.com (no such person)")).toBeTruthy();
  });

  it("hides the Mine and Everyone switch from anyone but the Owner and never asks for everyone's", async () => {
    mocks.role = "RECRUITER";
    setup();
    expect(screen.queryByRole("button", { name: "Everyone" })).toBeNull();
    expect(mocks.q.useLoginRecords).toHaveBeenLastCalledWith(expect.objectContaining({ everyone: false }));
  });

  it("filters by result and returns to page 1, and All clears it", async () => {
    const user = setup();
    const group = screen.getByRole("group", { name: "Filter by result" });
    const buttons = within(group).getAllByRole("button");
    expect(buttons.length).toBeGreaterThan(2);
    await user.click(buttons[1]);
    expect(mocks.q.useLoginRecords).toHaveBeenLastCalledWith(expect.objectContaining({ result: expect.any(String), page: 1 }));
    await user.click(within(group).getByRole("button", { name: "All" }));
    expect(mocks.q.useLoginRecords).toHaveBeenLastCalledWith(expect.objectContaining({ result: null }));
  });

  it("shows empty, loading and error states and pages", async () => {
    setup(page([device()]), page([], { total: 0 }));
    expect(screen.getByText("No sign-ins")).toBeTruthy();
    cleanup();
    setup(page([device()]), { data: undefined, error: null, isPending: true, refetch: vi.fn() });
    cleanup();
    const refetch = vi.fn();
    const user = setup(page([device()]), { data: undefined, error: new ApiError(500, ["Records failed."]), isPending: false, refetch });
    await user.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
    cleanup();
    const paged = setup(page([device()]), page([record()], { total: 25 }));
    await paged.click(screen.getAllByRole("button", { name: /Next/ }).at(-1) as HTMLElement);
    expect(mocks.q.useLoginRecords).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
  });

  it("prints Unknown device and address for a record without them", () => {
    setup(page([device()]), page([record({ userAgent: "", ip: "" })]));
    expect(screen.getAllByText("Unknown device").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Unknown address/).length).toBeGreaterThan(0);
  });
});
