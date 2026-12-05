// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { NotificationSoundSection } from "./notification-sound-section";

const hooks = vi.hoisted(() => ({ useNotificationPreferences: vi.fn(), useSetNotificationPreferences: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/notifications", () => hooks);
vi.mock("sonner", () => ({ toast }));

const mutate = vi.fn();

function setup(prefs: { data?: { soundMuted: boolean }; error?: unknown; isPending?: boolean } = {}, saving = false) {
  hooks.useNotificationPreferences.mockReturnValue({ data: prefs.data, error: prefs.error ?? null, isPending: prefs.isPending ?? false, refetch: vi.fn() });
  hooks.useSetNotificationPreferences.mockReturnValue({ mutate, isPending: saving });
  render(<NotificationSoundSection />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});
afterEach(cleanup);

describe("NotificationSoundSection (T-2433)", () => {
  it("shows the switch on when the sound is not muted", () => {
    setup({ data: { soundMuted: false } });
    expect(screen.getByRole("heading", { name: "Notification sound" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Play a sound for new notifications" }).getAttribute("aria-checked")).toBe("true");
  });

  it("shows the switch off when the sound is muted", () => {
    setup({ data: { soundMuted: true } });
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false");
  });

  it("saves a mute when the switch is turned off, and confirms with a toast", async () => {
    mutate.mockImplementation((_body: unknown, options: { onSuccess: () => void }) => options.onSuccess());
    const user = setup({ data: { soundMuted: false } });
    await user.click(screen.getByRole("switch"));
    expect(mutate).toHaveBeenCalledWith({ soundMuted: true }, expect.anything());
    expect(toast.success).toHaveBeenCalledWith("Notification sound is off.");
  });

  it("saves the sound back on when the switch is turned on", async () => {
    mutate.mockImplementation((_body: unknown, options: { onSuccess: () => void }) => options.onSuccess());
    const user = setup({ data: { soundMuted: true } });
    await user.click(screen.getByRole("switch"));
    expect(mutate).toHaveBeenCalledWith({ soundMuted: false }, expect.anything());
    expect(toast.success).toHaveBeenCalledWith("Notification sound is on.");
  });

  it("shows the API's sentence in an error toast when saving fails", async () => {
    mutate.mockImplementation((_body: unknown, options: { onError: (e: unknown) => void }) => options.onError(new ApiError(500, ["Could not save."])));
    const user = setup({ data: { soundMuted: false } });
    await user.click(screen.getByRole("switch"));
    expect(toast.error).toHaveBeenCalledWith("Could not save.");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("disables the switch while a save runs", () => {
    setup({ data: { soundMuted: false } }, true);
    expect((screen.getByRole("switch") as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows a skeleton and no switch while loading", () => {
    setup({ isPending: true });
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("shows the load error with a retry instead of the switch", () => {
    setup({ error: new ApiError(500, ["The server is busy."]) });
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByText("The server is busy.")).toBeTruthy();
  });
});
