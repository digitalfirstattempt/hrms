// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PlatformPlans } from "./platform-plans";

const hooks = vi.hoisted(() => ({ usePlatformPlans: vi.fn(), usePlatformPlanChanges: vi.fn(), useSavePlatformPlan: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => hooks);
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast }));

const save = { mutate: vi.fn(), isPending: false, error: null as Error | null };

const plan = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  code: "GROWTH",
  name: "Growth",
  description: "More seats.",
  monthlyPaise: 300000,
  yearlyPaise: 3000000,
  maxSeats: 25,
  maxBranches: null,
  maxStorageMb: 5000,
  maxAiCalls: 0,
  maxApiCalls: 1000000,
  active: true,
  ...over,
});

function setup(items: unknown[] = [plan()], changes: unknown = { items: [], total: 0, page: 1, pageSize: 10 }) {
  hooks.usePlatformPlans.mockReturnValue({ data: { items }, error: null, refetch: vi.fn() });
  hooks.usePlatformPlanChanges.mockReturnValue({ data: changes });
  hooks.useSavePlatformPlan.mockReturnValue(save);
  render(<PlatformPlans />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  save.isPending = false;
  save.error = null;
});
afterEach(cleanup);

describe("PlatformPlans list", () => {
  it("prints prices in INR, limits with No limit for null, and whether the plan is offered", () => {
    setup([plan(), plan({ id: "p2", code: "OLD", name: "Legacy", active: false })]);
    const r = screen.getByRole("row", { name: /Growth/ });
    expect(within(r).getByText("₹3,000")).toBeTruthy();
    expect(within(r).getByText("₹30,000")).toBeTruthy();
    expect(within(r).getByText(/Seats: 25 · Branches: No limit · Storage \(MB\): 5,000 · AI calls a month: 0 · API calls a month: 10,00,000/)).toBeTruthy();
    expect(within(r).getByText("Yes")).toBeTruthy();
    expect(within(screen.getByRole("row", { name: /Legacy/ })).getByText("Switched off")).toBeTruthy();
  });

  it("shows a skeleton while loading and a load error with retry", async () => {
    hooks.usePlatformPlans.mockReturnValue({ data: undefined, error: null, refetch: vi.fn() });
    hooks.usePlatformPlanChanges.mockReturnValue({ data: undefined });
    hooks.useSavePlatformPlan.mockReturnValue(save);
    const { unmount } = render(<PlatformPlans />);
    expect(screen.queryByRole("table")).toBeNull();
    unmount();
    const refetch = vi.fn();
    hooks.usePlatformPlans.mockReturnValue({ data: undefined, error: new ApiError(500, ["Plans failed."]), refetch });
    render(<PlatformPlans />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });
});

describe("Plan changes log", () => {
  const change = (over: Record<string, unknown>) => ({ id: "c1", planCode: "GROWTH", action: "UPDATED", changedBy: { name: "Deepa Owner" }, createdAt: "2026-11-01T19:00:00.000Z", fromValue: { monthlyPaise: 200000 }, toValue: { monthlyPaise: 300000, maxSeats: null }, ...over });

  it("words created and changed entries, with what moved from and to, in India time", () => {
    setup([plan()], { items: [change({}), change({ id: "c2", action: "CREATED", toValue: {}, fromValue: null })], total: 2, page: 1, pageSize: 10 });
    expect(screen.getByText("Plan changes")).toBeTruthy();
    expect(screen.getByText(/monthlyPaise: 200000 to 300000 · maxSeats: none to none/)).toBeTruthy();
    expect(screen.getByText(/created by Deepa Owner/)).toBeTruthy();
    expect(screen.getByText(/changed by Deepa Owner/)).toBeTruthy();
    expect(screen.getAllByText(/2 Nov 2026/).length).toBeGreaterThan(0);
  });

  it("shows nothing when there are no changes", () => {
    setup();
    expect(screen.queryByText("Plan changes")).toBeNull();
  });

  it("pages the log", async () => {
    const user = setup([plan()], { items: [change({})], total: 25, page: 1, pageSize: 10 });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(hooks.usePlatformPlanChanges).toHaveBeenLastCalledWith(2);
  });
});

describe("Plan sheet", () => {
  it("adds a plan: uppercases the code, sends prices in paise and blank limits as null", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Add plan" }));
    expect(screen.getByText("A new plan is offered to agencies at once unless you switch it off.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Code/), "pro_plus");
    await user.type(screen.getByLabelText(/^Name/), "Pro Plus");
    await user.type(screen.getByLabelText(/^Description/), "Everything.");
    await user.type(screen.getByLabelText(/Monthly price/), "4999.50");
    await user.type(screen.getByLabelText(/Yearly price/), "49990");
    await user.type(screen.getByLabelText("Seats"), "50");
    await user.click(screen.getByRole("button", { name: "Save plan" }));
    const call = save.mutate.mock.calls[0];
    expect(call[0]).toEqual({
      create: { name: "Pro Plus", description: "Everything.", monthlyPaise: 499950, yearlyPaise: 4999000, active: true, maxSeats: 50, maxBranches: null, maxStorageMb: null, maxAiCalls: null, maxApiCalls: null, code: "PRO_PLUS" },
    });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Plan added.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("refuses a price that is not a number and names the field", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Add plan" }));
    await user.type(screen.getByLabelText(/^Code/), "X");
    await user.type(screen.getByLabelText(/^Name/), "X");
    await user.type(screen.getByLabelText(/^Description/), "X");
    await user.type(screen.getByLabelText(/Monthly price/), "abc");
    await user.type(screen.getByLabelText(/Yearly price/), "xyz");
    await user.click(screen.getByRole("button", { name: "Save plan" }));
    expect(screen.getByText("Enter the monthly price in rupees.")).toBeTruthy();
    expect(screen.getByText("Enter the yearly price in rupees.")).toBeTruthy();
    expect(save.mutate).not.toHaveBeenCalled();
  });

  it("edits a plan: no code field, values prefilled in rupees, update sent by id", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Edit Growth" }));
    expect(screen.getByText("Agencies already on this plan pay the new price from their next renewal. Each change is logged.")).toBeTruthy();
    expect(screen.queryByLabelText(/^Code/)).toBeNull();
    expect((screen.getByLabelText(/Monthly price/) as HTMLInputElement).value).toBe("3000");
    expect((screen.getByLabelText("Seats") as HTMLInputElement).value).toBe("25");
    expect((screen.getByLabelText("Branches") as HTMLInputElement).value).toBe("");
    await user.click(screen.getByRole("checkbox", { name: "Offered to agencies" }));
    await user.click(screen.getByRole("button", { name: "Save plan" }));
    const call = save.mutate.mock.calls[0];
    expect(call[0]).toMatchObject({ id: "p1", update: { name: "Growth", monthlyPaise: 300000, yearlyPaise: 3000000, active: false, maxSeats: 25, maxBranches: null, maxAiCalls: 0 } });
    call[1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Plan saved.");
  });

  it("cancels without saving, and shows the API's sentence and a saving label", async () => {
    const user = setup();
    save.error = new ApiError(409, ["That code is taken."]);
    save.isPending = true;
    await user.click(screen.getByRole("button", { name: "Add plan" }));
    expect(screen.getByText("That code is taken.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(save.mutate).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
