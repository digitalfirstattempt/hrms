// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { countFromInput, useCorrectDay, useMyDailyCounts, usePersonDailyCounts, useSaveMyDay } from "./daily-counts";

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
});

describe("countFromInput", () => {
  it("reads empty, missing and blank text as 0", () => {
    expect(countFromInput(null)).toBe(0);
    expect(countFromInput("")).toBe(0);
    expect(countFromInput("   ")).toBe(0);
  });

  it("reads a typed number, trimmed", () => {
    expect(countFromInput(" 12 ")).toBe(12);
  });
});

describe("daily count reads", () => {
  it("reads the caller's month", async () => {
    api.GET.mockResolvedValue(ok({ days: [] }));
    const { result } = renderHook(() => useMyDailyCounts("2026-10"), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/daily-counts/me", { params: { query: { month: "2026-10" } } });
  });

  it("reads another person's month only while a person is chosen", async () => {
    const idle = renderHook(() => usePersonDailyCounts(null, "2026-10"), { wrapper: wrapperFor(makeClient()) });
    expect(idle.result.current.fetchStatus).toBe("idle");
    api.GET.mockResolvedValue(ok({ days: [] }));
    const { result } = renderHook(() => usePersonDailyCounts("u2", "2026-10"), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/daily-counts/people/{userId}", { params: { path: { userId: "u2" }, query: { month: "2026-10" } } });
  });
});

describe("daily count writes", () => {
  it("saving a day refreshes the counts and the leaderboard", async () => {
    api.PUT.mockResolvedValue(ok({}));
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useSaveMyDay(), { wrapper: wrapperFor(client) });
    result.current.mutate({ day: "2026-10-01" } as never);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.PUT).toHaveBeenCalledWith("/daily-counts/me", { body: { day: "2026-10-01" } });
    expect(invalidate.mock.calls.map((c) => c[0]?.queryKey)).toEqual([["daily-counts"], ["performance", "leaderboard"]]);
  });

  it("the Owner's correction goes to the correction route", async () => {
    api.PUT.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useCorrectDay(), { wrapper: wrapperFor(makeClient()) });
    result.current.mutate({ reason: "typo" } as never);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.PUT).toHaveBeenCalledWith("/daily-counts", { body: { reason: "typo" } });
  });
});
