// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useAdoptSession,
  useMfaDisable,
  useMfaEnable,
  useMfaEnrolConfirm,
  useMfaEnrolStart,
  useMfaRenewCodes,
  useMfaSetup,
  useMfaStatus,
  useMfaVerify,
  useResetMfa,
} from "./mfa";
import { SESSION_KEY } from "./session";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}
function wrapperFor(client: QueryClient) {
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return Wrapper;
}
beforeEach(() => {
  vi.resetAllMocks();
  api.POST.mockResolvedValue(ok({}));
});

describe("useAdoptSession", () => {
  it("drops the cache and sets the finished sign-in as the session", () => {
    const client = makeClient();
    client.setQueryData(["clients"], [1]);
    const { result } = renderHook(() => useAdoptSession(), { wrapper: wrapperFor(client) });
    result.current({ id: "u1" } as never);
    expect(client.getQueryData(["clients"])).toBeUndefined();
    expect(client.getQueryData([...SESSION_KEY])).toEqual({ id: "u1" });
  });
});

describe("two-step reads", () => {
  it("reads the status", async () => {
    api.GET.mockResolvedValue(ok({ enabled: false, required: true }));
    const { result } = renderHook(() => useMfaStatus(), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.data).toEqual({ enabled: false, required: true }));
    expect(api.GET).toHaveBeenCalledWith("/auth/mfa");
  });
});

describe("sign-in steps", () => {
  it.each([
    ["verify", () => useMfaVerify(), { challenge: "c", code: "123456" }, "/auth/mfa/verify", { body: { challenge: "c", code: "123456" } }],
    ["enrol start", () => useMfaEnrolStart(), "c", "/auth/mfa/enrol/start", { body: { challenge: "c" } }],
    ["enrol confirm", () => useMfaEnrolConfirm(), { challenge: "c", code: "123456" }, "/auth/mfa/enrol/confirm", { body: { challenge: "c", code: "123456" } }],
  ] as const)("%s posts its body", async (_name, hook, input, path, expected) => {
    const { result } = renderHook(() => hook() as ReturnType<typeof useMfaVerify>, { wrapper: wrapperFor(makeClient()) });
    result.current.mutate(input as never);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith(path, expected);
  });
});

describe("settings writes", () => {
  it("sets up a new secret without touching the status", async () => {
    const { result } = renderHook(() => useMfaSetup(), { wrapper: wrapperFor(makeClient()) });
    result.current.mutate();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/auth/mfa/setup");
  });

  it.each([
    ["enable", () => useMfaEnable(), "123456", "/auth/mfa/enable", { body: { code: "123456" } }],
    ["renew codes", () => useMfaRenewCodes(), "123456", "/auth/mfa/recovery-codes", { body: { code: "123456" } }],
    ["disable", () => useMfaDisable(), { password: "pw", code: "123456" }, "/auth/mfa/disable", { body: { password: "pw", code: "123456" } }],
  ] as const)("%s posts and refreshes the status", async (_name, hook, input, path, expected) => {
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => hook() as ReturnType<typeof useMfaEnable>, { wrapper: wrapperFor(client) });
    result.current.mutate(input as never);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith(path, expected);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["auth", "mfa"] });
  });
});

describe("useResetMfa", () => {
  it("sends the Owner's own code when given", async () => {
    const { result } = renderHook(() => useResetMfa(), { wrapper: wrapperFor(makeClient()) });
    result.current.mutate({ userId: "u2", code: "654321" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/auth/mfa/{userId}/reset", { params: { path: { userId: "u2" } }, body: { code: "654321" } });
  });

  it("sends an empty body when the Owner has no second factor", async () => {
    const { result } = renderHook(() => useResetMfa(), { wrapper: wrapperFor(makeClient()) });
    result.current.mutate({ userId: "u2" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/auth/mfa/{userId}/reset", { params: { path: { userId: "u2" } }, body: {} });
  });
});
