// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PlatformAgencies } from "./platform-agencies";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null; reset: ReturnType<typeof vi.fn> };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null, reset: vi.fn() });

const hooks = vi.hoisted(() => ({ usePlatformSubscriptions: vi.fn(), usePlatformAccessStep: vi.fn(), usePlatformPeriodStep: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => hooks);
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast }));

let access: Mutation;
let period: Mutation;

const row = (over: Record<string, unknown> = {}) => ({
  agencyId: "a1",
  agencyName: "Deepa Staffing",
  planName: "Growth",
  status: "ACTIVE",
  currentPeriodEnd: "2026-12-10T18:30:00.000Z",
  access: "FULL",
  suspendedByPlatform: false,
  ...over,
});

function setup(rows: unknown[] = [row()], extra: Record<string, unknown> = {}) {
  access = mut();
  period = mut();
  hooks.usePlatformAccessStep.mockReturnValue(access);
  hooks.usePlatformPeriodStep.mockReturnValue(period);
  hooks.usePlatformSubscriptions.mockReturnValue({ data: { items: rows, total: rows.length, page: 1, pageSize: 10, ...extra }, error: null, refetch: vi.fn(), isFetching: false });
  render(<PlatformAgencies />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("PlatformAgencies list", () => {
  it("prints plan, status, period end in India time and the access state", () => {
    setup();
    const r = screen.getByRole("row", { name: /Deepa Staffing/ });
    expect(within(r).getByText(/Growth · /)).toBeTruthy();
    expect(within(r).getByText("11 Dec 2026")).toBeTruthy();
    expect(within(r).queryByText("by the platform")).toBeNull();
  });

  it("marks an agency the platform suspended and offers Reactivate but not Suspend", () => {
    setup([row({ access: "SUSPENDED", suspendedByPlatform: true })]);
    expect(screen.getByText("by the platform")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reactivate" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Suspend" })).toBeNull();
  });

  it("offers both Reactivate and Suspend for a restricted agency, neither for a full one's Reactivate", () => {
    setup([row({ access: "RESTRICTED" })]);
    expect(screen.getByRole("button", { name: "Reactivate" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Suspend" })).toBeTruthy();
    cleanup();
    setup([row({ access: "GRACE" })]);
    expect(screen.queryByRole("button", { name: "Reactivate" })).toBeNull();
  });

  it("offers Extend trial only on a trial and Free days only on an active plan", () => {
    setup([row({ status: "TRIALING" })]);
    expect(screen.getByRole("button", { name: "Extend trial" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Free days" })).toBeNull();
    cleanup();
    setup([row({ status: "ACTIVE" })]);
    expect(screen.getByRole("button", { name: "Free days" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Extend trial" })).toBeNull();
  });

  it("shows empty, loading and error states", async () => {
    setup([], { total: 0 });
    expect(screen.getByText("No agencies yet.")).toBeTruthy();
    cleanup();
    hooks.usePlatformSubscriptions.mockReturnValue({ data: undefined, error: null, refetch: vi.fn(), isFetching: true });
    hooks.usePlatformAccessStep.mockReturnValue(mut());
    hooks.usePlatformPeriodStep.mockReturnValue(mut());
    render(<PlatformAgencies />);
    expect(screen.queryByText("No agencies yet.")).toBeNull();
    cleanup();
    const refetch = vi.fn();
    hooks.usePlatformSubscriptions.mockReturnValue({ data: undefined, error: new ApiError(500, ["Agencies failed."]), refetch, isFetching: false });
    render(<PlatformAgencies />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("searches and goes back to page 1, and pages forward", async () => {
    const user = setup([row()], { total: 25 });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(hooks.usePlatformSubscriptions).toHaveBeenLastCalledWith(2, "");
    await user.type(screen.getByLabelText("Search agencies"), "deepa{Enter}");
    expect(hooks.usePlatformSubscriptions).toHaveBeenLastCalledWith(1, "deepa");
  });
});

describe("Suspend and reactivate", () => {
  it("suspends with a reason, toasts and closes", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Suspend" }));
    expect(screen.getByText("Suspend Deepa Staffing?")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Reason/), "Unpaid for 60 days");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Suspend" }));
    const call = access.mutate.mock.calls[0];
    expect(call[0]).toEqual({ agencyId: "a1", step: "suspend", text: "Unpaid for 60 days" });
    call[1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Agency suspended.");
    expect(access.reset).toHaveBeenCalled();
  });

  it("reactivates with an optional note", async () => {
    const user = setup([row({ access: "SUSPENDED", suspendedByPlatform: true })]);
    await user.click(screen.getByRole("button", { name: "Reactivate" }));
    expect(screen.getByText("Reactivate Deepa Staffing?")).toBeTruthy();
    expect((screen.getByLabelText(/Note/) as HTMLTextAreaElement).required).toBe(false);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reactivate" }));
    const call = access.mutate.mock.calls[0];
    expect(call[0]).toEqual({ agencyId: "a1", step: "reactivate", text: "" });
    call[1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Agency reactivated.");
  });

  it("closes on Back and clears the error", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Suspend" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(access.reset).toHaveBeenCalled();
  });

  // Bug (not asserted): the dialog's Form has no FormErrorNote, so a 403 or 409 sentence never shows (platform-agencies.tsx StepDialog).
  it("shows a Saving label while the request runs", async () => {
    const user = setup();
    access.isPending = true;
    await user.click(screen.getByRole("button", { name: "Suspend" }));
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("Extend trial and free days", () => {
  it("extends a trial by a number of days with an optional note", async () => {
    const user = setup([row({ status: "TRIALING" })]);
    await user.click(screen.getByRole("button", { name: "Extend trial" }));
    expect(screen.getByText("Extend the trial of Deepa Staffing")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Days/), "7");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Extend trial" }));
    const call = period.mutate.mock.calls[0];
    expect(call[0]).toEqual({ agencyId: "a1", step: "extend-trial", days: 7, text: "" });
    call[1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Trial extended.");
  });

  it("grants free days with a required reason", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Free days" }));
    expect(screen.getByText("Give Deepa Staffing free days")).toBeTruthy();
    expect((screen.getByLabelText(/^Reason/) as HTMLTextAreaElement).required).toBe(true);
    await user.type(screen.getByLabelText(/^Days/), "30");
    await user.type(screen.getByLabelText(/^Reason/), "Goodwill after outage");
    await user.click(screen.getByRole("button", { name: "Add free days" }));
    const call = period.mutate.mock.calls[0];
    expect(call[0]).toEqual({ agencyId: "a1", step: "grant-comp", days: 30, text: "Goodwill after outage" });
    call[1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Free days added.");
  });

  // Bug (not asserted): PeriodDialog's Form has no FormErrorNote either, so the API's refusal is invisible.
  it("closes on Back without calling the API", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Free days" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(period.mutate).not.toHaveBeenCalled();
    expect(period.reset).toHaveBeenCalled();
  });
});
