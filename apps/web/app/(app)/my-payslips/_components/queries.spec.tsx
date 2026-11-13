// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDownloadMyPayslip, useMyPayslips } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("@/lib/save-blob", () => ({ saveBlob }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { statusCode: status, message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  saveBlob.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("my payslips hooks", () => {
  it("lists the caller's own payslips for a month", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => useMyPayslips({ month: "2026-10", page: 1, pageSize: 20 }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/my-payslips", { params: { query: { month: "2026-10", page: 1, pageSize: 20 } } });
  });

  it("downloads a PDF and saves it under the given name", async () => {
    const blob = new Blob(["pdf"]);
    api.GET.mockResolvedValue(ok(blob));
    const { result } = renderHook(() => useDownloadMyPayslip(), { wrapper });
    result.current.mutate({ id: "p1", fileName: "payslip.pdf" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/my-payslips/{id}/pdf", { params: { path: { id: "p1" } }, parseAs: "blob" });
    expect(saveBlob).toHaveBeenCalledWith(blob, "payslip.pdf");
  });

  it("saves nothing when the API refuses", async () => {
    api.GET.mockResolvedValue(fail(403, "Payslips are not open."));
    const { result } = renderHook(() => useDownloadMyPayslip(), { wrapper });
    result.current.mutate({ id: "p1", fileName: "payslip.pdf" });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Payslips are not open.");
    expect(saveBlob).not.toHaveBeenCalled();
  });
});
