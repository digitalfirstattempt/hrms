// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DATA_LOG_STATUSES } from "@fa/shared";
import { DATA_LOG_STATUS_TONE } from "./format";
import { useArchiveDataLogEntry, useCreateDataLogEntry, useDataLog, useUpdateDataLogEntry } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => Promise.resolve({ data, response: { ok: true, status: 200 } });
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("data log hooks", () => {
  it("lists a page of rows with the params", async () => {
    api.GET.mockReturnValue(ok({ items: [], total: 0, page: 1, pageSize: 20 }));
    const params = { page: 2, pageSize: 20, q: "deepa" };
    const { result } = renderHook(() => useDataLog(params as never), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/data-log", { params: { query: params } });
  });

  it("creates, updates and archives a row, refreshing only the data log", async () => {
    api.POST.mockReturnValue(ok({}));
    api.PATCH.mockReturnValue(ok({}));
    const spy = vi.spyOn(client, "invalidateQueries");
    const create = renderHook(() => useCreateDataLogEntry(), { wrapper });
    await act(() => create.result.current.mutateAsync({ name: "Deepa" } as never));
    expect(api.POST).toHaveBeenCalledWith("/data-log", { body: { name: "Deepa" } });
    const update = renderHook(() => useUpdateDataLogEntry(), { wrapper });
    await act(() => update.result.current.mutateAsync({ id: "d1", body: { status: "CLOSED" } as never }));
    expect(api.PATCH).toHaveBeenCalledWith("/data-log/{id}", { params: { path: { id: "d1" } }, body: { status: "CLOSED" } });
    const archive = renderHook(() => useArchiveDataLogEntry(), { wrapper });
    await act(() => archive.result.current.mutateAsync("d1"));
    expect(api.POST).toHaveBeenCalledWith("/data-log/{id}/archive", { params: { path: { id: "d1" } } });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["leads", "data-log"] });
  });

  it("has a badge tone for every status", () => {
    for (const status of DATA_LOG_STATUSES) expect(DATA_LOG_STATUS_TONE[status]).toBeTruthy();
  });
});
