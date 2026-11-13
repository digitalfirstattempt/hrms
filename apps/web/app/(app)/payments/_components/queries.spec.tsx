// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import * as q from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  api.GET.mockResolvedValue(ok({ items: [] }));
  api.POST.mockResolvedValue(ok({}));
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("payments read hooks", () => {
  it("call their routes with the params", async () => {
    const hooks = [
      renderHook(() => q.usePaymentOverview(), { wrapper }),
      renderHook(() => q.usePayments({ q: "a", page: 1 }), { wrapper }),
      renderHook(() => q.useReceipts({ unallocated: true }), { wrapper }),
      renderHook(() => q.useOwingInvoices({ q: "b" }), { wrapper }),
      renderHook(() => q.useClientOwingInvoices("c1"), { wrapper }),
      renderHook(() => q.usePayableInvoice("i1"), { wrapper }),
      renderHook(() => q.useVendorPayoutList({ status: "DUE" }), { wrapper }),
      renderHook(() => q.usePayoutForecast({ q: "c" }), { wrapper }),
      renderHook(() => q.usePayoutLedger("po1"), { wrapper }),
    ];
    await waitFor(() => expect(hooks.every((h) => h.result.current.isSuccess)).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/payments/overview");
    expect(api.GET).toHaveBeenCalledWith("/payments", { params: { query: { q: "a", page: 1 } } });
    expect(api.GET).toHaveBeenCalledWith("/receipts", { params: { query: { unallocated: true } } });
    expect(api.GET).toHaveBeenCalledWith("/invoices", { params: { query: { q: "b", outstanding: true } } });
    expect(api.GET).toHaveBeenCalledWith("/invoices", { params: { query: { clientId: "c1", outstanding: true, pageSize: expect.any(Number) } } });
    expect(api.GET).toHaveBeenCalledWith("/invoices/{id}", { params: { path: { id: "i1" } } });
    expect(api.GET).toHaveBeenCalledWith("/vendor-payouts", { params: { query: { status: "DUE" } } });
    expect(api.GET).toHaveBeenCalledWith("/vendor-payouts/forecast", { params: { query: { q: "c" } } });
    expect(api.GET).toHaveBeenCalledWith("/vendor-payouts/{id}/ledger", { params: { path: { id: "po1" } } });
  });

  it("wait while a null id or a disabled flag says so", () => {
    const hooks = [
      renderHook(() => q.useClientOwingInvoices(null), { wrapper }),
      renderHook(() => q.usePayableInvoice(null), { wrapper }),
      renderHook(() => q.usePayoutLedger(null), { wrapper }),
      renderHook(() => q.usePayments({}, false), { wrapper }),
      renderHook(() => q.useReceipts({}, false), { wrapper }),
      renderHook(() => q.useOwingInvoices({}, false), { wrapper }),
    ];
    expect(hooks.every((h) => h.result.current.fetchStatus === "idle")).toBe(true);
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("surface a 403 as an ApiError", async () => {
    api.GET.mockResolvedValue({ data: undefined, error: { message: "No." }, response: { ok: false, status: 403 } });
    const { result } = renderHook(() => q.usePayments({}), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as ApiError).status).toBe(403);
  });
});

describe("payments write hooks", () => {
  type Call = [string, unknown];
  const run = async (hook: () => { mutate: (v: never) => void; isSuccess: boolean }, variables: unknown, expected: Call) => {
    api.POST.mockClear();
    const { result } = renderHook(hook, { wrapper });
    result.current.mutate(variables as never);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith(...expected);
  };

  it("record payment, receipts and reversals post the right bodies and refresh payments and invoices", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    await run(() => q.useRecordPayment(), { invoiceId: "i1", amountPaise: 100 }, ["/payments", { body: { invoiceId: "i1", amountPaise: 100 } }]);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["payments"] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["invoices"] });
    await run(() => q.useCreateReceipt(), { clientId: "c1" }, ["/receipts", { body: { clientId: "c1" } }]);
    await run(() => q.useAllocateReceipt(), { id: "r1", allocations: [{ invoiceId: "i1", amountPaise: 5, tdsPaise: 0 }] }, [
      "/receipts/{id}/allocate",
      { params: { path: { id: "r1" } }, body: { allocations: [{ invoiceId: "i1", amountPaise: 5, tdsPaise: 0 }] } },
    ]);
    await run(() => q.useVoidReceipt(), { id: "r1", reason: "dup" }, ["/receipts/{id}/void", { params: { path: { id: "r1" } }, body: { reason: "dup" } }]);
    await run(() => q.useReversePayment(), { id: "p1", reason: "bounced" }, ["/payments/{id}/reverse", { params: { path: { id: "p1" } }, body: { reason: "bounced" } }]);
  });

  it("vendor payout writes refresh payments and vendors", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    await run(() => q.useMarkPayoutPaid(), { id: "po1", body: { amountPaise: 1 } }, ["/vendor-payouts/{id}/pay", { params: { path: { id: "po1" } }, body: { amountPaise: 1 } }]);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["vendors"] });
    await run(() => q.useReversePayout(), { id: "po1", reason: "x", paymentId: "pay1" }, ["/vendor-payouts/{id}/reverse", { params: { path: { id: "po1" } }, body: { reason: "x", paymentId: "pay1" } }]);
    await run(() => q.useAdjustPayout(), { id: "po1", body: { amountPaise: -5, reason: "r" } }, ["/vendor-payouts/{id}/adjust", { params: { path: { id: "po1" } }, body: { amountPaise: -5, reason: "r" } }]);
    await run(() => q.useCancelPayout(), { id: "po1", reason: "left" }, ["/vendor-payouts/{id}/cancel", { params: { path: { id: "po1" } }, body: { reason: "left" } }]);
    await run(() => q.useRecordLiability(), { id: "po1", body: { reason: "DROPOUT", droppedOn: "2026-10-01", note: null } }, [
      "/vendor-payouts/{id}/liabilities",
      { params: { path: { id: "po1" } }, body: { reason: "DROPOUT", droppedOn: "2026-10-01", note: null } },
    ]);
    await run(() => q.useNetClawback(), { id: "l1", payoutId: "po2" }, ["/vendor-payouts/liabilities/{id}/net", { params: { path: { id: "l1" } }, body: { payoutId: "po2", note: null } }]);
    await run(() => q.useNetClawback(), { id: "l1", payoutId: "po2", note: "n" }, ["/vendor-payouts/liabilities/{id}/net", { params: { path: { id: "l1" } }, body: { payoutId: "po2", note: "n" } }]);
  });

  it("each approval step goes to its own route with its own body", async () => {
    const p = { params: { path: { id: "po1" } } };
    await run(() => q.useApprovePayoutStep(), { id: "po1", step: "approve" }, ["/vendor-payouts/{id}/approve", { ...p, body: {} }]);
    await run(() => q.useApprovePayoutStep(), { id: "po1", step: "override-approve", reason: "early" }, ["/vendor-payouts/{id}/approve", { ...p, body: { overrideReason: "early" } }]);
    await run(() => q.useApprovePayoutStep(), { id: "po1", step: "override-approve" }, ["/vendor-payouts/{id}/approve", { ...p, body: { overrideReason: "" } }]);
    await run(() => q.useApprovePayoutStep(), { id: "po1", step: "release" }, ["/vendor-payouts/{id}/release", p]);
    await run(() => q.useApprovePayoutStep(), { id: "po1", step: "hold", reason: "wait" }, ["/vendor-payouts/{id}/hold", { ...p, body: { reason: "wait" } }]);
    await run(() => q.useApprovePayoutStep(), { id: "po1", step: "hold" }, ["/vendor-payouts/{id}/hold", { ...p, body: { reason: "" } }]);
    await run(() => q.useApprovePayoutStep(), { id: "po1", step: "revoke-approval", reason: "oops" }, ["/vendor-payouts/{id}/revoke-approval", { ...p, body: { reason: "oops" } }]);
    await run(() => q.useApprovePayoutStep(), { id: "po1", step: "revoke-approval" }, ["/vendor-payouts/{id}/revoke-approval", { ...p, body: { reason: "" } }]);
  });

  it("each liability step goes to its own route and a missing note is null (or empty for a reject)", async () => {
    const p = { params: { path: { id: "l1" } } };
    await run(() => q.useLiabilityStep(), { id: "l1", step: "approve" }, ["/vendor-payouts/liabilities/{id}/approve", { ...p, body: { note: null } }]);
    await run(() => q.useLiabilityStep(), { id: "l1", step: "approve", note: "ok" }, ["/vendor-payouts/liabilities/{id}/approve", { ...p, body: { note: "ok" } }]);
    await run(() => q.useLiabilityStep(), { id: "l1", step: "reject" }, ["/vendor-payouts/liabilities/{id}/reject", { ...p, body: { note: "" } }]);
    await run(() => q.useLiabilityStep(), { id: "l1", step: "reject", note: "no" }, ["/vendor-payouts/liabilities/{id}/reject", { ...p, body: { note: "no" } }]);
    await run(() => q.useLiabilityStep(), { id: "l1", step: "recover" }, ["/vendor-payouts/liabilities/{id}/recover", { ...p, body: { note: null } }]);
  });

  it("a 409 is reported as an ApiError", async () => {
    api.POST.mockResolvedValue({ data: undefined, error: { message: "Already paid." }, response: { ok: false, status: 409 } });
    const { result } = renderHook(() => q.useMarkPayoutPaid(), { wrapper });
    result.current.mutate({ id: "po1", body: {} as never });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as ApiError).status).toBe(409);
  });
});
