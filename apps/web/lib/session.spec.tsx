// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isMfaChallenge, SESSION_KEY, useChangePassword, useCurrentUser, useLogin, useLogout, useSession } from "./session";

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

const USER = { id: "u1", name: "Deepa", role: "OWNER" };

describe("useSession and useCurrentUser", () => {
  it("loads the signed-in user", async () => {
    api.GET.mockResolvedValue(ok(USER));
    const { result } = renderHook(() => useSession(), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.data).toEqual(USER));
    expect(api.GET).toHaveBeenCalledWith("/auth/me");
  });

  it("returns the cached user to a component under the gate", () => {
    const client = makeClient();
    client.setQueryData([...SESSION_KEY], USER);
    api.GET.mockResolvedValue(ok(USER));
    const { result } = renderHook(() => useCurrentUser(), { wrapper: wrapperFor(client) });
    expect(result.current).toEqual(USER);
  });

  it("throws when used outside the gate, before the user is known", () => {
    api.GET.mockReturnValue(new Promise(() => undefined));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => renderHook(() => useCurrentUser(), { wrapper: wrapperFor(makeClient()) })).toThrow("useCurrentUser must be used inside SessionGate.");
    spy.mockRestore();
  });
});

describe("isMfaChallenge", () => {
  it("tells a challenge from a user", () => {
    expect(isMfaChallenge({ challenge: "c", enrol: false } as never)).toBe(true);
    expect(isMfaChallenge(USER as never)).toBe(false);
  });
});

describe("useLogin", () => {
  it("drops cached data and keeps the user as the session after a finished sign-in", async () => {
    api.POST.mockResolvedValue(ok(USER));
    const client = makeClient();
    client.setQueryData(["clients"], [1]);
    const { result } = renderHook(() => useLogin(), { wrapper: wrapperFor(client) });
    result.current.mutate({ email: "deepa@example.com", password: "secret-pass" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(["clients"])).toBeUndefined();
    expect(client.getQueryData([...SESSION_KEY])).toEqual(USER);
  });

  it("caches nothing for an MFA challenge", async () => {
    api.POST.mockResolvedValue(ok({ challenge: "abc" }));
    const client = makeClient();
    client.setQueryData(["clients"], [1]);
    const { result } = renderHook(() => useLogin(), { wrapper: wrapperFor(client) });
    result.current.mutate({ email: "deepa@example.com", password: "secret-pass" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(["clients"])).toEqual([1]);
    expect(client.getQueryData([...SESSION_KEY])).toBeUndefined();
  });

  it("reports a refused sign-in", async () => {
    api.POST.mockResolvedValue(fail(401, "Wrong password"));
    const { result } = renderHook(() => useLogin(), { wrapper: wrapperFor(makeClient()) });
    result.current.mutate({ email: "deepa@example.com", password: "x" });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as Error).message).toBe("Wrong password");
  });
});

describe("useLogout", () => {
  it("loads the sign-in page after the API signs out", async () => {
    api.POST.mockResolvedValue(ok(undefined));
    const replace = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, replace } });
    const { result } = renderHook(() => useLogout(), { wrapper: wrapperFor(makeClient()) });
    result.current.mutate();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
    Object.defineProperty(window, "location", { configurable: true, value: original });
  });

  it("shows the API's sentence in a toast when it fails", async () => {
    api.POST.mockResolvedValue(fail(500, "Could not sign out"));
    const { result } = renderHook(() => useLogout(), { wrapper: wrapperFor(makeClient()) });
    result.current.mutate();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not sign out"));
  });
});

describe("useChangePassword", () => {
  it("posts the current and new password", async () => {
    api.POST.mockResolvedValue(ok(undefined));
    const { result } = renderHook(() => useChangePassword(), { wrapper: wrapperFor(makeClient()) });
    result.current.mutate({ currentPassword: "old-pass-1", newPassword: "new-pass-22" } as never);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/auth/password", { body: { currentPassword: "old-pass-1", newPassword: "new-pass-22" } });
  });
});
