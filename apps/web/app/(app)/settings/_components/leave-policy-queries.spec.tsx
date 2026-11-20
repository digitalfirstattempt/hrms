// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { useAddHoliday, useDeleteHoliday, useHolidays, useLeavePolicyChanges, useLeaveTypes, useSaveLeaveType, useSetWeeklyOffs, useWeeklyOffs } from "./leave-policy-queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, Wrapper };
}

const ok = (data: unknown) => Promise.resolve({ data, error: undefined, response: { ok: true, status: 200 } });

describe("useLeavePolicyChanges", () => {
  it("asks for one page of the log and keys it by subject, page and size", async () => {
    api.GET.mockReturnValue(ok({ items: [], total: 0, page: 2, pageSize: 20 }));
    const { client, Wrapper } = wrapper();
    const { result } = renderHook(() => useLeavePolicyChanges("HOLIDAY", 2, 20), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/leave-policy/changes", { params: { query: { subject: "HOLIDAY", page: 2, pageSize: 20 } } });
    expect(client.getQueryCache().getAll().map((q) => q.queryKey)).toEqual([["leave-policy", "changes", "HOLIDAY", 2, 20]]);
  });

  it("keys the unfiltered log as all and sends no subject", async () => {
    api.GET.mockReturnValue(ok({ items: [], total: 0, page: 1, pageSize: 20 }));
    const { client, Wrapper } = wrapper();
    const { result } = renderHook(() => useLeavePolicyChanges(undefined, 1, 20), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET.mock.calls.at(-1)?.[1].params.query.subject).toBeUndefined();
    expect(client.getQueryCache().getAll().map((q) => q.queryKey)).toEqual([["leave-policy", "changes", "all", 1, 20]]);
  });
});

describe("useSaveLeaveType", () => {
  it("refreshes every leave policy list, the change log included, after a save", async () => {
    api.PATCH.mockReturnValue(ok({ id: "t1" }));
    const { client, Wrapper } = wrapper();
    client.setQueryData(["leave-policy", "changes", "all", 1, 20], { items: [] });
    client.setQueryData(["leave-policy", "types", 1, 10], { items: [] });
    client.setQueryData(["other", "thing"], { keep: true });
    const { result } = renderHook(() => useSaveLeaveType(), { wrapper: Wrapper });
    result.current.mutate({ id: "t1", body: { active: false } });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryState(["leave-policy", "changes", "all", 1, 20])?.isInvalidated).toBe(true);
    expect(client.getQueryState(["leave-policy", "types", 1, 10])?.isInvalidated).toBe(true);
    expect(client.getQueryState(["other", "thing"])?.isInvalidated).toBe(false);
    expect(api.PATCH).toHaveBeenCalledWith("/leave-policy/types/{id}", { params: { path: { id: "t1" } }, body: { active: false } });
  });

  it("creates a type when it has no id", async () => {
    api.POST.mockReturnValue(ok({ id: "new" }));
    const { Wrapper } = wrapper();
    const { result } = renderHook(() => useSaveLeaveType(), { wrapper: Wrapper });
    result.current.mutate({ id: null, body: { name: "Casual", paid: true } });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/leave-policy/types", { body: { name: "Casual", paid: true } });
  });
});

describe("the other leave policy hooks", () => {
  it("lists leave types by page", async () => {
    api.GET.mockReturnValue(ok({ items: [], total: 0, page: 1, pageSize: 10 }));
    const { client, Wrapper } = wrapper();
    const { result } = renderHook(() => useLeaveTypes(1, 10), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/leave-policy/types", { params: { query: { page: 1, pageSize: 10 } } });
    expect(client.getQueryCache().getAll()[0].queryKey).toEqual(["leave-policy", "types", 1, 10]);
  });

  it("lists holidays with the year filter", async () => {
    api.GET.mockReturnValue(ok({ items: [], total: 0, page: 1, pageSize: 10 }));
    const { Wrapper } = wrapper();
    const { result } = renderHook(() => useHolidays({ year: 2026, page: 1, pageSize: 10 }), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/leave-policy/holidays", { params: { query: { year: 2026, page: 1, pageSize: 10 } } });
  });

  it("reads the weekly offs and writes a new set, then refreshes every list", async () => {
    api.GET.mockReturnValue(ok({ days: [0], updatedAt: null, updatedBy: null }));
    api.PUT.mockReturnValue(ok({ days: [0, 6] }));
    const { client, Wrapper } = wrapper();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const read = renderHook(() => useWeeklyOffs(), { wrapper: Wrapper });
    await waitFor(() => expect(read.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/leave-policy/weekly-offs");
    const write = renderHook(() => useSetWeeklyOffs(), { wrapper: Wrapper });
    write.result.current.mutate([0, 6]);
    await waitFor(() => expect(write.result.current.isSuccess).toBe(true));
    expect(api.PUT).toHaveBeenCalledWith("/leave-policy/weekly-offs", { body: { days: [0, 6] } });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["leave-policy"] });
  });

  it("adds and deletes a holiday, refreshing the lists", async () => {
    api.POST.mockReturnValue(ok({ id: "h1" }));
    api.DELETE.mockReturnValue(ok(undefined));
    const { client, Wrapper } = wrapper();
    client.setQueryData(["leave-policy", "changes", "all", 1, 20], { items: [] });
    const add = renderHook(() => useAddHoliday(), { wrapper: Wrapper });
    add.result.current.mutate({ date: "2026-12-25", name: "Deepa day", departments: [] });
    await waitFor(() => expect(add.result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/leave-policy/holidays", { body: { date: "2026-12-25", name: "Deepa day", departments: [] } });
    expect(client.getQueryState(["leave-policy", "changes", "all", 1, 20])?.isInvalidated).toBe(true);
    const del = renderHook(() => useDeleteHoliday(), { wrapper: Wrapper });
    del.result.current.mutate("h1");
    await waitFor(() => expect(del.result.current.isSuccess).toBe(true));
    expect(api.DELETE).toHaveBeenCalledWith("/leave-policy/holidays/{id}", { params: { path: { id: "h1" } } });
  });

  it("surfaces the API's sentence when a read fails", async () => {
    api.GET.mockReturnValue(Promise.resolve({ data: undefined, error: { message: "No." }, response: { ok: false, status: 403 } }));
    const { Wrapper } = wrapper();
    const { result } = renderHook(() => useLeavePolicyChanges(undefined, 1, 20), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("No.");
  });
});
