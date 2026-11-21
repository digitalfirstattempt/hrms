// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LineupSettings } from "./lineup-settings";

const hooks = vi.hoisted(() => ({ useLineupSettings: vi.fn(), useSetAppSetting: vi.fn(), useCurrentUser: vi.fn() }));
vi.mock("../../settings/_components/queries", () => hooks);
vi.mock("@/lib/session", () => ({ useCurrentUser: hooks.useCurrentUser }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const mutate = vi.fn();
const rows = [
  { key: "interviews.lineupKeepHistory", value: true, updatedAt: null, updatedBy: null },
  { key: "interviews.lineupStatuses", value: "open", updatedAt: null, updatedBy: null },
];

function setup(role: string) {
  hooks.useCurrentUser.mockReturnValue({ role });
  hooks.useLineupSettings.mockReturnValue({ data: rows, error: null, isPending: false, refetch: vi.fn() });
  hooks.useSetAppSetting.mockReturnValue({ mutate, isPending: false, error: null });
  render(<LineupSettings />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
});
afterEach(cleanup);

describe("LineupSettings (T-2309)", () => {
  it.each(["MANAGER", "BOSS"])("shows both settings to %s, with Save off until a change", (role) => {
    setup(role);
    expect(screen.getByText("Interview statuses the line-up counts")).toBeTruthy();
    expect(screen.getByText("Line-up keeps past days as they were")).toBeTruthy();
    for (const save of screen.getAllByRole("button", { name: "Save" })) expect((save as HTMLButtonElement).disabled).toBe(true);
  });

  it.each(["TL", "RECRUITER", "ACCOUNTS"])("shows nothing to %s and does not read the settings", (role) => {
    setup(role);
    expect(screen.queryByText("Line-up settings")).toBeNull();
    expect(hooks.useLineupSettings).toHaveBeenLastCalledWith(false);
  });

  it("saves a changed choice with its key", async () => {
    const user = setup("MANAGER");
    await user.click(screen.getByLabelText("Interview statuses the line-up counts"));
    await user.click(await screen.findByRole("option", { name: "Scheduled only" }));
    const enabled = (screen.getAllByRole("button", { name: "Save" }) as HTMLButtonElement[]).filter((b) => !b.disabled);
    expect(enabled).toHaveLength(1);
    await user.click(enabled[0]);
    expect(mutate).toHaveBeenCalledWith({ key: "interviews.lineupStatuses", value: "scheduledOnly" }, expect.anything());
  });
});
