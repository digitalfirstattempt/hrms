// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { NotificationEmailLogSection } from "./notification-email-log-section";

const hooks = vi.hoisted(() => ({ useNotificationEmails: vi.fn() }));
vi.mock("./notification-event-queries", () => hooks);
vi.mock("@/lib/api/client", () => ({ api: {} }));

const row = {
  id: "e1",
  kind: "TASK_ASSIGNED",
  label: "Task assigned",
  reminder: false,
  subject: "A task for you",
  recipientName: "Deepa",
  recipientEmail: "deepa@example.test",
  toVendor: false,
  ccCount: 2,
  status: "FAILED",
  error: "The mail server refused the message.",
  createdAt: "2026-11-20T05:00:00.000Z",
  sentAt: null,
};

function setup(items: unknown[]) {
  hooks.useNotificationEmails.mockReturnValue({ data: { items, total: items.length, page: 1, pageSize: 20 }, error: null, isPending: false, refetch: vi.fn() });
  render(<NotificationEmailLogSection />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  hooks.useNotificationEmails.mockReset();
});
afterEach(cleanup);

describe("NotificationEmailLogSection", () => {
  it("prints each email's status, recipient and the API's reason", () => {
    setup([row]);
    expect(screen.getByText("Failed")).toBeTruthy();
    expect(screen.getByText("Task assigned")).toBeTruthy();
    expect(screen.getByText(/deepa@example.test/)).toBeTruthy();
    expect(screen.getByText(/CC 2/)).toBeTruthy();
    expect(screen.getByText("The mail server refused the message.")).toBeTruthy();
  });

  it("shows the empty state, and asks the API again with a date filter from page 1", async () => {
    const user = setup([]);
    expect(screen.getByText("No notification emails yet")).toBeTruthy();
    await user.type(screen.getByLabelText("Emails from date"), "2026-11-01");
    const [page, , filters] = hooks.useNotificationEmails.mock.lastCall as [number, number, { from?: string }];
    expect(page).toBe(1);
    expect(filters.from).toBe("2026-11-01");
  });
});
