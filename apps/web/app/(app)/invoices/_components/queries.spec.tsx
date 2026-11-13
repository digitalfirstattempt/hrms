// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import * as q from "./queries";
import * as x from "./staffing-extras-queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("@/lib/save-blob", () => ({ saveBlob }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  for (const fn of Object.values(api)) {
    fn.mockReset();
    fn.mockResolvedValue(ok({ items: [] }));
  }
  saveBlob.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("invoice read hooks", () => {
  it("call their routes with the params", async () => {
    const hooks = [
      renderHook(() => q.useInvoices({ q: "a" }), { wrapper }),
      renderHook(() => q.useInvoice("i1"), { wrapper }),
      renderHook(() => q.useInvoiceReconciliation("i1"), { wrapper }),
      renderHook(() => q.useInvoicePayments("i1"), { wrapper }),
      renderHook(() => q.useInvoiceEmails("i1", true), { wrapper }),
      renderHook(() => q.useBillableJoinings({ q: "b", page: 1, pageSize: 8 }, true), { wrapper }),
      renderHook(() => q.useInvoiceEligibility({ clientId: "c1", joiningIds: ["j1"] } as never), { wrapper }),
      renderHook(() => q.useBillingDue({ status: "DUE" }), { wrapper }),
      renderHook(() => q.useReceivablesAging({ q: "c" }), { wrapper }),
      renderHook(() => q.useCollections({ focus: "MISSED" }), { wrapper }),
      renderHook(() => q.useCommitments("i1", 2), { wrapper }),
      renderHook(() => q.useCollectionEscalations("i1", 3), { wrapper }),
      renderHook(() => q.useWriteOffs({ status: "PENDING" }), { wrapper }),
      renderHook(() => q.useInvoiceNotes({ kind: "CREDIT" }), { wrapper }),
      renderHook(() => q.useStaffingSites("c1", "2026-09"), { wrapper }),
      renderHook(() => q.useInvoiceDrafts({ status: "DRAFT" }), { wrapper }),
      renderHook(() => q.useInvoiceDraftChanges("d1"), { wrapper }),
      renderHook(() => q.useCompanySettings(true), { wrapper }),
      renderHook(() => q.useDeposits({ kind: "ADVANCE" }), { wrapper }),
      renderHook(() => q.useDepositEntries("d1", 2), { wrapper }),
      renderHook(() => q.useDepositClientOptions("pune"), { wrapper }),
      renderHook(() => q.useDepositAgreements("c1"), { wrapper }),
      renderHook(() => q.useBillingDisputes({ status: "OPEN" }), { wrapper }),
      renderHook(() => q.useBillingDispute("bd1"), { wrapper }),
      renderHook(() => q.useStaffingBulk({ month: "2026-09", page: 1, pageSize: 20 }), { wrapper }),
    ];
    await waitFor(() => expect(hooks.every((h) => h.result.current.isSuccess || h.result.current.isError)).toBe(true));
    const get = (path: string, options?: unknown) => (options === undefined ? expect(api.GET).toHaveBeenCalledWith(path) : expect(api.GET).toHaveBeenCalledWith(path, options));
    get("/invoices", { params: { query: { q: "a" } } });
    get("/invoices/{id}", { params: { path: { id: "i1" } } });
    get("/invoices/{id}/reconciliation", { params: { path: { id: "i1" } } });
    get("/payments", { params: { query: { invoiceId: "i1", includeReversed: true, page: 1, pageSize: q.PAYMENTS_SHOWN } } });
    get("/invoices/{id}/emails", { params: { path: { id: "i1" }, query: { page: 1, pageSize: q.EMAILS_SHOWN } } });
    get("/invoices/billable-joinings", { params: { query: { q: "b", page: 1, pageSize: 8 } } });
    expect(api.POST).toHaveBeenCalledWith("/invoices/eligibility", { body: { clientId: "c1", joiningIds: ["j1"] } });
    get("/invoices/billing-due", { params: { query: { status: "DUE" } } });
    get("/invoices/receivables-aging", { params: { query: { q: "c" } } });
    get("/collections", { params: { query: { focus: "MISSED" } } });
    get("/collections/{invoiceId}/commitments", { params: { path: { invoiceId: "i1" }, query: { page: 2, pageSize: expect.any(Number) } } });
    get("/collections/{invoiceId}/escalations", { params: { path: { invoiceId: "i1" }, query: { page: 3, pageSize: expect.any(Number) } } });
    get("/write-offs", { params: { query: { status: "PENDING" } } });
    get("/invoice-notes", { params: { query: { kind: "CREDIT" } } });
    get("/invoices/staffing/sites", { params: { query: { clientId: "c1", month: "2026-09" } } });
    get("/invoice-drafts", { params: { query: { status: "DRAFT" } } });
    get("/invoice-drafts/{id}/changes", { params: { path: { id: "d1" }, query: { page: 1, pageSize: 20 } } });
    get("/company-settings");
    get("/client-deposits", { params: { query: { kind: "ADVANCE" } } });
    get("/client-deposits/{id}/entries", { params: { path: { id: "d1" }, query: { page: 2, pageSize: 10 } } });
    get("/clients", { params: { query: { q: "pune", pageSize: 8 } } });
    get("/clients/{clientId}/agreements", { params: { path: { clientId: "c1" }, query: { page: 1 } } });
    get("/billing-disputes", { params: { query: { status: "OPEN" } } });
    get("/billing-disputes/{id}", { params: { path: { id: "bd1" } } });
    get("/invoices/staffing/bulk", { params: { query: { month: "2026-09", page: 1, pageSize: 20 } } });
  });

  it("an empty deposit client search sends no q, and a staffing sites hook without a client sends nothing", async () => {
    const options = renderHook(() => q.useDepositClientOptions(""), { wrapper });
    const sites = renderHook(() => q.useStaffingSites(null, "2026-09"), { wrapper });
    await waitFor(() => expect(options.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/clients", { params: { query: { q: undefined, pageSize: 8 } } });
    expect(sites.result.current.fetchStatus).toBe("idle");
  });

  it("wait while an id is null or a flag says so", () => {
    const hooks = [
      renderHook(() => q.useInvoiceEmails("i1", false), { wrapper }),
      renderHook(() => q.useBillableJoinings({ page: 1, pageSize: 8 }, false), { wrapper }),
      renderHook(() => q.useInvoiceEligibility(null), { wrapper }),
      renderHook(() => q.useInvoiceDraftChanges(null), { wrapper }),
      renderHook(() => q.useCompanySettings(false), { wrapper }),
      renderHook(() => q.useDepositAgreements(null), { wrapper }),
    ];
    expect(hooks.every((h) => h.result.current.fetchStatus === "idle")).toBe(true);
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("surface a 403 as an ApiError", async () => {
    api.GET.mockResolvedValue({ data: undefined, error: { message: "No." }, response: { ok: false, status: 403 } });
    const { result } = renderHook(() => q.useInvoices({}), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as ApiError).status).toBe(403);
  });
});

describe("invoice write hooks", () => {
  type Call = [string, unknown];
  const run = async (method: "POST" | "PUT" | "PATCH", hook: () => { mutate: (v: never) => void; isSuccess: boolean }, variables: unknown, expected: Call) => {
    api[method].mockClear();
    const { result } = renderHook(hook, { wrapper });
    result.current.mutate(variables as never);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api[method]).toHaveBeenCalledWith(...expected);
  };

  it("collections writes post to the invoice's routes and refresh collections", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    const p = { params: { path: { invoiceId: "i1" } } };
    await run("POST", () => q.useRecordCommitment("i1"), { amountPaise: 100 }, ["/collections/{invoiceId}/commitments", { ...p, body: { amountPaise: 100 } }]);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["invoices", "collections"] });
    await run("POST", () => q.useCloseCommitment("i1"), { id: "m1", body: { status: "KEPT" } }, [
      "/collections/{invoiceId}/commitments/{id}/close",
      { params: { path: { invoiceId: "i1", id: "m1" } }, body: { status: "KEPT" } },
    ]);
    await run("POST", () => q.useRaiseCollectionEscalation("i1"), "Please call", ["/collections/{invoiceId}/escalations", { ...p, body: { note: "Please call" } }]);
    await run("POST", () => q.useResolveCollectionEscalation("i1"), { id: "e1", note: "Paid" }, [
      "/collections/{invoiceId}/escalations/{id}/resolve",
      { params: { path: { invoiceId: "i1", id: "e1" } }, body: { note: "Paid" } },
    ]);
  });

  it("write-off writes refresh every invoice query", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    await run("POST", () => q.useRequestWriteOff(), { invoiceId: "i1", amountPaise: 5, reason: "x" }, ["/write-offs", { body: { invoiceId: "i1", amountPaise: 5, reason: "x" } }]);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["invoices"] });
    await run("POST", () => q.useApproveWriteOff(), { id: "w1", note: null }, ["/write-offs/{id}/approve", { params: { path: { id: "w1" } }, body: { note: null } }]);
    await run("POST", () => q.useRejectWriteOff(), { id: "w1", note: "no" }, ["/write-offs/{id}/reject", { params: { path: { id: "w1" } }, body: { note: "no" } }]);
    await run("POST", () => q.useCancelWriteOff(), "w1", ["/write-offs/{id}/cancel", { params: { path: { id: "w1" } } }]);
  });

  it("notes: raising a note and marking a debit note paid or unpaid", async () => {
    await run("POST", () => q.useRaiseInvoiceNote(), { invoiceId: "i1" }, ["/invoice-notes", { body: { invoiceId: "i1" } }]);
    await run("POST", () => q.useSetDebitNotePaid(), { id: "n1", paid: true }, ["/invoice-notes/{id}/paid", { params: { path: { id: "n1" } } }]);
    await run("POST", () => q.useSetDebitNotePaid(), { id: "n1", paid: false }, ["/invoice-notes/{id}/unpaid", { params: { path: { id: "n1" } } }]);
  });

  it("staffing invoices: preview, raise and the bulk raise", async () => {
    await run("POST", () => q.usePreviewStaffingInvoice(), { clientId: "c1" }, ["/invoices/staffing/preview", { body: { clientId: "c1" } }]);
    await run("POST", () => q.useRaiseStaffingInvoice(), { clientId: "c1" }, ["/invoices/staffing", { body: { clientId: "c1" } }]);
    await run("POST", () => q.useRaiseStaffingBulk(), { month: "2026-09", items: [] }, ["/invoices/staffing/bulk", { body: { month: "2026-09", items: [] } }]);
  });

  it("drafts: create, staffing draft, update and every step", async () => {
    await run("POST", () => q.useCreateInvoiceDraft(), { clientId: "c1" }, ["/invoice-drafts", { body: { clientId: "c1" } }]);
    await run("POST", () => q.useCreateStaffingInvoiceDraft(), { clientId: "c1" }, ["/invoice-drafts/staffing", { body: { clientId: "c1" } }]);
    await run("PATCH", () => q.useUpdateInvoiceDraft(), { id: "d1", body: { notes: "n" } }, ["/invoice-drafts/{id}", { params: { path: { id: "d1" } }, body: { notes: "n" } }]);
    const p = { params: { path: { id: "d1" } } };
    await run("POST", () => q.useInvoiceDraftStep(), { id: "d1", step: "submit" }, ["/invoice-drafts/{id}/submit", p]);
    await run("POST", () => q.useInvoiceDraftStep(), { id: "d1", step: "approve" }, ["/invoice-drafts/{id}/approve", { ...p, body: { note: null } }]);
    await run("POST", () => q.useInvoiceDraftStep(), { id: "d1", step: "approve", note: "ok" }, ["/invoice-drafts/{id}/approve", { ...p, body: { note: "ok" } }]);
    await run("POST", () => q.useInvoiceDraftStep(), { id: "d1", step: "reject" }, ["/invoice-drafts/{id}/reject", { ...p, body: { note: "" } }]);
    await run("POST", () => q.useInvoiceDraftStep(), { id: "d1", step: "reject", note: "no" }, ["/invoice-drafts/{id}/reject", { ...p, body: { note: "no" } }]);
    await run("POST", () => q.useInvoiceDraftStep(), { id: "d1", step: "cancel" }, ["/invoice-drafts/{id}/cancel", p]);
    await run("POST", () => q.useIssueInvoiceDraft(), { id: "d1", overrideReason: "late" }, ["/invoice-drafts/{id}/issue", { ...p, body: { overrideReason: "late" } }]);
  });

  it("raise, void, billing days and company settings", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    await run("POST", () => q.useRaiseInvoice(), { clientId: "c1" }, ["/invoices", { body: { clientId: "c1" } }]);
    await run("POST", () => q.useVoidInvoice(), { id: "i1", reason: "wrong" }, ["/invoices/{id}/void", { params: { path: { id: "i1" } }, body: { reason: "wrong" } }]);
    await run("PATCH", () => q.useSetBillingDays(), { joiningId: "j1", billingDays: 45, note: "n" }, [
      "/joinings/{id}/billing-days",
      { params: { path: { id: "j1" } }, body: { billingDays: 45, note: "n" } },
    ]);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["joinings"] });
    await run("PUT", () => q.useSaveCompanySettings(), { gstin: "27AAPFU0939F1ZV", state: "Maharashtra" }, ["/company-settings", { body: { gstin: "27AAPFU0939F1ZV", state: "Maharashtra" } }]);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["invoices", "company-settings"] });
  });

  it("deposits: open, record, reverse and close", async () => {
    await run("POST", () => q.useOpenDeposit(), { clientId: "c1" }, ["/client-deposits", { body: { clientId: "c1" } }]);
    await run("POST", () => q.useRecordDepositEntry(), { id: "d1", body: { kind: "RECEIVED" } }, ["/client-deposits/{id}/entries", { params: { path: { id: "d1" } }, body: { kind: "RECEIVED" } }]);
    await run("POST", () => q.useReverseDepositEntry(), { id: "d1", entryId: "e1", reason: "x" }, [
      "/client-deposits/{id}/entries/{entryId}/reverse",
      { params: { path: { id: "d1", entryId: "e1" } }, body: { reason: "x" } },
    ]);
    await run("POST", () => q.useCloseDeposit(), { id: "d1", body: { remaining: null, note: null } }, ["/client-deposits/{id}/close", { params: { path: { id: "d1" } }, body: { remaining: null, note: null } }]);
  });

  it("billing disputes: record, propose, approve, decline and withdraw", async () => {
    await run("POST", () => q.useRecordBillingDispute(), { invoiceId: "i1" }, ["/billing-disputes", { body: { invoiceId: "i1" } }]);
    await run("POST", () => q.useProposeBillingDispute(), { id: "bd1", resolution: "CREDIT" }, ["/billing-disputes/{id}/propose", { params: { path: { id: "bd1" } }, body: { resolution: "CREDIT" } }]);
    await run("POST", () => q.useApproveBillingDispute(), { id: "bd1", note: null }, ["/billing-disputes/{id}/approve", { params: { path: { id: "bd1" } }, body: { note: null } }]);
    await run("POST", () => q.useDeclineBillingDispute(), { id: "bd1", note: "no" }, ["/billing-disputes/{id}/decline", { params: { path: { id: "bd1" } }, body: { note: "no" } }]);
    await run("POST", () => q.useWithdrawBillingDispute(), { id: "bd1", note: "mistake" }, ["/billing-disputes/{id}/withdraw", { params: { path: { id: "bd1" } }, body: { note: "mistake" } }]);
  });

  it("attaching a dispute file serialises the file as multipart", async () => {
    const { result } = renderHook(() => q.useAttachBillingDisputeFile(), { wrapper });
    const file = new File(["x"], "statement.pdf", { type: "application/pdf" });
    result.current.mutate({ id: "bd1", file });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const options = api.POST.mock.calls[0]?.[1] as { bodySerializer: () => FormData };
    expect(api.POST.mock.calls[0]?.[0]).toBe("/billing-disputes/{id}/attachments");
    expect(options.bodySerializer().get("file")).toBe(file);
  });

  it("downloading a dispute file and the accounting export return the blob", async () => {
    const blob = new Blob(["a"]);
    api.GET.mockResolvedValue(ok(blob));
    const file = renderHook(() => q.useDownloadBillingDisputeFile(), { wrapper });
    file.result.current.mutate({ id: "bd1", attachmentId: "at1" });
    await waitFor(() => expect(file.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/billing-disputes/{id}/attachments/{attachmentId}", { params: { path: { id: "bd1", attachmentId: "at1" } }, parseAs: "blob" });
    const books = renderHook(() => q.useAccountingExport(), { wrapper });
    books.result.current.mutate({ from: "2026-04-01", to: "2026-09-30" } as never);
    await waitFor(() => expect(books.result.current.isSuccess).toBe(true));
    expect(books.result.current.data).toBe(blob);
    expect(api.GET).toHaveBeenCalledWith("/invoices/accounting-export", { params: { query: { from: "2026-04-01", to: "2026-09-30" } }, parseAs: "blob" });
  });

  it("downloading an invoice saves the PDF under its number with the slashes replaced", async () => {
    const blob = new Blob(["pdf"]);
    api.GET.mockResolvedValue(ok(blob));
    const { result } = renderHook(() => q.useDownloadInvoice(), { wrapper });
    result.current.mutate({ id: "i1", number: "INV/26-27/0004" } as never);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/invoices/{id}/pdf", { params: { path: { id: "i1" } }, parseAs: "blob" });
    expect(saveBlob).toHaveBeenCalledWith(blob, "invoice-INV-26-27-0004.pdf");
  });

  it("saves nothing when the PDF is refused", async () => {
    api.GET.mockResolvedValue({ data: undefined, error: { message: "Gone." }, response: { ok: false, status: 404 } });
    const { result } = renderHook(() => q.useDownloadInvoice(), { wrapper });
    result.current.mutate({ id: "i1", number: "INV-1" } as never);
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(saveBlob).not.toHaveBeenCalled();
  });

  it("a 409 from a write is reported as an ApiError", async () => {
    api.POST.mockResolvedValue({ data: undefined, error: { message: "Already void." }, response: { ok: false, status: 409 } });
    const { result } = renderHook(() => q.useVoidInvoice(), { wrapper });
    result.current.mutate({ id: "i1", reason: "x" });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as ApiError).status).toBe(409);
  });
});

describe("staffing extras hooks", () => {
  type Call = [string, unknown];
  const run = async (method: "POST" | "PUT" | "DELETE", hook: () => { mutate: (v: never) => void; isSuccess: boolean }, variables: unknown, expected: Call) => {
    api[method].mockClear();
    const { result } = renderHook(hook, { wrapper });
    result.current.mutate(variables as never);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api[method]).toHaveBeenCalledWith(...expected);
  };

  it("reads a client's month of extras and its defaults", async () => {
    const list = renderHook(() => x.useStaffingExtras("c1", "2026-09", 2), { wrapper });
    const defaults = renderHook(() => x.useExtraDefaults("c1"), { wrapper });
    await waitFor(() => expect(list.result.current.isSuccess && defaults.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/clients/{clientId}/staffing-extras", { params: { path: { clientId: "c1" }, query: { month: "2026-09", page: 2, pageSize: x.EXTRAS_PAGE_SIZE } } });
    expect(api.GET).toHaveBeenCalledWith("/clients/{clientId}/staffing-extra-defaults", { params: { path: { clientId: "c1" } } });
  });

  it("records, approves and cancels an amount and refreshes the extras", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    const p = { params: { path: { clientId: "c1" } } };
    await run("POST", () => x.useRecordExtra("c1"), { month: "2026-09" }, ["/clients/{clientId}/staffing-extras", { ...p, body: { month: "2026-09" } }]);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["invoices", "staffing-extras"] });
    await run("POST", () => x.useApproveExtra("c1"), { id: "x1", body: { approverName: "Deepa" } }, [
      "/clients/{clientId}/staffing-extras/{id}/approve",
      { params: { path: { clientId: "c1", id: "x1" } }, body: { approverName: "Deepa" } },
    ]);
    await run("POST", () => x.useCancelExtra("c1"), { id: "x1", reason: "dup" }, [
      "/clients/{clientId}/staffing-extras/{id}/cancel",
      { params: { path: { clientId: "c1", id: "x1" } }, body: { reason: "dup" } },
    ]);
  });

  it("saves and clears a default and refreshes the defaults", async () => {
    const spy = vi.spyOn(client, "invalidateQueries");
    await run("PUT", () => x.useSaveExtraDefault("c1"), { kind: "OVERTIME", treatment: "MARKUP", markupBasisPoints: 1000 }, [
      "/clients/{clientId}/staffing-extra-defaults",
      { params: { path: { clientId: "c1" } }, body: { kind: "OVERTIME", treatment: "MARKUP", markupBasisPoints: 1000 } },
    ]);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["invoices", "staffing-extra-defaults", "c1"] });
    await run("DELETE", () => x.useClearExtraDefault("c1"), "OVERTIME", ["/clients/{clientId}/staffing-extra-defaults/{kind}", { params: { path: { clientId: "c1", kind: "OVERTIME" } } }]);
  });
});
