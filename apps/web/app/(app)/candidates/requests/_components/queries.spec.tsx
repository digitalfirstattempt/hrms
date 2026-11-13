// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChangeStageRequest, useStageRequests } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => Promise.resolve({ data, error: undefined, response: { ok: true, status: 200 } });
const failed = (status: number, message: string) => Promise.resolve({ data: undefined, error: { message }, response: { ok: false, status } });

let client: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("useStageRequests", () => {
  it("passes the filters as the query", async () => {
    const data = { items: [], total: 0, page: 1, pageSize: 20 };
    api.GET.mockReturnValue(ok(data));
    const params = { toDecide: true, q: "deepa", page: 2, pageSize: 20 };
    const { result } = renderHook(() => useStageRequests(params), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(data));
    expect(api.GET).toHaveBeenCalledWith("/stage-change-requests", { params: { query: params } });
  });

  it("surfaces an ApiError for a refused read", async () => {
    api.GET.mockReturnValue(failed(403, "No access"));
    const { result } = renderHook(() => useStageRequests({}), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ status: 403, message: "No access" });
  });
});

describe("useChangeStageRequest", () => {
  const run = async (action: "approve" | "reject" | "cancel", note: string) => {
    api.POST.mockReturnValue(ok({ id: "r1" }));
    const { result } = renderHook(() => useChangeStageRequest(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: "r1", action, note });
    });
  };

  it("rejects with the note as written", async () => {
    await run("reject", "Not enough experience");
    expect(api.POST).toHaveBeenCalledWith("/stage-change-requests/{id}/reject", { params: { path: { id: "r1" } }, body: { note: "Not enough experience" } });
  });

  it("approves with a note, or null when it is blank", async () => {
    await run("approve", "Go ahead");
    expect(api.POST).toHaveBeenLastCalledWith("/stage-change-requests/{id}/approve", { params: { path: { id: "r1" } }, body: { note: "Go ahead" } });
    await run("approve", "");
    expect(api.POST).toHaveBeenLastCalledWith("/stage-change-requests/{id}/approve", { params: { path: { id: "r1" } }, body: { note: null } });
  });

  it("cancels with a note, or null when it is blank", async () => {
    await run("cancel", "Asked by mistake");
    expect(api.POST).toHaveBeenLastCalledWith("/stage-change-requests/{id}/cancel", { params: { path: { id: "r1" } }, body: { note: "Asked by mistake" } });
    await run("cancel", "");
    expect(api.POST).toHaveBeenLastCalledWith("/stage-change-requests/{id}/cancel", { params: { path: { id: "r1" } }, body: { note: null } });
  });

  it("refreshes the candidates module and the stage dependents after a decision, and after a refusal", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    await run("approve", "");
    let keys = spy.mock.calls.map(([filter]) => filter?.queryKey);
    expect(keys).toContainEqual(["candidates"]);
    expect(keys).toContainEqual(["joinings"]);
    spy.mockClear();
    api.POST.mockReturnValue(failed(409, "Already decided"));
    const { result } = renderHook(() => useChangeStageRequest(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: "r1", action: "approve", note: "" }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.error).toMatchObject({ status: 409, message: "Already decided" }));
    keys = spy.mock.calls.map(([filter]) => filter?.queryKey);
    expect(keys).toContainEqual(["candidates"]);
  });
});
