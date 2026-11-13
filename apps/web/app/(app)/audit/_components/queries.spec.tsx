// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuditActorName, useAuditActors, useAuditEvents } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe("audit hooks", () => {
  it("lists events with the filters it is given", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => useAuditEvents({ area: "ACCESS", from: "2026-11-01", page: 1, pageSize: 20 }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/audit-events", { params: { query: { area: "ACCESS", from: "2026-11-01", page: 1, pageSize: 20 } } });
  });

  it("searches people for the Who filter at the largest page, and sends no q when empty", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => useAuditActors(""), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const call = api.GET.mock.calls[0];
    expect(call[0]).toBe("/employees");
    expect(call[1].params.query.q).toBeUndefined();
    expect(typeof call[1].params.query.pageSize).toBe("number");
    api.GET.mockClear();
    const typed = renderHook(() => useAuditActors("dee"), { wrapper });
    await waitFor(() => expect(typed.result.current.isSuccess).toBe(true));
    expect(api.GET.mock.calls[0][1].params.query.q).toBe("dee");
  });

  it("looks one person up by id and does nothing without an id", async () => {
    api.GET.mockResolvedValue(ok({ id: "u9", name: "Asha" }));
    const { result } = renderHook(() => useAuditActorName("u9"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/employees/{id}", { params: { path: { id: "u9" } } });
    api.GET.mockClear();
    renderHook(() => useAuditActorName(undefined), { wrapper });
    expect(api.GET).not.toHaveBeenCalled();
  });
});
