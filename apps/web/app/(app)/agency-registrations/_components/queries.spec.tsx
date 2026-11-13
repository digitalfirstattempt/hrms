// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAgencyRegistration, useAgencyRegistrations, useApproveAgencyRegistration, useRejectAgencyRegistration } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { statusCode: status, message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("agency registration hooks", () => {
  it("lists requests with the filters it is given", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0 }));
    const { result } = renderHook(() => useAgencyRegistrations({ status: "PENDING_APPROVAL", page: 1, pageSize: 20 }, true), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/agency-registrations", { params: { query: { status: "PENDING_APPROVAL", page: 1, pageSize: 20 } } });
  });

  it("does not ask while disabled", () => {
    renderHook(() => useAgencyRegistrations({ page: 1, pageSize: 20 }, false), { wrapper });
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("reads one request by id, and nothing without an id", async () => {
    api.GET.mockResolvedValue(ok({ id: "r1" }));
    const { result } = renderHook(() => useAgencyRegistration("r1"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/agency-registrations/{id}", { params: { path: { id: "r1" } } });
    api.GET.mockClear();
    renderHook(() => useAgencyRegistration(null), { wrapper });
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("approves and refreshes every request", async () => {
    api.POST.mockResolvedValue(ok({}));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useApproveAgencyRegistration("r1"), { wrapper });
    result.current.mutate();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/agency-registrations/{id}/approve", { params: { path: { id: "r1" } } });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["agency-registrations"] });
  });

  it("rejects with a reason and reports a 409", async () => {
    api.POST.mockResolvedValue(fail(409, "Already decided."));
    const { result } = renderHook(() => useRejectAgencyRegistration("r1"), { wrapper });
    result.current.mutate("Not a real agency");
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/agency-registrations/{id}/reject", { params: { path: { id: "r1" } }, body: { reason: "Not a real agency" } });
    expect(result.current.error?.message).toBe("Already decided.");
  });
});
