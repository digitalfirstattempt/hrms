// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as q from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("@/lib/save-blob", () => ({ saveBlob }));

const ok = (data: unknown = {}) => Promise.resolve({ data, error: undefined, response: { ok: true, status: 200 } });

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, Wrapper };
}

async function load<A extends unknown[]>(hook: (...args: A) => { isSuccess: boolean }, ...args: A) {
  const { client, Wrapper } = wrapper();
  const view = renderHook(() => hook(...args), { wrapper: Wrapper });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  return client;
}

async function run<V>(hook: () => { mutateAsync: (input: V) => Promise<unknown> }, input: V, seed: unknown[][] = []) {
  const { client, Wrapper } = wrapper();
  for (const key of seed) client.setQueryData(key, { items: [] });
  const view = renderHook(() => hook(), { wrapper: Wrapper });
  await act(async () => {
    await view.result.current.mutateAsync(input);
  });
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const method of [api.GET, api.POST, api.PATCH, api.PUT, api.DELETE]) method.mockReturnValue(ok());
});

describe("platform billing reads", () => {
  it("pages agencies, invoices, payments and history with their filters", async () => {
    await load(q.usePlatformAgencies, { page: 1, q: "deepa" });
    expect(api.GET).toHaveBeenLastCalledWith("/platform/billing/agencies", { params: { query: { page: 1, q: "deepa" } } });
    await load(q.usePlatformInvoices, { page: 2, agencyId: "a1" });
    expect(api.GET).toHaveBeenLastCalledWith("/platform/billing/invoices", { params: { query: { page: 2, agencyId: "a1" } } });
    await load(q.usePlatformPayments, { page: 1 });
    expect(api.GET).toHaveBeenLastCalledWith("/platform/billing/payments", { params: { query: { page: 1 } } });
    await load(q.usePlatformTransactions, { page: 3, agencyId: "a1" });
    expect(api.GET).toHaveBeenLastCalledWith("/platform/billing/transactions", { params: { query: { page: 3, agencyId: "a1" } } });
  });

  it("reads the seller details and the access settings", async () => {
    await load(q.useSellerProfile);
    expect(api.GET).toHaveBeenLastCalledWith("/platform/billing/seller");
    await load(q.useAccessSettings);
    expect(api.GET).toHaveBeenLastCalledWith("/platform/access-settings");
  });
});

describe("platform billing writes", () => {
  it("issues, voids, records and reverses, each refreshing every billing tab", async () => {
    const seed = [["platform-billing", "invoices", { page: 1 }]];
    let client = await run(q.useIssuePlatformInvoice, "a1", seed);
    expect(api.POST).toHaveBeenLastCalledWith("/platform/billing/invoices", { body: { agencyId: "a1" } });
    expect(client.getQueryState(seed[0])?.isInvalidated).toBe(true);
    client = await run(q.useVoidPlatformInvoice, { id: "i1", reason: "Wrong period" }, seed);
    expect(api.POST).toHaveBeenLastCalledWith("/platform/billing/invoices/{id}/void", { params: { path: { id: "i1" } }, body: { reason: "Wrong period" } });
    expect(client.getQueryState(seed[0])?.isInvalidated).toBe(true);
    const body = { amountPaise: 500000, method: "BANK_TRANSFER" } as never;
    client = await run(q.useRecordPlatformPayment, { id: "i1", body }, seed);
    expect(api.POST).toHaveBeenLastCalledWith("/platform/billing/invoices/{id}/payments", { params: { path: { id: "i1" } }, body });
    expect(client.getQueryState(seed[0])?.isInvalidated).toBe(true);
    client = await run(q.useReversePlatformPayment, { id: "pay1", reason: "Bounced" }, seed);
    expect(api.POST).toHaveBeenLastCalledWith("/platform/billing/payments/{id}/reverse", { params: { path: { id: "pay1" } }, body: { reason: "Bounced" } });
    expect(client.getQueryState(seed[0])?.isInvalidated).toBe(true);
  });

  it("puts the seller profile and keeps the answer in the cache", async () => {
    api.PUT.mockReturnValue(ok({ legalName: "First Attempt" }));
    const client = await run(q.useUpdateSellerProfile, { legalName: "First Attempt" } as never);
    expect(api.PUT).toHaveBeenCalledWith("/platform/billing/seller", { body: { legalName: "First Attempt" } });
    expect(client.getQueryData(["platform-billing", "seller"])).toEqual({ legalName: "First Attempt" });
  });

  it("puts the access settings and keeps the answer in the cache", async () => {
    api.PUT.mockReturnValue(ok({ graceDays: 7 }));
    const client = await run(q.useUpdateAccessSettings, { graceDays: 7 } as never);
    expect(api.PUT).toHaveBeenCalledWith("/platform/access-settings", { body: { graceDays: 7 } });
    expect(client.getQueryData(["platform-billing", "access-settings"])).toEqual({ graceDays: 7 });
  });

  it("downloads the invoice PDF and names the file without slashes", async () => {
    const blob = new Blob(["pdf"]);
    api.GET.mockReturnValue(ok(blob));
    await run(q.useDownloadPlatformInvoice, { id: "i1", number: "FA/2026/0007" } as never);
    expect(api.GET).toHaveBeenCalledWith("/platform/billing/invoices/{id}/pdf", { params: { path: { id: "i1" } }, parseAs: "blob" });
    expect(saveBlob).toHaveBeenCalledWith(blob, "platform-invoice-FA-2026-0007.pdf");
  });
});
