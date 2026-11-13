// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useBillingDetails,
  useBillingInvoices,
  useBillingPayments,
  useBillingSummary,
  useBillingTransactions,
  useDownloadPlanInvoice,
  useUpdateBillingDetails,
} from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), PUT: vi.fn() }));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("@/lib/save-blob", () => ({ saveBlob }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { statusCode: status, message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  api.PUT.mockReset();
  saveBlob.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("plan billing reads", () => {
  it.each([
    ["summary", useBillingSummary, "/subscription-billing/summary", undefined],
    ["details", useBillingDetails, "/subscription-billing/details", undefined],
  ])("reads the %s", async (_name, hook, path, options) => {
    api.GET.mockResolvedValue(ok({}));
    const { result } = renderHook(() => hook(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith(path);
    expect(options).toBeUndefined();
  });

  it.each([
    ["invoices", useBillingInvoices, "/subscription-billing/invoices"],
    ["payments", useBillingPayments, "/subscription-billing/payments"],
    ["transactions", useBillingTransactions, "/subscription-billing/transactions"],
  ])("reads a page of %s", async (_name, hook, path) => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => hook(3), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith(path, { params: { query: { page: 3 } } });
  });
});

describe("plan billing writes", () => {
  it("saves the billing details and puts the answer in the cache", async () => {
    const saved = { name: "Deepa Staffing", gstin: null, address: null };
    api.PUT.mockResolvedValue(ok(saved));
    const { result } = renderHook(() => useUpdateBillingDetails(), { wrapper });
    result.current.mutate({ name: "Deepa Staffing", gstin: null, address: null });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.PUT).toHaveBeenCalledWith("/subscription-billing/details", { body: { name: "Deepa Staffing", gstin: null, address: null } });
    expect(client.getQueryData(["plan-billing", "details"])).toEqual(saved);
  });

  it("reports a refused GSTIN as the API's sentence", async () => {
    api.PUT.mockResolvedValue(fail(400, "That GSTIN is not valid."));
    const { result } = renderHook(() => useUpdateBillingDetails(), { wrapper });
    result.current.mutate({ name: "x", gstin: "bad", address: null });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("That GSTIN is not valid.");
  });

  it("downloads an invoice PDF with the number made file safe", async () => {
    const blob = new Blob(["pdf"]);
    api.GET.mockResolvedValue(ok(blob));
    const { result } = renderHook(() => useDownloadPlanInvoice(), { wrapper });
    result.current.mutate({ id: "i1", number: "FA/2026/0007" } as never);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/subscription-billing/invoices/{id}/pdf", { params: { path: { id: "i1" } }, parseAs: "blob" });
    expect(saveBlob).toHaveBeenCalledWith(blob, "platform-invoice-FA-2026-0007.pdf");
  });
});
