import { MutationObserver } from "@tanstack/react-query";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { DASHBOARD_KEY } from "@/lib/query-keys";

// The API client throws at import time without this variable, so everything that reaches it is imported after the stub.
let createQueryClient: typeof import("./query-provider").createQueryClient;
let ApiError: typeof import("@/lib/api/errors").ApiError;
let SESSION_KEY: typeof import("@/lib/session").SESSION_KEY;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", "http://localhost:4100/api/v1");
  ({ createQueryClient } = await import("./query-provider"));
  ({ ApiError } = await import("@/lib/api/errors"));
  ({ SESSION_KEY } = await import("@/lib/session"));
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

  it("leaves the dashboard alone when a mutation fails; a 401 still re-checks the session", async () => {
    const client = seeded();
    const failing = new MutationObserver(client, { mutationFn: () => Promise.reject(new ApiError(401, ["Sign in"])) });
    await expect(failing.mutate()).rejects.toBeInstanceOf(ApiError);
    expect(client.getQueryState(DASHBOARD_KEY)?.isInvalidated).toBe(false);
    expect(client.getQueryState(SESSION_KEY)?.isInvalidated).toBe(true);
  });
});
