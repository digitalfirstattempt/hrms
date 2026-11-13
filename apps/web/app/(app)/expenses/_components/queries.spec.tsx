// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { useCreateExpense, useDecideExpense, useExpenses } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("expense hooks", () => {
  it("useExpenses sends the filters as the query string", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0 }));
    const { result } = renderHook(() => useExpenses({ q: "cab", status: "PENDING", page: 2, pageSize: 20 }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/expenses", { params: { query: { q: "cab", status: "PENDING", page: 2, pageSize: 20 } } });
  });

  it("useExpenses surfaces a 403 as an ApiError", async () => {
    api.GET.mockResolvedValue({ data: undefined, error: { message: "Not allowed." }, response: { ok: false, status: 403 } });
    const { result } = renderHook(() => useExpenses({}), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
    expect((result.current.error as ApiError).status).toBe(403);
  });

  it("useCreateExpense posts the body and refreshes the expenses keys", async () => {
    api.POST.mockResolvedValue(ok({ id: "e1" }));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useCreateExpense(), { wrapper });
    const body = { title: "Cab", category: "TRAVEL" as const, amountPaise: 45000, spentOn: "2026-10-05", notes: null };
    result.current.mutate(body);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/expenses", { body });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["expenses"] });
  });

  it("approving sends a null note when none is given and the note when there is one", async () => {
    api.POST.mockResolvedValue(ok({ id: "e1" }));
    const { result } = renderHook(() => useDecideExpense(), { wrapper });
    result.current.mutate({ id: "e1", decision: "approve", note: "" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenLastCalledWith("/expenses/{id}/approve", { params: { path: { id: "e1" } }, body: { note: null } });
    result.current.mutate({ id: "e1", decision: "approve", note: "ok" });
    await waitFor(() => expect(api.POST).toHaveBeenLastCalledWith("/expenses/{id}/approve", { params: { path: { id: "e1" } }, body: { note: "ok" } }));
  });

  it("rejecting posts the reason to the reject route, and a 409 is reported", async () => {
    api.POST.mockResolvedValue({ data: undefined, error: { message: "Already decided." }, response: { ok: false, status: 409 } });
    const { result } = renderHook(() => useDecideExpense(), { wrapper });
    result.current.mutate({ id: "e2", decision: "reject", note: "No receipt" });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/expenses/{id}/reject", { params: { path: { id: "e2" } }, body: { note: "No receipt" } });
    expect((result.current.error as ApiError).status).toBe(409);
  });
});
