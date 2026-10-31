// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { NotificationPreferencesSection } from "./notification-preferences-section";

const hooks = vi.hoisted(() => ({ useNotificationPreferences: vi.fn(), useSaveNotificationPreferences: vi.fn() }));
const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@/lib/notifications", () => hooks);
vi.mock("sonner", () => ({ toast }));

const mutate = vi.fn();

function setup(muted: string[]) {
  hooks.useNotificationPreferences.mockReturnValue({ data: { muted }, error: null, isPending: false, refetch: vi.fn() });
  hooks.useSaveNotificationPreferences.mockReturnValue({ mutate, isPending: false });
  render(<NotificationPreferencesSection />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
});
afterEach(cleanup);

describe("NotificationPreferencesSection", () => {
  it("shows a muted kind unticked and every other kind ticked", () => {
    setup(["MEETING_INVITED"]);
    expect((screen.getByLabelText(/Meeting invite/) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText(/Task assigned/) as HTMLInputElement).checked).toBe(true);
  });

  it("shows a required kind ticked and disabled, with its reason", () => {
    setup([]);
    const leave = screen.getByLabelText(/Leave asked/) as HTMLInputElement;
    expect(leave.checked).toBe(true);
    expect(leave.disabled).toBe(true);
    expect(screen.getByText(/Always on. Someone is waiting for your approval./)).toBeTruthy();
  });

  it("saves the list with the kind added when it is unticked, and removed when it is ticked again", async () => {
    const user = setup(["MEETING_INVITED"]);
    await user.click(screen.getByLabelText(/Task assigned/));
    expect(mutate).toHaveBeenLastCalledWith(["MEETING_INVITED", "TASK_ASSIGNED"], expect.anything());
    await user.click(screen.getByLabelText(/Meeting invite/));
    expect(mutate).toHaveBeenLastCalledWith([], expect.anything());
  });
});
