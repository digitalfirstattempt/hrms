// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useCancelFundingPromise,
  useCostSheet,
  useDownloadCostSheet,
  useFundingPromises,
  usePayrollFunding,
  usePayrollProfitability,
  useRecordFundingPromise,
} from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("@/lib/save-blob", () => ({ saveBlob }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  saveBlob.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("cost sheet read hooks", () => {
  it("useCostSheet, usePayrollProfitability and usePayrollFunding call their routes with the params", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const sheet = renderHook(() => useCostSheet({ month: "2026-10", page: 1, pageSize: 20 }), { wrapper });
    const profit = renderHook(() => usePayrollProfitability({ month: "2026-10", bySite: true }), { wrapper });
    const funding = renderHook(() => usePayrollFunding({ month: "2026-10", shortageOnly: true }), { wrapper });
    await waitFor(() => expect(sheet.result.current.isSuccess && profit.result.current.isSuccess && funding.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/payroll-cost-sheet", { params: { query: { month: "2026-10", page: 1, pageSize: 20 } } });
    expect(api.GET).toHaveBeenCalledWith("/payroll-profitability", { params: { query: { month: "2026-10", bySite: true } } });
    expect(api.GET).toHaveBeenCalledWith("/payroll-funding", { params: { query: { month: "2026-10", shortageOnly: true } } });
  });

  it("useFundingPromises reads ten per page and does nothing while disabled", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const off = renderHook(() => useFundingPromises("c1", "2026-10", 1, false), { wrapper });
    expect(off.result.current.fetchStatus).toBe("idle");
    expect(api.GET).not.toHaveBeenCalled();
    const on = renderHook(() => useFundingPromises("c1", "2026-10", 2, true), { wrapper });
    await waitFor(() => expect(on.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/payroll-funding/promises", { params: { query: { clientId: "c1", month: "2026-10", page: 2, pageSize: 10 } } });
  });
});

describe("cost sheet write hooks", () => {
  it("recording a promise posts the body and refreshes the funding queries even on failure", async () => {
    api.POST.mockResolvedValue({ data: undefined, error: { message: "No." }, response: { ok: false, status: 422 } });
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useRecordFundingPromise(), { wrapper });
    const body = { clientId: "c1", month: "2026-10", amountPaise: 1000, expectedOn: "2026-10-30", note: null };
    result.current.mutate(body);
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/payroll-funding/promises", { body });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["payroll-funding"] });
  });

  it("cancelling posts to the promise's cancel route and refreshes", async () => {
    api.POST.mockResolvedValue(ok({}));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useCancelFundingPromise(), { wrapper });
    result.current.mutate("p9");
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/payroll-funding/promises/{id}/cancel", { params: { path: { id: "p9" } } });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["payroll-funding"] });
  });

  it("the cost sheet download names the file by month and format", async () => {
    const blob = new Blob(["x"]);
    api.GET.mockResolvedValue(ok(blob));
    const { result } = renderHook(() => useDownloadCostSheet(), { wrapper });
    result.current.mutate({ month: "2026-10", q: "pune", format: "XLSX" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/payroll-cost-sheet/export", { params: { query: { month: "2026-10", q: "pune", format: "XLSX" } }, parseAs: "blob" });
    expect(saveBlob).toHaveBeenCalledWith(blob, "payroll-cost-sheet-2026-10.xlsx");
  });
});
