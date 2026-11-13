// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChangeVendorPassword, useCurrentVendor, useVendorLogin, useVendorLogout, useVendorSession, VENDOR_SESSION_KEY } from "./vendor-session";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}
function wrapperFor(client: QueryClient) {
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return Wrapper;
}
beforeEach(() => {
  vi.resetAllMocks();
});

const VENDOR = { id: "v1", name: "Deepa Staffing", isMain: true };

describe("vendor session", () => {
  it("loads the signed-in vendor", async () => {
    api.GET.mockResolvedValue(ok(VENDOR));
    const { result } = renderHook(() => useVendorSession(), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.data).toEqual(VENDOR));
    expect(api.GET).toHaveBeenCalledWith("/vendor-portal/auth/me");
  });

  it("returns the cached vendor under the gate and throws without one", () => {
    const client = makeClient();
    client.setQueryData([...VENDOR_SESSION_KEY], VENDOR);
    api.GET.mockResolvedValue(ok(VENDOR));
    const { result } = renderHook(() => useCurrentVendor(), { wrapper: wrapperFor(client) });
    expect(result.current).toEqual(VENDOR);

    api.GET.mockReturnValue(new Promise(() => undefined));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => renderHook(() => useCurrentVendor(), { wrapper: wrapperFor(makeClient()) })).toThrow("useCurrentVendor must be used inside VendorGate.");
    spy.mockRestore();
  });
});

describe("useVendorLogin", () => {
  it("clears the cache and keeps the vendor as the session", async () => {
    api.POST.mockResolvedValue(ok(VENDOR));
    const client = makeClient();
    client.setQueryData(["vendor-portal", "jobs"], [1]);
    const { result } = renderHook(() => useVendorLogin(), { wrapper: wrapperFor(client) });
    result.current.mutate({ email: "v@example.com", password: "secret-pass" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(["vendor-portal", "jobs"])).toBeUndefined();
    expect(client.getQueryData([...VENDOR_SESSION_KEY])).toEqual(VENDOR);
  });
});

describe("useVendorLogout", () => {
  it("loads the vendor sign-in after logout", async () => {
    api.POST.mockResolvedValue(ok(undefined));
    const replace = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, replace } });
    const { result } = renderHook(() => useVendorLogout(), { wrapper: wrapperFor(makeClient()) });
    result.current.mutate();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/vendor/login"));
    Object.defineProperty(window, "location", { configurable: true, value: original });
  });

  it("toasts the error when logout fails", async () => {
    api.POST.mockResolvedValue(fail(500, "No luck"));
    const { result } = renderHook(() => useVendorLogout(), { wrapper: wrapperFor(makeClient()) });
    result.current.mutate();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("No luck"));
  });
});

describe("useChangeVendorPassword", () => {
  it("posts the new password", async () => {
    api.POST.mockResolvedValue(ok(undefined));
    const { result } = renderHook(() => useChangeVendorPassword(), { wrapper: wrapperFor(makeClient()) });
    result.current.mutate({ currentPassword: "a", newPassword: "b" } as never);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/vendor-portal/auth/password", { body: { currentPassword: "a", newPassword: "b" } });
  });
});
