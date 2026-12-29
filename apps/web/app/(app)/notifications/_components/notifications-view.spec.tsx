// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { NotificationsView } from "./notifications-view";

const mocks = vi.hoisted(() => ({
  query: "",
  replace: vi.fn(),
  useNotifications: vi.fn(),
  markRead: vi.fn(),
  marking: undefined as string | undefined,
  markAll: vi.fn(),
  count: 1 as number | undefined,
  toastError: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/notifications",
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.query),
}));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError } }));
vi.mock("@/components/patterns/route-tabs", () => ({ RouteTabs: () => null }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: "RECRUITER" }) }));
vi.mock("@/lib/notifications", () => ({
  useNotifications: mocks.useNotifications,
  useUnreadCount: () => ({ data: mocks.count === undefined ? undefined : { count: mocks.count } }),
  useMarkNotificationRead: () => ({ mutate: mocks.markRead, isPending: mocks.marking !== undefined, variables: mocks.marking }),
  useMarkAllNotificationsRead: () => ({ mutate: mocks.markAll, isPending: false }),
}));

const UNREAD = { id: "n1", kind: "TASK_ASSIGNED", message: "Deepa gave you a task", month: null, readAt: null, createdAt: "2026-11-27T09:56:00Z" };
const READ = { id: "n2", kind: "LEAVE_DECIDED", message: "Your leave was approved", month: null, readAt: "2026-11-27T09:00:00Z", createdAt: "2026-11-27T07:00:00Z" };

function list(over: object = {}, items: object[] = [UNREAD, READ], page = 1, total = items.length) {
  mocks.useNotifications.mockReturnValue({ data: { items, total, page, pageSize: 20 }, isPending: false, error: null, isFetching: false, refetch: vi.fn(), ...over });
}

beforeEach(() => {
  installDomPolyfills();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-27T10:00:00Z"));
  mocks.query = "";
  mocks.count = 1;
  mocks.marking = undefined;
  list();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("NotificationsView (T-2387a)", () => {
  it("lists each notice with its title, message and time, linked to its page", () => {
    render(<NotificationsView />);
    const links = screen.getAllByRole("listitem").flatMap((li) => [...li.querySelectorAll("a[href='/tasks']")]);
    expect(links).toHaveLength(1);
    expect(links[0]!.textContent).toContain("Task assigned (unread)");
    expect(screen.getByText("Deepa gave you a task")).toBeTruthy();
    expect(screen.getByText("4 minutes ago")).toBeTruthy();
    expect(screen.getByText("Showing 1–2 of 2")).toBeTruthy();
  });

  it.each([
    ["", undefined, 1],
    ["status=UNREAD", true, 1],
    ["status=READ&page=3", false, 3],
    ["status=nope&page=0", undefined, 1],
  ])("reads the filter and page from ?%s", (query, unread, page) => {
    mocks.query = query;
    render(<NotificationsView />);
    expect(mocks.useNotifications).toHaveBeenCalledWith({ page, pageSize: 20, unread });
  });

  it("links each filter, back to page 1, with the unread count of the bell", () => {
    mocks.query = "status=READ&page=2";
    render(<NotificationsView />);
    expect(screen.getByRole("link", { name: "All" }).getAttribute("href")).toBe("/notifications");
    expect(screen.getByRole("link", { name: /^Unread/ }).getAttribute("href")).toBe("/notifications?status=UNREAD");
    expect(screen.getByRole("link", { name: /^Unread/ }).textContent).toBe("Unread1");
    expect(screen.getByRole("link", { name: "Read" }).getAttribute("aria-current")).toBe("page");
  });

  it("marks one unread notice read from its button; a read one has no button", async () => {
    render(<NotificationsView />);
    const buttons = screen.getAllByRole("button", { name: /^Mark .* as read$/ });
    expect(buttons).toHaveLength(1);
    await userEvent.setup().click(buttons[0]!);
    expect(mocks.markRead).toHaveBeenCalledExactlyOnceWith("n1", expect.anything());
    mocks.markRead.mock.calls[0]![1].onError(new Error("x"));
    expect(mocks.toastError).toHaveBeenCalledOnce();
  });

  it("marks an unread notice read when it is opened, and leaves a read one alone", async () => {
    render(<NotificationsView />);
    const user = userEvent.setup();
    await user.click(screen.getByText("Your leave was approved"));
    expect(mocks.markRead).not.toHaveBeenCalled();
    await user.click(screen.getByText("Deepa gave you a task"));
    expect(mocks.markRead).toHaveBeenCalledWith("n1", expect.anything());
  });

  it("disables only the button of the notice being marked", () => {
    list({}, [UNREAD, { ...UNREAD, id: "n3", kind: "LEAVE_ASKED" }]);
    mocks.marking = "n3";
    render(<NotificationsView />);
    expect(screen.getAllByRole("button", { name: /^Mark .* as read$/ }).map((b) => (b as HTMLButtonElement).disabled)).toEqual([false, true]);
  });

  it("marks all read, and disables the button with nothing unread or no count yet", async () => {
    render(<NotificationsView />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Mark all read" }));
    expect(mocks.markAll).toHaveBeenCalledOnce();
    for (const count of [0, undefined]) {
      cleanup();
      mocks.count = count;
      render(<NotificationsView />);
      expect((screen.getByRole("button", { name: "Mark all read" }) as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it.each([
    ["", "No notifications yet"],
    ["status=UNREAD", "Nothing unread"],
    ["status=READ", "No read notifications yet"],
  ])("shows the empty state of ?%s", (query, title) => {
    mocks.query = query;
    list({}, []);
    render(<NotificationsView />);
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
  });

  it("goes to the last page when the one on screen is past the end (the last unread row was just read)", () => {
    mocks.query = "status=UNREAD&page=2";
    list({}, [], 2, 20);
    render(<NotificationsView />);
    expect(mocks.replace).toHaveBeenCalledWith("/notifications?status=UNREAD", { scroll: false });
  });

  it("turns the page in the URL and keeps the filter", async () => {
    mocks.query = "status=READ";
    list({}, [READ], 1, 30);
    render(<NotificationsView />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.replace).toHaveBeenCalledWith("/notifications?status=READ&page=2", { scroll: false });
  });

  it("shows a failed read", () => {
    list({ data: undefined, error: new Error("Down") });
    render(<NotificationsView />);
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});
