// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useApprovePayslips,
  useBankFilePreview,
  useBatchDisbursement,
  useDisbursements,
  useDownloadBankFile,
  useDownloadReconciliation,
  useReconciliation,
  useRecordDisbursement,
  useReverseDisbursement,
  useRevokePayslipApproval,
  useStatementImport,
} from "./disbursement-queries";
import type { BatchDisbursementBody, RecordDisbursementBody } from "./disbursement-queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("@/lib/save-blob", () => ({ saveBlob }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { statusCode: status, message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  saveBlob.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("disbursement reads", () => {
  it("reads the reconciliation page", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => useReconciliation({ month: "2026-10" }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/payroll-disbursements/reconciliation", { params: { query: { month: "2026-10" } } });
  });

  it("stays off until a payslip is chosen, then reads its payments", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const off = renderHook(() => useDisbursements(null), { wrapper });
    expect(off.result.current.fetchStatus).toBe("idle");
    expect(api.GET).not.toHaveBeenCalled();
    const on = renderHook(() => useDisbursements("p1"), { wrapper });
    await waitFor(() => expect(on.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/payroll-disbursements", { params: { query: { payslipId: "p1", pageSize: 100 } } });
  });

  it("only previews the bank file when enabled", async () => {
    api.GET.mockResolvedValue(ok({ rows: 3 }));
    const off = renderHook(() => useBankFilePreview("2026-10", false), { wrapper });
    expect(off.result.current.fetchStatus).toBe("idle");
    const on = renderHook(() => useBankFilePreview("2026-10", true), { wrapper });
    await waitFor(() => expect(on.result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/payroll-disbursements/bank-file/preview", { params: { query: { month: "2026-10" } } });
  });
});

describe("disbursement writes", () => {
  it("records a payment and refreshes payroll", async () => {
    api.POST.mockResolvedValue(ok({}));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useRecordDisbursement(), { wrapper });
    const body = { payslipId: "p1", amountPaise: 100 } as unknown as RecordDisbursementBody;
    result.current.mutate(body);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/payroll-disbursements", { body });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["payroll"] });
  });

  it("records a batch", async () => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useBatchDisbursement(), { wrapper });
    const body = { month: "2026-10" } as unknown as BatchDisbursementBody;
    result.current.mutate(body);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/payroll-disbursements/batch", { body });
  });

  it("approves a month, or only the named payslips", async () => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useApprovePayslips(), { wrapper });
    result.current.mutate({ month: "2026-10" });
    await waitFor(() => expect(api.POST).toHaveBeenLastCalledWith("/payroll-disbursements/approve", { body: { month: "2026-10" } }));
    result.current.mutate({ payslipIds: ["p1"] });
    await waitFor(() => expect(api.POST).toHaveBeenLastCalledWith("/payroll-disbursements/approve", { body: { payslipIds: ["p1"] } }));
  });

  it("revokes approval with a reason", async () => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useRevokePayslipApproval(), { wrapper });
    result.current.mutate({ payslipIds: ["p1"], reason: "Wrong bank" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/payroll-disbursements/revoke-approval", { body: { payslipIds: ["p1"], reason: "Wrong bank" } });
  });

  it("reverses a payment with a reason", async () => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useReverseDisbursement(), { wrapper });
    result.current.mutate({ id: "d1", reason: "Bounced" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/payroll-disbursements/{id}/reverse", { params: { path: { id: "d1" } }, body: { reason: "Bounced" } });
  });

  it("surfaces a 409 from a payment without refreshing", async () => {
    api.POST.mockResolvedValue(fail(409, "Already paid."));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useRecordDisbursement(), { wrapper });
    result.current.mutate({ payslipId: "p1" } as unknown as RecordDisbursementBody);
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Already paid.");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("downloads", () => {
  it("saves the reconciliation CSV under its month", async () => {
    const blob = new Blob(["x"]);
    api.GET.mockResolvedValue(ok(blob));
    const { result } = renderHook(() => useDownloadReconciliation(), { wrapper });
    result.current.mutate({ month: "2026-10" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(saveBlob).toHaveBeenCalledWith(blob, "disbursement-reconciliation-2026-10.csv");
  });

  it("names the generic bank file plainly and other layouts by layout", async () => {
    api.GET.mockResolvedValue(ok(new Blob(["x"])));
    const { result } = renderHook(() => useDownloadBankFile(), { wrapper });
    result.current.mutate({ month: "2026-10", layout: "GENERIC" });
    await waitFor(() => expect(saveBlob).toHaveBeenLastCalledWith(expect.any(Blob), "bank-file-2026-10.csv"));
    result.current.mutate({ month: "2026-10", layout: "HDFC" as never });
    await waitFor(() => expect(saveBlob).toHaveBeenLastCalledWith(expect.any(Blob), "bank-file-hdfc-2026-10.csv"));
  });
});

describe("useStatementImport", () => {
  const file = new File(["a,b"], "statement.csv", { type: "text/csv" });

  it("a dry run posts the file as multipart to the preview route and does not refresh", async () => {
    api.POST.mockResolvedValue(ok({ matched: 1 }));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useStatementImport(true), { wrapper });
    result.current.mutate(file);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const [path, options] = api.POST.mock.calls[0] as [string, { bodySerializer: () => FormData }];
    expect(path).toBe("/payroll-disbursements/statement/preview");
    expect(options.bodySerializer().get("file")).toBe(file);
    expect(spy).not.toHaveBeenCalled();
  });

  it("the real import posts to the statement route and refreshes payroll", async () => {
    api.POST.mockResolvedValue(ok({ matched: 1 }));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useStatementImport(false), { wrapper });
    result.current.mutate(file);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST.mock.calls[0]?.[0]).toBe("/payroll-disbursements/statement");
    expect(spy).toHaveBeenCalledWith({ queryKey: ["payroll"] });
  });
});
