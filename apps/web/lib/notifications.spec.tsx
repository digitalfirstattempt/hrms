// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useInterviewReminderToasts,
  useLatestNotifications,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotificationPreferences,
  useSaveNotificationPreferences,
  useUnreadCount,
} from "./notifications";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
const mocks = vi.hoisted(() => ({ push: vi.fn(), toast: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/notification-href", () => ({ notificationHref: (n: { id: string }) => `/interviews#${n.id}` }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}
function wrapperFor(client: QueryClient) {
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return Wrapper;
}

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
});

describe("bell reads", () => {
  it("reads the unread count", async () => {
    api.GET.mockResolvedValue(ok({ count: 2 }));
    const { result } = renderHook(() => useUnreadCount(), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.data).toEqual({ count: 2 }));
    expect(api.GET).toHaveBeenCalledWith("/notifications/unread-count");
  });

  it("loads the latest notifications only when the bell is open", async () => {
    const closed = renderHook(() => useLatestNotifications(false), { wrapper: wrapperFor(makeClient()) });
    expect(closed.result.current.fetchStatus).toBe("idle");
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { result } = renderHook(() => useLatestNotifications(true), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.GET).toHaveBeenCalledWith("/notifications", { params: { query: { pageSize: 10 } } });
  });

  it("reads the person's preferences", async () => {
    api.GET.mockResolvedValue(ok({ muted: [] }));
    const { result } = renderHook(() => useNotificationPreferences(), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(result.current.data).toEqual({ muted: [] }));
  });
});

describe("bell writes", () => {
  it("marking one read refreshes every notification query", async () => {
    api.POST.mockResolvedValue(ok({}));
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useMarkNotificationRead(), { wrapper: wrapperFor(client) });
    result.current.mutate("n1");
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/notifications/{id}/read", { params: { path: { id: "n1" } } });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["notifications"] });
  });

  it("marking all read posts read-all and refreshes", async () => {
    api.POST.mockResolvedValue(ok({}));
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useMarkAllNotificationsRead(), { wrapper: wrapperFor(client) });
    result.current.mutate();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.POST).toHaveBeenCalledWith("/notifications/read-all");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["notifications"] });
  });

  it("saving preferences replaces the cached list with the answer", async () => {
    api.PUT.mockResolvedValue(ok({ muted: ["REWARD_GIVEN"] }));
    const client = makeClient();
    const { result } = renderHook(() => useSaveNotificationPreferences(), { wrapper: wrapperFor(client) });
    result.current.mutate(["REWARD_GIVEN"] as never);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.PUT).toHaveBeenCalledWith("/notifications/preferences", { body: { muted: ["REWARD_GIVEN"] } });
    expect(client.getQueryData(["notifications", "preferences"])).toEqual({ muted: ["REWARD_GIVEN"] });
  });
});

describe("useInterviewReminderToasts", () => {
  it("fetches nothing while nothing is unread", () => {
    renderHook(() => useInterviewReminderToasts(0), { wrapper: wrapperFor(makeClient()) });
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("toasts each new reminder once, with an Open action to its page", async () => {
    api.GET.mockResolvedValue(ok({ items: [{ id: "r1", message: "Interview at 3 pm" }, { id: "r2", message: "Interview at 4 pm" }] }));
    renderHook(() => useInterviewReminderToasts(2), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(2));
    expect(api.GET).toHaveBeenCalledWith("/notifications", { params: { query: { unread: true, kind: "INTERVIEW_REMINDER", pageSize: 10 } } });
    const [message, options] = mocks.toast.mock.calls[0];
    expect(message).toBe("Interview at 3 pm");
    options.action.onClick();
    expect(mocks.push).toHaveBeenCalledWith("/interviews#r1");
    expect(JSON.parse(sessionStorage.getItem("fa:announced-reminders") ?? "[]")).toEqual(["r1", "r2"]);
  });

  it("does not toast a reminder already shown in this tab", async () => {
    sessionStorage.setItem("fa:announced-reminders", JSON.stringify(["r1"]));
    api.GET.mockResolvedValue(ok({ items: [{ id: "r1", message: "Seen" }, { id: "r2", message: "New" }] }));
    renderHook(() => useInterviewReminderToasts(2), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(1));
    expect(mocks.toast.mock.calls[0][0]).toBe("New");
  });

  it("shows nothing when every reminder was already shown", async () => {
    sessionStorage.setItem("fa:announced-reminders", JSON.stringify(["r1"]));
    api.GET.mockResolvedValue(ok({ items: [{ id: "r1", message: "Seen" }] }));
    renderHook(() => useInterviewReminderToasts(1), { wrapper: wrapperFor(makeClient()) });
    await waitFor(() => expect(api.GET).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});
