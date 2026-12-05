// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { useChangeStageRequest, useStageRequests } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
const keys = vi.hoisted(() => ({ invalidateStageDependents: vi.fn() }));
vi.mock("@/lib/query-keys", () => keys);

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const refused = (statusCode: number, message: string) => ({ data: undefined, error: { statusCode, message }, response: { ok: false, status: statusCode } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  keys.invalidateStageDependents.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("useStageRequests", () => {
  it("reads GET /stage-change-requests with the params and caches under the candidates requests key", async () => {
    const page = { items: [], page: 1, pageSize: 25, total: 0 };
    api.GET.mockResolvedValue(ok(page));
    const params = { toDecide: true, q: "deepa", page: 1, pageSize: 25 };
    const { result } = renderHook(() => useStageRequests(params), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(page));
    expect(api.GET).toHaveBeenCalledWith("/stage-change-requests", { params: { query: params } });
    expect(client.getQueryData(["candidates", "requests", params])).toEqual(page);
  });

  it("keeps the previous page on screen while the next one loads", async () => {
    const first = { items: [], page: 1, pageSize: 25, total: 50 };
    const second = { items: [], page: 2, pageSize: 25, total: 50 };
    let release: (value: unknown) => void = () => undefined;
    api.GET.mockResolvedValueOnce(ok(first)).mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    const { result, rerender } = renderHook(({ page }) => useStageRequests({ page, pageSize: 25 }), { wrapper, initialProps: { page: 1 } });
    await waitFor(() => expect(result.current.data).toEqual(first));
    rerender({ page: 2 });
    await waitFor(() => expect(api.GET).toHaveBeenCalledTimes(2));
    expect(result.current.data).toEqual(first);
    expect(result.current.isPending).toBe(false);
    expect(result.current.isPlaceholderData).toBe(true);
    release(ok(second));
    await waitFor(() => expect(result.current.data).toEqual(second));
    expect(result.current.isPlaceholderData).toBe(false);
  });

  it("reports the API's refusal as an ApiError", async () => {
    api.GET.mockResolvedValue(refused(403, "Not allowed."));
    const { result } = renderHook(() => useStageRequests({ page: 1, pageSize: 25 }), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
    expect((result.current.error as ApiError).status).toBe(403);
  });
});

describe("useChangeStageRequest", () => {
  const params = { path: { id: "r1" } };

  it("posts reject with the note", async () => {
    api.POST.mockResolvedValue(ok({ id: "r1" }));
    const { result } = renderHook(() => useChangeStageRequest(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: "r1", action: "reject", note: "Client not ready." });
    });
    expect(api.POST).toHaveBeenCalledTimes(1);
    expect(api.POST).toHaveBeenCalledWith("/stage-change-requests/{id}/reject", { params, body: { note: "Client not ready." } });
  });

  it("posts approve with the note, or null when it is empty", async () => {
    api.POST.mockResolvedValue(ok({ id: "r1" }));
    const { result } = renderHook(() => useChangeStageRequest(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: "r1", action: "approve", note: "Go ahead." });
    });
    expect(api.POST).toHaveBeenLastCalledWith("/stage-change-requests/{id}/approve", { params, body: { note: "Go ahead." } });
    await act(async () => {
      await result.current.mutateAsync({ id: "r1", action: "approve", note: "" });
    });
    expect(api.POST).toHaveBeenLastCalledWith("/stage-change-requests/{id}/approve", { params, body: { note: null } });
  });

  it("posts cancel with the note, or null when it is empty", async () => {
    api.POST.mockResolvedValue(ok({ id: "r2" }));
    const { result } = renderHook(() => useChangeStageRequest(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: "r2", action: "cancel", note: "Asked by mistake." });
    });
    expect(api.POST).toHaveBeenLastCalledWith("/stage-change-requests/{id}/cancel", { params: { path: { id: "r2" } }, body: { note: "Asked by mistake." } });
    await act(async () => {
      await result.current.mutateAsync({ id: "r2", action: "cancel", note: "" });
    });
    expect(api.POST).toHaveBeenLastCalledWith("/stage-change-requests/{id}/cancel", { params: { path: { id: "r2" } }, body: { note: null } });
  });

  it("refreshes the stage lists and the candidates key after a decision", async () => {
    api.POST.mockResolvedValue(ok({ id: "r1" }));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useChangeStageRequest(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: "r1", action: "approve", note: "" });
    });
    expect(keys.invalidateStageDependents).toHaveBeenCalledTimes(1);
    expect(keys.invalidateStageDependents).toHaveBeenCalledWith(client);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["candidates"] });
  });

  it("refetches the requests list even when the decision is refused (the request may have moved on)", async () => {
    api.GET.mockResolvedValue(ok({ items: [], page: 1, pageSize: 25, total: 0 }));
    const list = renderHook(() => useStageRequests({ page: 1, pageSize: 25 }), { wrapper });
    await waitFor(() => expect(list.result.current.data).toBeDefined());
    expect(api.GET).toHaveBeenCalledTimes(1);

    api.POST.mockResolvedValue(refused(409, "Already decided."));
    const { result } = renderHook(() => useChangeStageRequest(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: "r1", action: "approve", note: "" }).catch(() => undefined);
    });
    // onSettled returns the refetch, so the mutation reports its error once the list is back.
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as ApiError).message).toBe("Already decided.");
    expect(keys.invalidateStageDependents).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(api.GET).toHaveBeenCalledTimes(2));
  });
});
