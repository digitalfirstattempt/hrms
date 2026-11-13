// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { useInterviewChanges, useInterviewWeek, useScheduleInterview, useUpdateInterview } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { statusCode: status, message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

const row = (id: string, scheduledAt: string) => ({ id, scheduledAt });
type Call = [string, { params: { query: { page: number } } }];

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  api.PATCH.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("useInterviewWeek", () => {
  it("reads Monday to Sunday at the page cap and sorts soonest first, id breaking a tie", async () => {
    api.GET.mockResolvedValue(
      ok({ items: [row("b", "2026-11-10T05:00:00.000Z"), row("c", "2026-11-09T05:00:00.000Z"), row("a", "2026-11-10T05:00:00.000Z")], total: 3, page: 1, pageSize: 100 }),
    );
    const { result } = renderHook(() => useInterviewWeek("2026-11-09"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledTimes(1);
    expect(api.GET).toHaveBeenCalledWith("/interviews", { params: { query: { from: "2026-11-09", to: "2026-11-15", page: 1, pageSize: expect.any(Number) } } });
    expect(result.current.data?.map((i) => i.id)).toEqual(["c", "a", "b"]);
  });

  it("reads every further page of a busy week and keeps a row seen on two pages once", async () => {
    const size = 100;
    const total = size * 2 + 1;
    api.GET.mockImplementation((...args: Call) => {
      const page = args[1].params.query.page;
      if (page === 1) return Promise.resolve(ok({ items: [row("a", "2026-11-09T05:00:00.000Z"), row("dup", "2026-11-11T05:00:00.000Z")], total, page, pageSize: size }));
      if (page === 2) return Promise.resolve(ok({ items: [row("dup", "2026-11-11T05:00:00.000Z"), row("b", "2026-11-12T05:00:00.000Z")], total, page, pageSize: size }));
      return Promise.resolve(ok({ items: [row("c", "2026-11-13T05:00:00.000Z")], total, page, pageSize: size }));
    });
    const { result } = renderHook(() => useInterviewWeek("2026-11-09"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect((api.GET.mock.calls as Call[]).map((c) => c[1].params.query.page).sort()).toEqual([1, 2, 3]);
    expect(result.current.data?.map((i) => i.id)).toEqual(["a", "dup", "b", "c"]);
  });

  it("does not read while disabled and reports a refused read", async () => {
    const off = renderHook(() => useInterviewWeek("2026-11-09", false), { wrapper });
    expect(off.result.current.fetchStatus).toBe("idle");
    expect(api.GET).not.toHaveBeenCalled();
    api.GET.mockResolvedValue(fail(403, "No access."));
    const { result } = renderHook(() => useInterviewWeek("2026-11-16"), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(ApiError);
  });
});

describe("useInterviewChanges", () => {
  it("asks for the first 20 changes of one interview", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0, page: 1, pageSize: 20 }));
    const { result } = renderHook(() => useInterviewChanges("i1"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/interviews/{id}/changes", { params: { path: { id: "i1" }, query: { page: 1, pageSize: 20 } } });
  });
});

describe("interview writes", () => {
  it("posts the schedule body and refreshes interviews and the pipeline", async () => {
    api.POST.mockResolvedValue(ok({ id: "i1" }));
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useScheduleInterview(), { wrapper });
    const body = { submissionId: "s1", scheduledAt: "2026-11-12T10:00:00.000Z", round: 2 };
    result.current.mutate(body);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/interviews", { body });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["interviews"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["candidates"] });
  });

  it("patches one interview by id and refreshes the same keys", async () => {
    api.PATCH.mockResolvedValue(ok({ id: "i1" }));
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useUpdateInterview(), { wrapper });
    result.current.mutate({ id: "i1", body: { status: "COMPLETED" } });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.PATCH).toHaveBeenCalledWith("/interviews/{id}", { params: { path: { id: "i1" } }, body: { status: "COMPLETED" } });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["interviews"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["candidates"] });
  });

  it("surfaces a 409 conflict and refreshes nothing", async () => {
    api.PATCH.mockResolvedValue(fail(409, "Already completed."));
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useUpdateInterview(), { wrapper });
    result.current.mutate({ id: "i1", body: { status: "COMPLETED" } });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as ApiError).status).toBe(409);
    expect(invalidate).not.toHaveBeenCalled();
  });
});
