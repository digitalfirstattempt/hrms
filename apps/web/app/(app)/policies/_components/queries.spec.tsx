// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useAcknowledgePolicy,
  useArchivePolicy,
  usePolicies,
  usePolicyChanges,
  usePolicyPending,
  usePublishPolicy,
  useRevisePolicy,
} from "./queries";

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

describe("policy reads", () => {
  it("lists policies with the search it is given", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0 }));
    const { result } = renderHook(() => usePolicies({ q: "leave", page: 1, pageSize: 20 }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/policies", { params: { query: { q: "leave", page: 1, pageSize: 20 } } });
  });

  it("reads who still has to acknowledge", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0 }));
    const { result } = renderHook(() => usePolicyPending("p1", 2), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/policies/{id}/pending", { params: { path: { id: "p1" }, query: { page: 2 } } });
  });

  it("reads the version log", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0 }));
    const { result } = renderHook(() => usePolicyChanges("p1", 1), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/policies/{id}/changes", { params: { path: { id: "p1" }, query: { page: 1 } } });
  });
});

describe("policy writes", () => {
  it("publishes and refreshes the policies", async () => {
    api.POST.mockResolvedValue(ok({ id: "p1" }));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => usePublishPolicy(), { wrapper });
    result.current.mutate({ title: "Leave", body: "Text" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/policies", { body: { title: "Leave", body: "Text" } });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["policies"] });
  });

  it("revises with the version that was edited", async () => {
    api.PATCH.mockResolvedValue(ok({ id: "p1" }));
    const { result } = renderHook(() => useRevisePolicy("p1"), { wrapper });
    result.current.mutate({ title: "Leave", body: "New", version: 2 });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.PATCH).toHaveBeenCalledWith("/policies/{id}", { params: { path: { id: "p1" } }, body: { title: "Leave", body: "New", version: 2 } });
  });

  it("reports a stale revision as a 409", async () => {
    api.PATCH.mockResolvedValue(fail(409, "A newer version exists."));
    const { result } = renderHook(() => useRevisePolicy("p1"), { wrapper });
    result.current.mutate({ title: "Leave", body: "New", version: 1 });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("A newer version exists.");
  });

  it("acknowledges a version and reloads even when the API refuses", async () => {
    api.POST.mockResolvedValue(fail(409, "Newer version published."));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useAcknowledgePolicy(), { wrapper });
    result.current.mutate({ id: "p1", version: 1 });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/policies/{id}/acknowledge", { params: { path: { id: "p1" } }, body: { version: 1 } });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["policies"] });
  });

  it("archives a policy by id", async () => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useArchivePolicy(), { wrapper });
    result.current.mutate("p1");
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/policies/{id}/archive", { params: { path: { id: "p1" } } });
  });
});
