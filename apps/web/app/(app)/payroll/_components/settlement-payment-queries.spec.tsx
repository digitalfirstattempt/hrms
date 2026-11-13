// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePaySettlement, useReverseSettlementPayment, useSettlementPayments } from "./settlement-payment-queries";
import type { PaySettlementBody } from "./settlement-payment-queries";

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

describe("settlement payment queries", () => {
  it("lists the month's settlements", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => useSettlementPayments({ month: "2026-10" }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/settlement-payments", { params: { query: { month: "2026-10" } } });
  });

  it("pays a settlement and refreshes the whole payroll tab", async () => {
    api.POST.mockResolvedValue(ok({}));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => usePaySettlement(), { wrapper });
    const body = { settlementId: "s1" } as unknown as PaySettlementBody;
    result.current.mutate(body);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/settlement-payments", { body });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["payroll"] });
  });

  it("reverses a payment with a reason", async () => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useReverseSettlementPayment(), { wrapper });
    result.current.mutate({ id: "x1", reason: "Wrong account" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/settlement-payments/{id}/reverse", { params: { path: { id: "x1" } }, body: { reason: "Wrong account" } });
  });
});
