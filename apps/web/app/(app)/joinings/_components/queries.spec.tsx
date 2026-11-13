// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { useJoiningChanges, useJoiningDocuments, useJoinings, useMoveJoining, useScheduleJoining, useSetJoiningDocument } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { statusCode: status, message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  api.PATCH.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("useJoinings", () => {
  it("sends the month filter with page and size", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0, page: 2, pageSize: 25 }));
    const { result } = renderHook(() => useJoinings({ month: "2026-11" }, 2, 25), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/joinings", { params: { query: { month: "2026-11", page: 2, pageSize: 25 } } });
  });

  it("sends a one-day range as from and to", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0, page: 1, pageSize: 25 }));
    const { result } = renderHook(() => useJoinings({ from: "2026-11-12", to: "2026-11-12" }, 1, 25), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/joinings", { params: { query: { from: "2026-11-12", to: "2026-11-12", page: 1, pageSize: 25 } } });
  });

  it("stays idle when disabled", () => {
    const { result } = renderHook(() => useJoinings({ month: "2026-11" }, 1, 25, false), { wrapper });
    expect(result.current.fetchStatus).toBe("idle");
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("reports a 403 as an ApiError", async () => {
    api.GET.mockResolvedValue(fail(403, "Not allowed."));
    const { result } = renderHook(() => useJoinings({ month: "2026-11" }, 1, 25), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as ApiError).status).toBe(403);
  });
});

describe("joining reads by id", () => {
  it("asks for the first 20 changes", async () => {
    api.GET.mockResolvedValue(ok({ items: [], total: 0, page: 1, pageSize: 20 }));
    const { result } = renderHook(() => useJoiningChanges("j1"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/joinings/{id}/changes", { params: { path: { id: "j1" }, query: { page: 1, pageSize: 20 } } });
  });

  it("asks for the document kit", async () => {
    api.GET.mockResolvedValue(ok({ items: [], pendingCount: 0 }));
    const { result } = renderHook(() => useJoiningDocuments("j1"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/joinings/{id}/documents", { params: { path: { id: "j1" } } });
  });
});

describe("joining writes", () => {
  it("posts a new joining and refreshes every joinings read", async () => {
    api.POST.mockResolvedValue(ok({ id: "j1" }));
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useScheduleJoining(), { wrapper });
    const body = { submissionId: "s1", joiningDate: "2026-12-01", note: null, annualCtcPaise: 60000000 };
    result.current.mutate(body);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/joinings", { body });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["joinings"] });
  });

  it("moves a joining by id", async () => {
    api.PATCH.mockResolvedValue(ok({ id: "j1" }));
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useMoveJoining(), { wrapper });
    result.current.mutate({ id: "j1", body: { joiningDate: "2026-12-05", note: "Notice period" } });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.PATCH).toHaveBeenCalledWith("/joinings/{id}", { params: { path: { id: "j1" } }, body: { joiningDate: "2026-12-05", note: "Notice period" } });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["joinings"] });
  });

  it("does not refresh when the move is refused with a 409", async () => {
    api.PATCH.mockResolvedValue(fail(409, "Already joined."));
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useMoveJoining(), { wrapper });
    result.current.mutate({ id: "j1", body: { joiningDate: "2026-12-05" } });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("sets one document's status and refreshes the list counts", async () => {
    api.PATCH.mockResolvedValue(ok({}));
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useSetJoiningDocument("j1"), { wrapper });
    result.current.mutate({ documentType: "ID_PROOF", status: "RECEIVED" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.PATCH).toHaveBeenCalledWith("/joinings/{id}/documents/{documentType}", { params: { path: { id: "j1", documentType: "ID_PROOF" } }, body: { status: "RECEIVED" } });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["joinings"] });
  });
});
