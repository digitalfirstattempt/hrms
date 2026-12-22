import { MutationObserver, QueryObserver } from "@tanstack/react-query";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { DASHBOARD_KEY } from "@/lib/query-keys";

// The API client throws at import time without this variable, so everything that reaches it is imported after the stub.
let createQueryClient: typeof import("./query-provider").createQueryClient;
let ApiError: typeof import("@/lib/api/errors").ApiError;
let SESSION_KEY: typeof import("@/lib/session").SESSION_KEY;
let VENDOR_PORTAL: typeof import("@/lib/vendor-session").VENDOR_PORTAL;
let VENDOR_SESSION_KEY: typeof import("@/lib/vendor-session").VENDOR_SESSION_KEY;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "http://localhost:4100/api/v1");
  ({ createQueryClient } = await import("./query-provider"));
  ({ ApiError } = await import("@/lib/api/errors"));
  ({ SESSION_KEY } = await import("@/lib/session"));
  ({ VENDOR_PORTAL, VENDOR_SESSION_KEY } = await import("@/lib/vendor-session"));
});

function seeded() {
  const client = createQueryClient();
  client.setQueryData(DASHBOARD_KEY, { tiles: [] });
  client.setQueryData(SESSION_KEY, { id: "u1" });
  return client;
}

describe("createQueryClient", () => {
  it("marks the dashboard stale after any successful mutation, and not the session", async () => {
    const client = seeded();
    await new MutationObserver(client, { mutationFn: () => Promise.resolve("ok") }).mutate();
    expect(client.getQueryState(DASHBOARD_KEY)?.isInvalidated).toBe(true);
    expect(client.getQueryState(SESSION_KEY)?.isInvalidated).toBe(false);
  });

  it("marks every report stale after any successful mutation (T-2507)", async () => {
    const client = seeded();
    client.setQueryData(["reports", "EXPENSES", { page: 1 }], { total: 6 });
    await new MutationObserver(client, { mutationFn: () => Promise.resolve("ok") }).mutate();
    expect(client.getQueryState(["reports", "EXPENSES", { page: 1 }])?.isInvalidated).toBe(true);
  });

  it("does not read an open report again for each write, only when it is next opened (T-2507)", async () => {
    const client = createQueryClient();
    const queryFn = vi.fn().mockResolvedValue({ total: 6 });
    const options = { queryKey: ["reports", "EXPENSES"], queryFn };
    const close = new QueryObserver(client, options).subscribe(() => undefined);
    await vi.waitFor(() => expect(client.getQueryData(options.queryKey)).toBeDefined());
    for (let i = 0; i < 3; i++) await new MutationObserver(client, { mutationFn: () => Promise.resolve("ok") }).mutate();
    expect(queryFn).toHaveBeenCalledTimes(1);
    close();
    new QueryObserver(client, options).subscribe(() => undefined)();
    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it("leaves the dashboard alone when a mutation fails; a 401 still re-checks the session", async () => {
    const client = seeded();
    const failing = new MutationObserver(client, { mutationFn: () => Promise.reject(new ApiError(401, ["Sign in"])) });
    await expect(failing.mutate()).rejects.toBeInstanceOf(ApiError);
    expect(client.getQueryState(DASHBOARD_KEY)?.isInvalidated).toBe(false);
    expect(client.getQueryState(SESSION_KEY)?.isInvalidated).toBe(true);
  });

  it("tests query retry rules", () => {
    const client = createQueryClient();
    const retry = client.getDefaultOptions().queries?.retry;
    if (typeof retry !== "function") throw new Error("expected retry to be a function");

    expect(retry(0, new ApiError(400, ["Bad Request"]))).toBe(false);
    expect(retry(0, new ApiError(404, ["Not Found"]))).toBe(false);
    expect(retry(0, new ApiError(500, ["Server error"]))).toBe(true);
    expect(retry(1, new ApiError(500, ["Server error"]))).toBe(true);
    expect(retry(2, new ApiError(500, ["Server error"]))).toBe(false);
    expect(retry(0, new TypeError("Failed to fetch"))).toBe(true);
  });

  it("handles queryCache onError session invalidations for staff, vendor, and shift expiry", () => {
    const client = createQueryClient();
    client.setQueryData(SESSION_KEY, { id: "u1" });
    client.setQueryData(VENDOR_SESSION_KEY, { id: "v1" });

    // Non-auth error should not invalidate
    client.getQueryCache().config.onError?.(new ApiError(404, ["Not Found"]), { queryKey: ["clients"] } as never);
    expect(client.getQueryState(SESSION_KEY)?.isInvalidated).toBe(false);

    // 401 on staff query invalidates staff session
    client.getQueryCache().config.onError?.(new ApiError(401, ["Unauthorized"]), { queryKey: ["clients"] } as never);
    expect(client.getQueryState(SESSION_KEY)?.isInvalidated).toBe(true);

    // reset
    client.setQueryData(SESSION_KEY, { id: "u1" });

    // 401 on SESSION_KEY does not loop
    client.getQueryCache().config.onError?.(new ApiError(401, ["Unauthorized"]), { queryKey: SESSION_KEY } as never);
    expect(client.getQueryState(SESSION_KEY)?.isInvalidated).toBe(false);

    // 401 on vendor query invalidates vendor session
    client.getQueryCache().config.onError?.(new ApiError(401, ["Unauthorized"]), { queryKey: [VENDOR_PORTAL, "candidates"] } as never);
    expect(client.getQueryState(VENDOR_SESSION_KEY)?.isInvalidated).toBe(true);

    // OUTSIDE_SHIFT error invalidates session
    client.setQueryData(SESSION_KEY, { id: "u1" });
    client.getQueryCache().config.onError?.(new ApiError(403, ["Outside shift"], "OUTSIDE_SHIFT"), { queryKey: ["leads"] } as never);
    expect(client.getQueryState(SESSION_KEY)?.isInvalidated).toBe(true);
  });
});
