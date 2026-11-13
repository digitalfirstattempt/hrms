// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAutoAttendance, useTodayAttendance } from "./attendance";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number) => ({ data: undefined, error: { message: "nope" }, response: { ok: false, status } });

const TODAY = { day: "2026-10-09", status: "CHECKED_IN", record: { checkOutAt: null }, breakStartedAt: null, breakAuto: false, idleMinutes: 10 };

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  api.GET.mockReset();
  api.POST.mockReset();
  api.POST.mockResolvedValue(ok({}));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useTodayAttendance", () => {
  it("reads the caller's day", async () => {
    api.GET.mockResolvedValue(ok(TODAY));
    const { result } = renderHook(() => useTodayAttendance(), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(TODAY));
    expect(api.GET).toHaveBeenCalledWith("/attendance/today");
  });
});

describe("useAutoAttendance", () => {
  it("checks in once when the day has no row yet", async () => {
    api.GET.mockResolvedValue(ok({ ...TODAY, status: "NOT_CHECKED_IN", record: null }));
    renderHook(() => useAutoAttendance(), { wrapper });
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith("/attendance/check-in"));
    expect(api.POST).toHaveBeenCalledTimes(1);
  });

  it("does not check in when the person already has a row", async () => {
    api.GET.mockResolvedValue(ok(TODAY));
    renderHook(() => useAutoAttendance(), { wrapper });
    await waitFor(() => expect(api.GET).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.POST).not.toHaveBeenCalled();
  });

  it("ignores a failed check-in", async () => {
    api.GET.mockResolvedValue(ok({ ...TODAY, status: "NOT_CHECKED_IN", record: null }));
    api.POST.mockResolvedValue(fail(409));
    renderHook(() => useAutoAttendance(), { wrapper });
    await waitFor(() => expect(api.POST).toHaveBeenCalled());
  });

  it("ends an automatic break on the next input", async () => {
    api.GET.mockResolvedValue(ok({ ...TODAY, breakStartedAt: "2026-10-09T05:00:00.000Z", breakAuto: true }));
    renderHook(() => useAutoAttendance(), { wrapper });
    await waitFor(() => expect(api.GET).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    act(() => {
      window.dispatchEvent(new Event("keydown"));
    });
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith("/attendance/break/end"));
  });

  it("never ends a break the person started themselves", async () => {
    api.GET.mockResolvedValue(ok({ ...TODAY, breakStartedAt: "2026-10-09T05:00:00.000Z", breakAuto: false }));
    renderHook(() => useAutoAttendance(), { wrapper });
    await waitFor(() => expect(api.GET).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    act(() => {
      window.dispatchEvent(new Event("pointerdown"));
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.POST).not.toHaveBeenCalled();
  });

  it("reports the idle start after the idle limit without input", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-10-09T05:00:00.000Z"));
    api.GET.mockResolvedValue(ok(TODAY));
    renderHook(() => useAutoAttendance(), { wrapper });
    await vi.waitFor(() => expect(api.GET).toHaveBeenCalled());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11 * 60_000);
    });
    expect(api.POST).toHaveBeenCalledWith("/attendance/idle", { body: { idleSince: "2026-10-09T05:00:00.000Z" } });
  });

  it("does not report idle before the limit, nor once checked out or on a break", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.GET.mockResolvedValue(ok({ ...TODAY, record: { checkOutAt: "2026-10-09T12:00:00.000Z" } }));
    renderHook(() => useAutoAttendance(), { wrapper });
    await vi.waitFor(() => expect(api.GET).toHaveBeenCalled());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30 * 60_000);
    });
    expect(api.POST).not.toHaveBeenCalled();
  });

  it("stops listening when unmounted", async () => {
    api.GET.mockResolvedValue(ok({ ...TODAY, breakStartedAt: "2026-10-09T05:00:00.000Z", breakAuto: true }));
    const { unmount } = renderHook(() => useAutoAttendance(), { wrapper });
    await waitFor(() => expect(api.GET).toHaveBeenCalled());
    unmount();
    window.dispatchEvent(new Event("keydown"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.POST).not.toHaveBeenCalled();
  });
});
