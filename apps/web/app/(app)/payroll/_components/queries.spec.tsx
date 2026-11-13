// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePayrollCost, usePayslips, useDownloadPayslip, useDownloadStatutoryReturn, useRunPayroll, useVoidPayslip } from "./queries";
import type { Payslip } from "./queries";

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

describe("payslip reads", () => {
  it("lists payslips with the filters it is given", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0 }));
    const { result } = renderHook(() => usePayslips({ month: "2026-10", page: 2 }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/payslips", { params: { query: { month: "2026-10", page: 2 } } });
  });

  it("reads the month's cost report", async () => {
    api.GET.mockResolvedValue(ok({ month: "2026-10" }));
    const { result } = renderHook(() => usePayrollCost("2026-10"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/payslips/cost-report", { params: { query: { month: "2026-10" } } });
  });
});

describe("payslip writes", () => {
  it("runs payroll for a month and refreshes every payroll query", async () => {
    api.POST.mockResolvedValue(ok({ created: 1 }));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useRunPayroll(), { wrapper });
    result.current.mutate({ month: "2026-10" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/payslips/run", { body: { month: "2026-10" } });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["payroll"] });
  });

  it("reports a refused run and does not refresh", async () => {
    api.POST.mockResolvedValue(fail(403, "Only the Owner runs payroll."));
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useRunPayroll(), { wrapper });
    result.current.mutate({ week: "2026-10-05" });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Only the Owner runs payroll.");
    expect(spy).not.toHaveBeenCalled();
  });

  it("voids a payslip with the reason", async () => {
    api.POST.mockResolvedValue(ok({}));
    const { result } = renderHook(() => useVoidPayslip(), { wrapper });
    result.current.mutate({ id: "p1", reason: "Wrong salary" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/payslips/{id}/void", { params: { path: { id: "p1" } }, body: { reason: "Wrong salary" } });
  });
});

describe("downloads", () => {
  it.each([
    ["SUMMARY", "statutory-returns-2026-10.csv"],
    ["EPFO_ECR", "ecr-2026-10.txt"],
    ["ESIC_SHEET", "esic-contribution-2026-10.csv"],
  ] as const)("saves the %s statutory file as %s", async (layout, name) => {
    const blob = new Blob(["x"]);
    api.GET.mockResolvedValue(ok(blob));
    const { result } = renderHook(() => useDownloadStatutoryReturn(), { wrapper });
    result.current.mutate({ month: "2026-10", layout });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/payslips/cost-report/statutory-export", { params: { query: { month: "2026-10", layout } }, parseAs: "blob" });
    expect(saveBlob).toHaveBeenCalledWith(blob, name);
  });

  it("names a monthly payslip PDF by its month and a weekly one by its Monday", async () => {
    api.GET.mockResolvedValue(ok(new Blob(["pdf"])));
    const { result } = renderHook(() => useDownloadPayslip(), { wrapper });
    result.current.mutate({ id: "p1", code: 7, month: "2026-10", weekStart: null } as unknown as Payslip);
    await waitFor(() => expect(saveBlob).toHaveBeenLastCalledWith(expect.any(Blob), "payslip-PAY-0007-2026-10.pdf"));
    result.current.mutate({ id: "p2", code: 8, month: "2026-10", weekStart: "2026-10-05" } as unknown as Payslip);
    await waitFor(() => expect(saveBlob).toHaveBeenLastCalledWith(expect.any(Blob), "payslip-PAY-0008-2026-10-05.pdf"));
  });

  it("saves nothing when the PDF is refused", async () => {
    api.GET.mockResolvedValue(fail(404, "No such payslip."));
    const { result } = renderHook(() => useDownloadPayslip(), { wrapper });
    result.current.mutate({ id: "p1", code: 1, month: "2026-10", weekStart: null } as unknown as Payslip);
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(saveBlob).not.toHaveBeenCalled();
  });
});
