// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import {
  useAttendanceDays,
  useAttendanceMonth,
  useBreak,
  useChangeLeave,
  useCheck,
  useCreateLeave,
  useLeaveBalances,
  useLeaves,
  usePresence,
  useTeamAttendance,
} from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("@/lib/attendance", () => ({ useTodayAttendance: vi.fn() }));

const ok = (data: unknown) => Promise.resolve({ data, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => Promise.resolve({ error: { message }, response: { ok: false, status } });

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

describe("attendance queries", () => {
  it("checks in and checks out through their own routes and refreshes every attendance key", async () => {
    const invalidate = vi.spyOn(client, "invalidateQueries");
    api.POST.mockReturnValue(ok({ status: "CHECKED_IN" }));
    const { result } = renderHook(() => useCheck(), { wrapper });
    await act(() => result.current.mutateAsync("in"));
    await act(() => result.current.mutateAsync("out"));
    expect(api.POST.mock.calls.map((c) => c[0])).toEqual(["/attendance/check-in", "/attendance/check-out"]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["attendance"] });
  });

  it("starts and ends a break", async () => {
    api.POST.mockReturnValue(ok({}));
    const { result } = renderHook(() => useBreak(), { wrapper });
    await act(() => result.current.mutateAsync("start"));
    await act(() => result.current.mutateAsync("end"));
    expect(api.POST.mock.calls.map((c) => c[0])).toEqual(["/attendance/break/start", "/attendance/break/end"]);
  });

  it("surfaces a 409 from check-in as an ApiError", async () => {
    api.POST.mockReturnValue(fail(409, "Already checked in."));
    const { result } = renderHook(() => useCheck(), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync("in")).rejects.toBeInstanceOf(ApiError);
    });
  });

  it.each<[string, () => { isSuccess: boolean }, string, unknown]>([
    ["presence", () => usePresence({ page: 1, pageSize: 20 }), "/attendance/presence", { query: { page: 1, pageSize: 20 } }],
    ["days", () => useAttendanceDays({ userId: "u1", page: 2, pageSize: 20 }), "/attendance", { query: { userId: "u1", page: 2, pageSize: 20 } }],
    ["month", () => useAttendanceMonth({ month: "2026-11", userId: "u1" }), "/attendance/month", { query: { month: "2026-11", userId: "u1" } }],
    ["team", () => useTeamAttendance({ date: "2026-11-13", page: 1, pageSize: 20 }), "/attendance/team", { query: { date: "2026-11-13", page: 1, pageSize: 20 } }],
    ["leaves", () => useLeaves({ toDecide: true, page: 1, pageSize: 20 }), "/leaves", { query: { toDecide: true, page: 1, pageSize: 20 } }],
    ["balances", () => useLeaveBalances(), "/leaves/balances", { query: { pageSize: 100 } }],
  ])("reads %s with the exact query", async (_name, hook, path, params) => {
    api.GET.mockReturnValue(ok({ items: [] }));
    const { result } = renderHook(hook, { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith(path, { params });
  });

  it("sends the leave request body as given", async () => {
    api.POST.mockReturnValue(ok({ id: "l1" }));
    const body = { leaveTypeId: "t1", startDate: "2026-11-14", endDate: "2026-11-14", startHalf: true, endHalf: false, reason: "Doctor" };
    const { result } = renderHook(() => useCreateLeave(), { wrapper });
    await act(() => result.current.mutateAsync(body));
    expect(api.POST).toHaveBeenCalledWith("/leaves", { body });
  });

  it("rejects with the note, approves and cancels with a null note when blank", async () => {
    api.POST.mockReturnValue(ok({}));
    const { result } = renderHook(() => useChangeLeave(), { wrapper });
    await act(() => result.current.mutateAsync({ id: "l1", action: "reject", note: "Busy week" }));
    await act(() => result.current.mutateAsync({ id: "l1", action: "approve", note: "" }));
    await act(() => result.current.mutateAsync({ id: "l1", action: "cancel", note: "Plans changed" }));
    const params = { path: { id: "l1" } };
    expect(api.POST.mock.calls).toEqual([
      ["/leaves/{id}/reject", { params, body: { note: "Busy week" } }],
      ["/leaves/{id}/approve", { params, body: { note: null } }],
      ["/leaves/{id}/cancel", { params, body: { note: "Plans changed" } }],
    ]);
  });
});
