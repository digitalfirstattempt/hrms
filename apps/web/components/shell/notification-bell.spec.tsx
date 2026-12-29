// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { AppNotification } from "@/lib/notifications";
import { NotificationBell } from "./notification-bell";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  leaveBlocked: vi.fn((_href: string) => false),
  markRead: vi.fn(),
  markAll: vi.fn(),
  count: 1,
  items: [] as unknown[],
  sound: vi.fn(),
  more: false,
  fetchNext: vi.fn(),
  prefs: undefined as { soundMuted: boolean } | undefined,
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/leave-guard", () => ({ leaveBlocked: mocks.leaveBlocked }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: "RECRUITER" }) }));
vi.mock("@/lib/notifications", () => ({
  useUnreadCount: () => ({ data: { count: mocks.count } }),
  useLatestNotifications: () => ({ error: null, isPending: false, data: mocks.items, hasNextPage: mocks.more, isFetchingNextPage: false, fetchNextPage: mocks.fetchNext }),
  useMarkNotificationRead: () => ({ mutate: mocks.markRead }),
  useMarkAllNotificationsRead: () => ({ mutate: mocks.markAll, isPending: false }),
  useNotificationPreferences: () => ({ data: mocks.prefs }),
  useNotificationSound: mocks.sound,
}));

const NOW = new Date("2026-11-27T10:00:00Z");

function notification(over: Partial<AppNotification>): AppNotification {
  return {
    id: "n1",
    kind: "TASK_ASSIGNED",
    message: "Deepa assigned you: Call the client about the shortlist",
    taskId: null,
    meetingId: null,
    month: null,
    slaClock: null,
    clientId: null,
    readAt: null,
    createdAt: new Date(NOW.getTime() - 4 * 60_000).toISOString(),
    ...over,
  } as AppNotification;
}

beforeEach(() => {
  installDomPolyfills();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.more = false;
  mocks.fetchNext.mockReset();
  mocks.count = 1;
  mocks.prefs = { soundMuted: false };
  mocks.items = [
    notification({}),
    notification({ id: "n2", kind: "LEAVE_DECIDED", message: "Your leave was approved", readAt: "2026-11-27T09:00:00Z", createdAt: "2026-11-27T07:00:00Z" }),
  ];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function openMenu() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Notifications/ }));
  return user;
}

describe("NotificationBell menu (PT-14)", () => {
  it("shows the header with Mark all read, and each item's bold kind title, message and relative time", async () => {
    render(<NotificationBell />);
    await openMenu();
    expect(screen.getByText("Notifications")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark all read" })).toBeTruthy();
    const items = screen.getAllByRole("menuitem");
    expect(items.map((item) => item.textContent).slice(2)).toEqual(["View all"]);
    expect(items[0]!.textContent).toContain("Task assigned");
    expect(items[0]!.querySelector(".font-semibold")?.textContent).toBe("Task assigned (unread)");
    expect(screen.getByText("Deepa assigned you: Call the client about the shortlist").className).toContain("line-clamp-1");
    expect(screen.getByText("4 minutes ago")).toBeTruthy();
    expect(items[1]!.textContent).toContain("Leave decided");
    expect(screen.getByText("3 hours ago")).toBeTruthy();
  });

  it("marks unread items with a dot and screen-reader text, read ones without", async () => {
    render(<NotificationBell />);
    await openMenu();
    const [unread, read] = screen.getAllByRole("menuitem");
    expect(unread!.hasAttribute("data-unread")).toBe(true);
    expect(unread!.textContent).toContain("(unread)");
    expect(unread!.querySelector(".bg-primary")).toBeTruthy();
    expect(read!.hasAttribute("data-unread")).toBe(false);
    expect(read!.textContent).not.toContain("(unread)");
  });

  it("marks an unread item read and opens its page; a read one only opens", async () => {
    render(<NotificationBell />);
    const user = await openMenu();
    await user.click(screen.getAllByRole("menuitem")[0]!);
    expect(mocks.markRead).toHaveBeenCalledWith("n1", expect.anything());
    expect(mocks.push).toHaveBeenCalledWith("/tasks");
    mocks.markRead.mockClear();
    await openMenu();
    await user.click(screen.getAllByRole("menuitem")[1]!);
    expect(mocks.markRead).not.toHaveBeenCalled();
  });

  it("runs the existing mark-all mutation, and disables it with nothing unread", async () => {
    const { unmount } = render(<NotificationBell />);
    const user = await openMenu();
    await user.click(screen.getByRole("button", { name: "Mark all read" }));
    expect(mocks.markAll).toHaveBeenCalledOnce();
    unmount();
    mocks.count = 0;
    render(<NotificationBell />);
    await openMenu();
    expect((screen.getByRole("button", { name: "Mark all read" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("hands the unread count and the mute flag to the sound hook once per render (T-2433)", () => {
    render(<NotificationBell />);
    expect(mocks.sound).toHaveBeenCalledWith(1, false);
    cleanup();
    mocks.sound.mockClear();
    mocks.prefs = { soundMuted: true };
    render(<NotificationBell />);
    expect(mocks.sound).toHaveBeenCalledWith(1, true);
  });

  it("passes an unknown mute flag while the preference loads, so the hook stays silent (T-2433)", () => {
    mocks.prefs = undefined;
    render(<NotificationBell />);
    expect(mocks.sound).toHaveBeenCalledWith(1, undefined);
  });

  it("shows the empty sentence with no notifications", async () => {
    mocks.items = [];
    render(<NotificationBell />);
    await openMenu();
    expect(screen.getByText("You have no notifications yet.")).toBeTruthy();
  });

  it("loads the next page with Show more and keeps the menu open (T-2387a)", async () => {
    mocks.more = true;
    const user = userEvent.setup();
    render(<NotificationBell />);
    await user.click(screen.getByRole("button", { name: /Notifications/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Show more" }));
    expect(mocks.fetchNext).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("menuitem", { name: "Show more" })).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("has no Show more on the last page", async () => {
    const user = userEvent.setup();
    render(<NotificationBell />);
    await user.click(screen.getByRole("button", { name: /Notifications/ }));
    await screen.findAllByRole("menuitem");
    expect(screen.queryByRole("menuitem", { name: "Show more" })).toBeNull();
  });

  it("keeps View all in view under a list taller than the menu", async () => {
    render(<NotificationBell />);
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByRole("button", { name: /^Notifications/ }));
    expect(screen.getByRole("menuitem", { name: "View all" }).closest('[data-slot="bell-footer"]')!.className).toContain("sticky");
  });

  it("opens the Notifications page from View all, with an empty list too (T-2387a)", async () => {
    mocks.items = [];
    render(<NotificationBell />);
    const user = await openMenu();
    await user.click(screen.getByRole("menuitem", { name: "View all" }));
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/notifications");
    expect(mocks.markRead).not.toHaveBeenCalled();
  });

  it("lets a dirty form ask before View all leaves it (T-2395)", async () => {
    mocks.leaveBlocked.mockReturnValueOnce(true);
    render(<NotificationBell />);
    const user = await openMenu();
    await user.click(screen.getByRole("menuitem", { name: "View all" }));
    expect(mocks.leaveBlocked).toHaveBeenCalledWith("/notifications");
    expect(mocks.push).not.toHaveBeenCalled();
  });
});
