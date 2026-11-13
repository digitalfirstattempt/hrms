// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import {
  useApproveTimesheet,
  useCreateTimesheet,
  useDownloadTimesheetEvidence,
  useMissingTimesheets,
  useReopenTimesheet,
  useReverseTimesheetApproval,
  useSaveTimesheetDays,
  useTimesheet,
  useTimesheetDeployments,
  useTimesheets,
  useUploadTimesheetEvidence,
  useVerifyTimesheet,
} from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => Promise.resolve({ data, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => Promise.resolve({ error: { message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const params = { path: { id: "t1" } };

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("timesheet reads", () => {
  it("lists a month with the exact query, and stays idle when disabled", async () => {
    api.GET.mockReturnValue(ok({ items: [] }));
    const query = { month: "2026-11", status: "VERIFIED" as const, page: 1, pageSize: 20 };
    const { result } = renderHook(() => useTimesheets(query), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/timesheets", { params: { query } });
    api.GET.mockClear();
    renderHook(() => useTimesheets(query, false), { wrapper });
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("reads one timesheet only once an id is chosen", async () => {
    api.GET.mockReturnValue(ok({ id: "t1" }));
    renderHook(() => useTimesheet(null), { wrapper });
    expect(api.GET).not.toHaveBeenCalled();
    const { result } = renderHook(() => useTimesheet("t1"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/timesheets/{id}", { params });
  });

  it("searches deployments eight at a time, leaving out an empty search", async () => {
    api.GET.mockReturnValue(ok({ items: [] }));
    const { result, rerender } = renderHook(({ q }) => useTimesheetDeployments(q), { wrapper, initialProps: { q: "" } });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/deployments", { params: { query: { q: undefined, pageSize: 8 } } });
    rerender({ q: "Deepa" });
    await waitFor(() => expect(api.GET).toHaveBeenLastCalledWith("/deployments", { params: { query: { q: "Deepa", pageSize: 8 } } }));
  });

  it("reads the missing worklist", async () => {
    api.GET.mockReturnValue(ok({ items: [] }));
    const query = { month: "2026-11", page: 2, pageSize: 20 };
    const { result } = renderHook(() => useMissingTimesheets(query), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/timesheets/missing", { params: { query } });
  });

  it("surfaces a 403 as an ApiError", async () => {
    api.GET.mockReturnValue(fail(403, "No access."));
    const { result } = renderHook(() => useTimesheets({ month: "2026-11", page: 1, pageSize: 20 }), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
  });
});

describe("timesheet writes", () => {
  it("creates a timesheet and refreshes every timesheet key", async () => {
    const invalidate = vi.spyOn(client, "invalidateQueries");
    api.POST.mockReturnValue(ok({ id: "t1" }));
    const { result } = renderHook(() => useCreateTimesheet(), { wrapper });
    await act(() => result.current.mutateAsync({ deploymentId: "d1", month: "2026-11" }));
    expect(api.POST).toHaveBeenCalledWith("/timesheets", { body: { deploymentId: "d1", month: "2026-11" } });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["timesheets"] });
  });

  it("saves days with a PUT", async () => {
    api.PUT.mockReturnValue(ok({}));
    const days = [{ day: "2026-11-02", status: "PRESENT" as const, workedMinutes: 480 }];
    const { result } = renderHook(() => useSaveTimesheetDays(), { wrapper });
    await act(() => result.current.mutateAsync({ id: "t1", days }));
    expect(api.PUT).toHaveBeenCalledWith("/timesheets/{id}/days", { params, body: { days } });
  });

  it("verifies with a null note when blank, reopens and reverses with the note", async () => {
    api.POST.mockReturnValue(ok({}));
    const verify = renderHook(() => useVerifyTimesheet(), { wrapper });
    await act(() => verify.result.current.mutateAsync({ id: "t1", note: "" }));
    await act(() => verify.result.current.mutateAsync({ id: "t1", note: "Checked muster" }));
    const reopen = renderHook(() => useReopenTimesheet(), { wrapper });
    await act(() => reopen.result.current.mutateAsync({ id: "t1", note: "Wrong day" }));
    const reverse = renderHook(() => useReverseTimesheetApproval(), { wrapper });
    await act(() => reverse.result.current.mutateAsync({ id: "t1", note: "Client changed" }));
    expect(api.POST.mock.calls).toEqual([
      ["/timesheets/{id}/verify", { params, body: { note: null } }],
      ["/timesheets/{id}/verify", { params, body: { note: "Checked muster" } }],
      ["/timesheets/{id}/reopen", { params, body: { note: "Wrong day" } }],
      ["/timesheets/{id}/reverse-approval", { params, body: { note: "Client changed" } }],
    ]);
  });

  it("records the client approval, with a null note when blank", async () => {
    api.POST.mockReturnValue(ok({}));
    const { result } = renderHook(() => useApproveTimesheet(), { wrapper });
    await act(() => result.current.mutateAsync({ id: "t1", approverName: "Deepa Rao", approvedOn: "2026-11-30", note: "" }));
    expect(api.POST).toHaveBeenCalledWith("/timesheets/{id}/client-approval", { params, body: { approverName: "Deepa Rao", approvedOn: "2026-11-30", note: null } });
  });

  it("uploads evidence as multipart and refreshes even when the upload fails", async () => {
    const invalidate = vi.spyOn(client, "invalidateQueries");
    api.POST.mockReturnValue(fail(422, "Not a PDF."));
    const { result } = renderHook(() => useUploadTimesheetEvidence("t1"), { wrapper });
    const file = new File(["x"], "approval.pdf", { type: "application/pdf" });
    await act(async () => {
      await expect(result.current.mutateAsync(file)).rejects.toBeInstanceOf(ApiError);
    });
    const options = api.POST.mock.calls[0][1];
    expect(api.POST.mock.calls[0][0]).toBe("/timesheets/{id}/evidence");
    const form = options.bodySerializer() as FormData;
    expect((form.get("file") as File).name).toBe("approval.pdf");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["timesheets"] });
  });

  it("downloads an evidence file as a blob", async () => {
    const blob = new Blob(["pdf"]);
    api.GET.mockReturnValue(ok(blob));
    const { result } = renderHook(() => useDownloadTimesheetEvidence(), { wrapper });
    let got: Blob | undefined;
    await act(async () => {
      got = await result.current.mutateAsync({ id: "t1", evidenceId: "e1" });
    });
    expect(got).toBe(blob);
    expect(api.GET).toHaveBeenCalledWith("/timesheets/{id}/evidence/{evidenceId}", { params: { path: { id: "t1", evidenceId: "e1" } }, parseAs: "blob" });
  });
});
