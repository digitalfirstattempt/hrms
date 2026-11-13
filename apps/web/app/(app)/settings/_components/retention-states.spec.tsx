// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { RetentionSection } from "./retention-section";

const hooks = vi.hoisted(() => ({ useRetentionPolicies: vi.fn(), useRetentionRuns: vi.fn(), useSetRetentionPolicy: vi.fn(), usePurgeExpired: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./retention-queries", () => hooks);
vi.mock("sonner", () => ({ toast }));

const save = { mutate: vi.fn(), isPending: false, error: null as Error | null };
const purge = { mutate: vi.fn(), isPending: false };

const policy = (over: Record<string, unknown> = {}) => ({ dataClass: "LOGIN_RECORDS", days: 90, defaultDays: 90, minDays: 30, maxDays: 3650, expired: 0, updatedAt: null, updatedByName: null, lastRun: null, ...over });
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, error: null, isPending: false, refetch: vi.fn() });
const runRow = (over: Record<string, unknown> = {}) => ({ id: "n1", dataClass: "LOGIN_RECORDS", deleted: 4, days: 90, trigger: "AUTO", ranByName: null, createdAt: "2026-11-01T19:00:00.000Z", ...over });

function setup(policies: unknown = { data: [policy()], error: null, isPending: false, refetch: vi.fn() }, runs: unknown = page([])) {
  hooks.useRetentionPolicies.mockReturnValue(policies);
  hooks.useRetentionRuns.mockReturnValue(runs);
  hooks.useSetRetentionPolicy.mockReturnValue(save);
  hooks.usePurgeExpired.mockReturnValue(purge);
  render(<RetentionSection />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  save.isPending = false;
  save.error = null;
  purge.isPending = false;
});
afterEach(cleanup);

describe("policies", () => {
  it("shows a skeleton and a load error with retry", async () => {
    setup({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    expect((screen.getByRole("button", { name: /Delete expired data now/ }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    const refetch = vi.fn();
    const user = setup({ data: undefined, error: new ApiError(500, ["Policies failed."]), isPending: false, refetch });
    await user.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
  });

  it("says who set the keep time and when in India time, and the last run", () => {
    setup({ data: [policy({ updatedAt: "2026-11-01T19:00:00.000Z", updatedByName: "Deepa Owner", lastRun: { deleted: 1, at: "2026-11-02T19:00:00.000Z" } })], error: null, isPending: false, refetch: vi.fn() });
    expect(screen.getByText(/Set by Deepa Owner on 2 Nov 2026/)).toBeTruthy();
    expect(screen.getByText(/Last run: 1 row deleted, 3 Nov 2026/)).toBeTruthy();
  });

  it("says never changed and leaves the last run out when there is none", () => {
    setup();
    expect(screen.getByText(/Never changed\. Default: 90 days/)).toBeTruthy();
    expect(screen.queryByText(/Last run/)).toBeNull();
  });

  it("asks for a whole number of days and keeps Save off", async () => {
    const user = setup();
    const field = screen.getByLabelText(/Sign-in records: keep for/);
    await user.clear(field);
    expect(screen.getByText("Enter a whole number of days.")).toBeTruthy();
    await user.type(field, "12.5");
    expect(screen.getByText("Enter a whole number of days.")).toBeTruthy();
    expect((screen.getAllByRole("button", { name: "Save" })[0] as HTMLButtonElement).disabled).toBe(true);
  });

  it("toasts the days after a save, and shows the API's range sentence by the field and a Saving label", async () => {
    const user = setup();
    const field = screen.getByLabelText(/Sign-in records: keep for/);
    await user.clear(field);
    await user.type(field, "120");
    await user.click(screen.getAllByRole("button", { name: "Save" })[0]);
    act(() => save.mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Sign-in records will be kept for 120 days.");
    cleanup();
    save.error = new ApiError(400, ["Keep between 30 and 3650 days."], undefined, { days: ["Keep between 30 and 3650 days."] });
    save.isPending = true;
    setup();
    expect(screen.getByText("Keep between 30 and 3650 days.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
  });
});

describe("delete expired data", () => {
  it("states the count in the confirm, singular and plural, and deletes after it", async () => {
    const user = setup({ data: [policy({ expired: 1 })], error: null, isPending: false, refetch: vi.fn() });
    await user.click(screen.getByRole("button", { name: /Delete expired data now/ }));
    expect(screen.getByText(/1 row is past its keep time/)).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete now" }));
    act(() => purge.mutate.mock.calls[0][1].onSuccess([{ dataClass: "LOGIN_RECORDS", deleted: 1 }]));
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("1"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says nothing was past its keep time when the purge deleted nothing", async () => {
    const user = setup({ data: [policy({ expired: 2 })], error: null, isPending: false, refetch: vi.fn() });
    await user.click(screen.getByRole("button", { name: /Delete expired data now/ }));
    expect(screen.getByText(/2 rows are past their keep time/)).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete now" }));
    act(() => purge.mutate.mock.calls[0][1].onSuccess([]));
    expect(toast.success).toHaveBeenCalledWith("Nothing was past its keep time.");
  });

  it("toasts the API's refusal and closes the confirm", async () => {
    const user = setup({ data: [policy({ expired: 2 })], error: null, isPending: false, refetch: vi.fn() });
    await user.click(screen.getByRole("button", { name: /Delete expired data now/ }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete now" }));
    act(() => purge.mutate.mock.calls[0][1].onError(new ApiError(403, ["Owner only."])));
    expect(toast.error).toHaveBeenCalledWith("Owner only.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("deletion history", () => {
  it("prints each run with how many were deleted, who or what ran it and when", () => {
    setup(undefined, page([runRow(), runRow({ id: "n2", trigger: "MANUAL", ranByName: "Deepa Owner", deleted: 1 })]));
    expect(screen.getAllByText(/older than 90 days/, { selector: "p" })).toHaveLength(2);
    expect(screen.getByText(/Automatic · 2 Nov 2026/)).toBeTruthy();
    expect(screen.getByText(/Owner: Deepa Owner · 2 Nov 2026/)).toBeTruthy();
  });

  it("shows empty, loading and error states and pages", async () => {
    setup();
    expect(screen.getByText("Nothing deleted yet")).toBeTruthy();
    cleanup();
    setup(undefined, { data: undefined, error: null, isPending: true, refetch: vi.fn() });
    cleanup();
    const refetch = vi.fn();
    const user = setup(undefined, { data: undefined, error: new ApiError(500, ["History failed."]), isPending: false, refetch });
    await user.click(screen.getAllByRole("button", { name: /Try again/ }).at(-1) as HTMLElement);
    expect(refetch).toHaveBeenCalled();
    cleanup();
    const paged = setup(undefined, page([runRow()], { total: 25 }));
    await paged.click(screen.getByRole("button", { name: /Next/ }));
    expect(hooks.useRetentionRuns).toHaveBeenLastCalledWith(2, expect.any(Number));
  });
});
