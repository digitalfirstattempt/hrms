import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLatestNotifications, useMarkAllNotificationsRead, useMarkNotificationRead, useUnreadCount } from "./notifications";

type QueryOptions = {
  queryKey: readonly unknown[];
  queryFn: () => Promise<unknown>;
  refetchInterval?: number;
  enabled?: boolean;
};
type MutationOptions = { mutationFn: (arg: never) => Promise<unknown>; onSuccess: () => unknown };

const mocks = vi.hoisted(() => {
  const invalidateQueries = vi.fn();
  return {
    invalidateQueries,
    queryClient: { invalidateQueries },
    useQuery: vi.fn((options: unknown) => options),
    useMutation: vi.fn((options: unknown) => options),
    useQueryClient: vi.fn(),
    api: { GET: vi.fn(), POST: vi.fn() },
  };
});
vi.mock("@tanstack/react-query", () => ({
  useQuery: mocks.useQuery,
  useMutation: mocks.useMutation,
  useQueryClient: mocks.useQueryClient,
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));

const ok = (data: unknown) => ({ data, response: new Response(null, { status: 200 }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.useQueryClient.mockReturnValue(mocks.queryClient);
});

describe("useUnreadCount", () => {
  it("polls the unread count every minute", async () => {
    const options = useUnreadCount() as unknown as QueryOptions;
    expect(options.queryKey).toEqual(["notifications", "unread-count"]);
    expect(options.refetchInterval).toBe(60_000);
    mocks.api.GET.mockResolvedValue(ok({ count: 3 }));
    await expect(options.queryFn()).resolves.toEqual({ count: 3 });
    expect(mocks.api.GET).toHaveBeenCalledWith("/notifications/unread-count");
  });
});

describe("useLatestNotifications", () => {
  it("loads the bell's ten latest, only when enabled", async () => {
    const options = useLatestNotifications(true) as unknown as QueryOptions;
    expect(options.queryKey).toEqual(["notifications", "latest"]);
    expect(options.enabled).toBe(true);
    mocks.api.GET.mockResolvedValue(ok({ items: [] }));
    await expect(options.queryFn()).resolves.toEqual({ items: [] });
    expect(mocks.api.GET).toHaveBeenCalledWith("/notifications", { params: { query: { pageSize: 10 } } });
  });

  it("stays idle while the bell is closed", () => {
    const options = useLatestNotifications(false) as unknown as QueryOptions;
    expect(options.enabled).toBe(false);
  });
});

describe("useMarkNotificationRead", () => {
  it("marks one notification read and refreshes every notification query", async () => {
    const options = useMarkNotificationRead() as unknown as MutationOptions;
    const mutationFn = options.mutationFn as unknown as (id: string) => Promise<unknown>;
    mocks.api.POST.mockResolvedValue(ok(undefined));
    await mutationFn("n-1");
    expect(mocks.api.POST).toHaveBeenCalledWith("/notifications/{id}/read", { params: { path: { id: "n-1" } } });

    await options.onSuccess();
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["notifications"] });
  });
});

describe("useMarkAllNotificationsRead", () => {
  it("marks all read and refreshes every notification query", async () => {
    const options = useMarkAllNotificationsRead() as unknown as { mutationFn: () => Promise<unknown>; onSuccess: () => unknown };
    mocks.api.POST.mockResolvedValue(ok(undefined));
    await options.mutationFn();
    expect(mocks.api.POST).toHaveBeenCalledWith("/notifications/read-all");

    await options.onSuccess();
    expect(mocks.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["notifications"] });
  });
});
