// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLatestNotifications, useMarkNotificationRead, useNotifications, useUnreadCount, useNotificationPreferences, useNotificationSound, useSetNotificationPreferences } from "./notifications";

const mocks = vi.hoisted(() => ({ play: vi.fn(), get: vi.fn(), put: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/notification-sound", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./notification-sound")>()),
  playNotificationSound: mocks.play,
}));
vi.mock("@/lib/api/client", () => ({ api: { GET: mocks.get, PUT: mocks.put, POST: mocks.post } }));

type Props = { count: number | undefined; muted: boolean | undefined };

function sound(initial: Props) {
  return renderHook((props: Props) => useNotificationSound(props.count, props.muted), { initialProps: initial });
}

beforeEach(() => mocks.play.mockReset());
afterEach(cleanup);

describe("useNotificationSound (T-2433)", () => {
  it("does not play on the first load, even with unread notifications", () => {
    sound({ count: 4, muted: false });
    expect(mocks.play).not.toHaveBeenCalled();
  });

  it("plays once when the count rises", () => {
    const { rerender } = sound({ count: 2, muted: false });
    rerender({ count: 3, muted: false });
    expect(mocks.play).toHaveBeenCalledTimes(1);
  });

  it("plays again for each later rise, but never twice for the same count", () => {
    const { rerender } = sound({ count: 0, muted: false });
    rerender({ count: 1, muted: false });
    rerender({ count: 1, muted: false });
    expect(mocks.play).toHaveBeenCalledTimes(1);
    rerender({ count: 2, muted: false });
    expect(mocks.play).toHaveBeenCalledTimes(2);
  });

  it("stays silent when the count falls, and a rise after the fall is measured from the lower count", () => {
    const { rerender } = sound({ count: 3, muted: false });
    rerender({ count: 1, muted: false });
    expect(mocks.play).not.toHaveBeenCalled();
    rerender({ count: 2, muted: false });
    expect(mocks.play).toHaveBeenCalledTimes(1);
  });

  it("stays silent while the count is not loaded, and the first count only records itself", () => {
    const { rerender } = sound({ count: undefined, muted: false });
    rerender({ count: 5, muted: false });
    expect(mocks.play).not.toHaveBeenCalled();
  });

  it("stays silent when muted, and unmuting does not replay the rise it missed", () => {
    const { rerender } = sound({ count: 1, muted: true });
    rerender({ count: 2, muted: true });
    expect(mocks.play).not.toHaveBeenCalled();
    rerender({ count: 2, muted: false });
    expect(mocks.play).not.toHaveBeenCalled();
    rerender({ count: 3, muted: false });
    expect(mocks.play).toHaveBeenCalledTimes(1);
  });

  it("stays silent while the mute preference is still loading", () => {
    const { rerender } = sound({ count: 1, muted: undefined });
    rerender({ count: 2, muted: undefined });
    expect(mocks.play).not.toHaveBeenCalled();
  });
});

function wrapper(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });

describe("notification preference hooks (T-2433)", () => {
  it("reads the caller's own preferences", async () => {
    mocks.get.mockResolvedValueOnce(ok({ soundMuted: true }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useNotificationPreferences(), { wrapper: wrapper(client) });
    await waitFor(() => expect(result.current.data).toEqual({ soundMuted: true }));
    expect(mocks.get).toHaveBeenCalledWith("/notifications/preferences");
  });

  it("saves the mute with PUT and puts the answer in the cache", async () => {
    mocks.put.mockResolvedValueOnce(ok({ soundMuted: true }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useSetNotificationPreferences(), { wrapper: wrapper(client) });
    result.current.mutate({ soundMuted: true });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mocks.put).toHaveBeenCalledWith("/notifications/preferences", { body: { soundMuted: true } });
    expect(client.getQueryData(["notification-preferences"])).toEqual({ soundMuted: true });
  });
});

describe("useLatestNotifications (T-2387a)", () => {
  const page = (n: number, ids: string[]) => ({ data: { items: ids.map((id) => ({ id })), total: 12, page: n, pageSize: 10 }, response: { ok: true, status: 200 } });

  it("adds the next page, shows a row that moved between pages once, and stops at the last page", async () => {
    mocks.get.mockReset();
    mocks.get.mockResolvedValueOnce(page(1, ["a", "b"])).mockResolvedValueOnce(page(2, ["b", "c"]));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useLatestNotifications(true), { wrapper });
    await waitFor(() => expect(result.current.data?.map((n) => n.id)).toEqual(["a", "b"]));
    expect(result.current.hasNextPage).toBe(true);
    await act(async () => void (await result.current.fetchNextPage()));
    await waitFor(() => expect(result.current.data?.map((n) => n.id)).toEqual(["a", "b", "c"]));
    expect(mocks.get.mock.calls[1]![1]).toEqual({ params: { query: { page: 2, pageSize: 10 } } });
    expect(result.current.hasNextPage).toBe(false);
  });
});

describe("useNotifications (T-2387a)", () => {
  it("reads one page with the filter, and marking one read refreshes the list and the bell count", async () => {
    let unread = 1;
    mocks.get.mockReset();
    mocks.get.mockImplementation(async (path: string) => ok(path === "/notifications" ? { items: [], total: unread, page: 1, pageSize: 25 } : { count: unread }));
    mocks.post.mockImplementation(async () => {
      unread = 0;
      return ok({ id: "n1" });
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const query = { page: 1, pageSize: 25, unread: true };
    const { result } = renderHook(() => ({ list: useNotifications(query), count: useUnreadCount(), mark: useMarkNotificationRead() }), { wrapper: wrapper(client) });
    await waitFor(() => expect([result.current.list.data?.total, result.current.count.data?.count]).toEqual([1, 1]));
    expect(mocks.get).toHaveBeenCalledWith("/notifications", { params: { query } });
    act(() => result.current.mark.mutate("n1"));
    await waitFor(() => expect([result.current.list.data?.total, result.current.count.data?.count]).toEqual([0, 0]));
    expect(mocks.post).toHaveBeenCalledWith("/notifications/{id}/read", { params: { path: { id: "n1" } } });
  });
});
