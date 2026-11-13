// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { NotificationBell } from "./notification-bell";

installDomPolyfills();

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  unread: { data: { count: 0 } as { count: number } | undefined },
  latest: { data: undefined as unknown, error: null as unknown, isPending: false },
  markRead: vi.fn(),
  markAll: vi.fn(),
  markAllPending: false,
  reminderCount: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError } }));
vi.mock("@/lib/notification-href", () => ({ notificationHref: (n: { id: string }) => `/target/${n.id}` }));
vi.mock("@/lib/notifications", () => ({
  useUnreadCount: () => mocks.unread,
  useLatestNotifications: () => mocks.latest,
  useMarkNotificationRead: () => ({ mutate: mocks.markRead }),
  useMarkAllNotificationsRead: () => ({ mutate: mocks.markAll, isPending: mocks.markAllPending }),
  useInterviewReminderToasts: (count: number) => mocks.reminderCount(count),
}));

const NOTE = (id: string, readAt: string | null, message = `Message ${id}`) => ({ id, message, readAt, createdAt: "2026-10-09T10:00:00.000Z" });

beforeEach(() => {
  mocks.unread = { data: { count: 0 } };
  mocks.latest = { data: { items: [] }, error: null, isPending: false };
  mocks.push.mockReset();
  mocks.markRead.mockReset();
  mocks.markAll.mockReset();
  mocks.markAllPending = false;
  mocks.reminderCount.mockReset();
  mocks.toastError.mockReset();
});
afterEach(cleanup);

async function openBell() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /^Notifications/ }));
  return user;
}

describe("NotificationBell", () => {
  it("has a plain label and no badge when nothing is unread, and tells the reminder toasts the count", () => {
    render(<NotificationBell />);
    expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy();
    expect(mocks.reminderCount).toHaveBeenCalledWith(0);
  });

  it("shows the unread count in the label and badge, and 9+ above nine", () => {
    mocks.unread = { data: { count: 4 } };
    const { unmount } = render(<NotificationBell />);
    expect(screen.getByRole("button", { name: "Notifications, 4 unread" }).textContent).toBe("4");
    unmount();
    mocks.unread = { data: { count: 25 } };
    render(<NotificationBell />);
    expect(screen.getByRole("button", { name: "Notifications, 25 unread" }).textContent).toBe("9+");
  });

  it("treats a count that has not loaded as zero", () => {
    mocks.unread = { data: undefined };
    render(<NotificationBell />);
    expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy();
  });

  it("shows the empty state", async () => {
    render(<NotificationBell />);
    await openBell();
    expect(await screen.findByText("You have no notifications yet.")).toBeTruthy();
  });

  it("shows skeletons while loading", async () => {
    mocks.latest = { data: undefined, error: null, isPending: true };
    render(<NotificationBell />);
    await openBell();
    await screen.findByText("Notifications");
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBe(2);
  });

  it("shows the error sentence", async () => {
    mocks.latest = { data: undefined, error: new ApiError(500, ["Bell broke"]), isPending: false };
    render(<NotificationBell />);
    await openBell();
    expect(await screen.findByText("Bell broke")).toBeTruthy();
  });

  it("lists notifications and marks unread ones for screen readers", async () => {
    mocks.latest = { data: { items: [NOTE("n1", null), NOTE("n2", "2026-10-09T11:00:00.000Z")] }, error: null, isPending: false };
    render(<NotificationBell />);
    await openBell();
    expect(await screen.findByText("Message n1")).toBeTruthy();
    expect(screen.getByText("(unread)")).toBeTruthy();
    expect(screen.getAllByText("(unread)").length).toBe(1);
  });

  it("opening an unread notification marks it read and goes to its page", async () => {
    mocks.latest = { data: { items: [NOTE("n1", null)] }, error: null, isPending: false };
    render(<NotificationBell />);
    const user = await openBell();
    await user.click(await screen.findByText("Message n1"));
    expect(mocks.markRead).toHaveBeenCalledWith("n1", expect.any(Object));
    expect(mocks.push).toHaveBeenCalledWith("/target/n1");
  });

  it("shows a toast when marking read fails", async () => {
    mocks.latest = { data: { items: [NOTE("n1", null)] }, error: null, isPending: false };
    mocks.markRead.mockImplementation((_id: string, options: { onError: (e: unknown) => void }) => options.onError(new ApiError(500, ["No read"])));
    render(<NotificationBell />);
    const user = await openBell();
    await user.click(await screen.findByText("Message n1"));
    expect(mocks.toastError).toHaveBeenCalledWith("No read");
  });

  it("opening an already read notification only navigates", async () => {
    mocks.latest = { data: { items: [NOTE("n2", "2026-10-09T11:00:00.000Z")] }, error: null, isPending: false };
    render(<NotificationBell />);
    const user = await openBell();
    await user.click(await screen.findByText("Message n2"));
    expect(mocks.markRead).not.toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith("/target/n2");
  });

  it("Mark all read is off with nothing unread or while it runs, and works otherwise", async () => {
    render(<NotificationBell />);
    await openBell();
    expect((await screen.findByRole("button", { name: /Mark all read/ }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();

    mocks.unread = { data: { count: 2 } };
    mocks.markAllPending = true;
    render(<NotificationBell />);
    await openBell();
    expect((await screen.findByRole("button", { name: /Mark all read/ }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();

    mocks.markAllPending = false;
    mocks.markAll.mockImplementation((_v: undefined, options: { onError: (e: unknown) => void }) => options.onError(new ApiError(500, ["Nope"])));
    render(<NotificationBell />);
    const user = await openBell();
    await user.click(await screen.findByRole("button", { name: /Mark all read/ }));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith("Nope"));
  });
});
