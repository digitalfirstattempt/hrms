// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDownloadPayrollFunding, useDownloadPayrollProfitability } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("@/lib/save-blob", () => ({ saveBlob }));

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>{children}</QueryClientProvider>
);

describe("useDownloadPayrollProfitability", () => {
  beforeEach(() => {
    api.GET.mockReset();
    saveBlob.mockReset();
  });

  it("asks the export route for the month, search and format, with no page, and saves the file under its name (T-1034)", async () => {
    const blob = new Blob(["a,b"], { type: "text/csv" });
    api.GET.mockResolvedValue({ data: blob, error: undefined, response: { ok: true, status: 200 } });
    const { result } = renderHook(() => useDownloadPayrollProfitability(), { wrapper });
    result.current.mutate({ month: "2026-10", q: "deepa", format: "CSV" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/payroll-profitability/export", { params: { query: { month: "2026-10", q: "deepa", format: "CSV" } }, parseAs: "blob" });
    expect(saveBlob).toHaveBeenCalledWith(blob, "payroll-profitability-2026-10.csv");
  });

  it("asks for the By site rows when they are on screen, and names the file so (CL-6)", async () => {
    api.GET.mockResolvedValue({ data: new Blob(["x"]), error: undefined, response: { ok: true, status: 200 } });
    const { result } = renderHook(() => useDownloadPayrollProfitability(), { wrapper });
    result.current.mutate({ month: "2026-10", bySite: true, format: "CSV" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/payroll-profitability/export", { params: { query: { month: "2026-10", bySite: true, format: "CSV" } }, parseAs: "blob" });
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), "payroll-profitability-by-site-2026-10.csv");
  });

  it("names an Excel download .xlsx", async () => {
    api.GET.mockResolvedValue({ data: new Blob(["x"]), error: undefined, response: { ok: true, status: 200 } });
    const { result } = renderHook(() => useDownloadPayrollProfitability(), { wrapper });
    result.current.mutate({ month: "2026-09", format: "XLSX" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), "payroll-profitability-2026-09.xlsx");
  });

  it("saves nothing and reports the error when the export is refused", async () => {
    api.GET.mockResolvedValue({ data: undefined, error: { statusCode: 400, message: "Too many clients." }, response: { ok: false, status: 400 } });
    const { result } = renderHook(() => useDownloadPayrollProfitability(), { wrapper });
    result.current.mutate({ month: "2026-10", format: "CSV" });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(saveBlob).not.toHaveBeenCalled();
  });
});

describe("useDownloadPayrollFunding", () => {
  beforeEach(() => {
    api.GET.mockReset();
    saveBlob.mockReset();
  });

  it("asks the export route for the month, search and shortage filter, with no page, and saves a CSV under its name (T-1160)", async () => {
    const blob = new Blob(["a,b"], { type: "text/csv" });
    api.GET.mockResolvedValue({ data: blob, error: undefined, response: { ok: true, status: 200 } });
    const { result } = renderHook(() => useDownloadPayrollFunding(), { wrapper });
    result.current.mutate({ month: "2026-10", q: "deepa", shortageOnly: true });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/payroll-funding/export", { params: { query: { month: "2026-10", q: "deepa", shortageOnly: true } }, parseAs: "blob" });
    expect(saveBlob).toHaveBeenCalledWith(blob, "payroll-funding-2026-10.csv");
  });

  it("saves nothing and reports the error when the export is refused", async () => {
    api.GET.mockResolvedValue({ data: undefined, error: { statusCode: 400, message: "Too many clients." }, response: { ok: false, status: 400 } });
    const { result } = renderHook(() => useDownloadPayrollFunding(), { wrapper });
    result.current.mutate({ month: "2026-10" });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(saveBlob).not.toHaveBeenCalled();
  });
});
