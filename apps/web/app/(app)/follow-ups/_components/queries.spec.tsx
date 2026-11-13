// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useCandidateSearch, useCreateFollowUp, useFollowUps, useSetFollowUpDone } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { statusCode: status, message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  api.PATCH.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("follow-up reads", () => {
  it("asks only for the caller's own follow-ups in one due window", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => useFollowUps("OVERDUE", 2, 20, true), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/tasks", { params: { query: { kind: "FOLLOW_UP", view: "MINE", due: "OVERDUE", page: 2, pageSize: 20 } } });
  });

  it("does not ask when disabled", () => {
    renderHook(() => useFollowUps("TODAY", 1, 20, false), { wrapper });
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("searches candidates on the first page, with no q when empty", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => useCandidateSearch("", 6, true), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/candidates", { params: { query: { q: undefined, page: 1, pageSize: 6 } } });
    api.GET.mockClear();
    const typed = renderHook(() => useCandidateSearch("deepa", 6, true), { wrapper });
    await waitFor(() => expect(typed.result.current.isSuccess).toBe(true));
    expect(api.GET.mock.calls[0][1].params.query.q).toBe("deepa");
  });
});

describe("follow-up writes", () => {
  it("creates a FOLLOW_UP task and refreshes follow-ups and tasks", async () => {
    api.POST.mockResolvedValue(ok({}));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useCreateFollowUp(), { wrapper });
    result.current.mutate({ title: "Call Deepa", dueDate: "2026-11-14", notes: null, candidateId: null });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/tasks", { body: { title: "Call Deepa", dueDate: "2026-11-14", notes: null, candidateId: null, kind: "FOLLOW_UP" } });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["follow-ups"] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["tasks"] });
  });

  it("reports a refused create", async () => {
    api.POST.mockResolvedValue(fail(422, "Pick a date."));
    const { result } = renderHook(() => useCreateFollowUp(), { wrapper });
    result.current.mutate({ title: "x", dueDate: "", notes: null, candidateId: null });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Pick a date.");
  });

  it("marks done as DONE and reopens as TODO", async () => {
    api.PATCH.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useSetFollowUpDone(), { wrapper });
    result.current.mutate({ id: "t1", done: true });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.PATCH).toHaveBeenCalledWith("/tasks/{id}", { params: { path: { id: "t1" } }, body: { status: "DONE" } });
    result.current.mutate({ id: "t1", done: false });
    await waitFor(() => expect(api.PATCH).toHaveBeenCalledTimes(2));
    expect(api.PATCH.mock.calls[1][1].body).toEqual({ status: "TODO" });
  });
});
