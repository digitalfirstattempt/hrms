// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { RetentionSection } from "./retention-section";

const hooks = vi.hoisted(() => ({
  useRetentionPolicies: vi.fn(),
  useRetentionRuns: vi.fn(),
  useSetRetentionPolicy: vi.fn(),
  usePurgeExpired: vi.fn(),
}));
vi.mock("./retention-queries", () => hooks);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const policy = (dataClass: string, expired: number) => ({
  dataClass,
  days: 90,
  defaultDays: 90,
  minDays: 30,
  maxDays: 3650,
  expired,
  updatedAt: null,
  updatedByName: null,
  lastRun: null,
});
const purge = vi.fn();
const save = vi.fn();

function setup(expired: number) {
  hooks.useRetentionPolicies.mockReturnValue({ data: [policy("LOGIN_RECORDS", expired), policy("ENDED_SESSIONS", 0), policy("READ_NOTIFICATIONS", 0), policy("AUTOMATION_RUNS", 0), policy("WEBHOOK_DELIVERIES", 0), policy("VENDOR_ONBOARDING_DRAFTS", 0), policy("MIGRATION_OUTCOMES", 0)], error: null, isPending: false, refetch: vi.fn() });
  hooks.useRetentionRuns.mockReturnValue({ data: { items: [], total: 0, page: 1, pageSize: 20 }, error: null, isPending: false, refetch: vi.fn() });
  hooks.useSetRetentionPolicy.mockReturnValue({ mutate: save, isPending: false, error: null });
  hooks.usePurgeExpired.mockReturnValue({ mutate: purge, isPending: false });
  render(<RetentionSection />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  purge.mockReset();
  save.mockReset();
});
afterEach(cleanup);

describe("RetentionSection", () => {
  it("disables the delete button when nothing is past its keep time", () => {
    setup(0);
    expect((screen.getByRole("button", { name: /Delete expired data now/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("asks for a confirm that states the count, and deletes only after it", async () => {
    const user = setup(3);
    await user.click(screen.getByRole("button", { name: /Delete expired data now/ }));
    expect(screen.getByText(/3 rows are past their keep time/)).toBeTruthy();
    expect(purge).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Delete now" }));
    expect(purge).toHaveBeenCalledOnce();
  });

  it("saves a changed number of days for its class", async () => {
    const user = setup(0);
    const field = screen.getByLabelText(/Sign-in records: keep for/);
    await user.clear(field);
    await user.type(field, "120");
    await user.click(screen.getAllByRole("button", { name: "Save" })[0]);
    expect(save).toHaveBeenCalledWith({ dataClass: "LOGIN_RECORDS", days: 120 }, expect.anything());
  });
});
