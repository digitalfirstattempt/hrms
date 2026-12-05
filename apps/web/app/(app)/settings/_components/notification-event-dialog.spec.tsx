// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { NotificationEventDialog } from "./notification-event-dialog";
import type { NotificationEvent } from "./notification-event-queries";

const mocks = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[] }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./automation-person-picker", () => ({ AutomationPersonPicker: () => null }));
vi.mock("./notification-event-queries", () => ({
  useSetNotificationEvent: () => ({
    mutate: (input: Record<string, unknown>, options: { onSuccess: () => void }) => {
      mocks.calls.push(input);
      options.onSuccess();
    },
    error: null,
    isPending: false,
  }),
}));

beforeEach(() => {
  installDomPolyfills();
  mocks.calls = [];
});
afterEach(cleanup);

const CC_MESSAGE = "Enter valid email addresses to copy.";
// A stand-in for an address saved before the shared rule (T-2441a).
const event = {
  kind: "TASK_ASSIGNED",
  label: "Task assigned",
  required: false,
  inApp: true,
  email: true,
  recipientRoles: [],
  recipients: [],
  ccEmails: ["ops@old-domain"],
  reminderAfterHours: null,
} as unknown as NotificationEvent;

const open = () => render(<NotificationEventDialog event={event} onOpenChange={() => undefined} />);

describe("NotificationEventDialog CC addresses (T-2441a)", () => {
  it("keeps a saved address the shared rule refuses and saves", async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.queryByText(CC_MESSAGE)).toBeNull();
    expect(mocks.calls).toHaveLength(1);
    expect((mocks.calls[0].body as { ccEmails: string[] }).ccEmails).toEqual(["ops@old-domain"]);
  });

  it("refuses a new address the shared rule refuses and sends nothing", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/Copy these addresses/), "\ndeepa@example");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText(CC_MESSAGE)).toBeTruthy();
    expect(screen.getByLabelText(/Copy these addresses/).getAttribute("aria-invalid")).toBe("true");
    expect(mocks.calls).toEqual([]);
  });

  it("sends a valid new address with the saved one", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/Copy these addresses/), "\nDeepa@Example.test");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect((mocks.calls[0].body as { ccEmails: string[] }).ccEmails).toEqual(["ops@old-domain", "Deepa@Example.test"]);
  });
});
