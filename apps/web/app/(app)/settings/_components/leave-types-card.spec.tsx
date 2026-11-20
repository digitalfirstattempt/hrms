// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { allowanceText, LeaveTypesCard } from "./leave-types-card";

vi.mock("@/lib/pipeline-config", async () => {
  const { STAGE_LABEL } = await import("@fa/shared");
  return { useStageName: () => (stage: keyof typeof STAGE_LABEL) => STAGE_LABEL[stage] };
});

const hooks = vi.hoisted(() => ({ useLeaveTypes: vi.fn(), useSaveLeaveType: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./leave-policy-queries", () => hooks);
vi.mock("sonner", () => ({ toast }));

const type = (over: Record<string, unknown> = {}) => ({
  id: "t1",
  name: "Casual leave",
  paid: true,
  yearlyAllowanceDays: 12,
  carryForwardDays: 0,
  prorateFirstYear: false,
  appliesToEmployeeTypes: [] as string[],
  compOff: false,
  active: true,
  ...over,
});

const mutate = vi.fn();

function setup(items = [type()]) {
  hooks.useLeaveTypes.mockReturnValue({ data: { items, total: items.length, page: 1, pageSize: 10 }, error: null, isPending: false, isFetching: false, refetch: vi.fn() });
  hooks.useSaveLeaveType.mockReturnValue({ mutate, isPending: false, error: null });
  render(<LeaveTypesCard />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  mutate.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});
afterEach(cleanup);

describe("allowanceText", () => {
  it("says no limit without an allowance, whatever else is set", () => {
    expect(allowanceText({ yearlyAllowanceDays: null, carryForwardDays: 0, prorateFirstYear: false })).toBe("No limit");
  });
  it("shows the allowance alone when there are no extra rules", () => {
    expect(allowanceText({ yearlyAllowanceDays: 12, carryForwardDays: 0, prorateFirstYear: false })).toBe("12");
  });
  it("adds carry-forward, pro-rating, or both", () => {
    expect(allowanceText({ yearlyAllowanceDays: 12, carryForwardDays: 5, prorateFirstYear: false })).toBe("12 (carry up to 5)");
    expect(allowanceText({ yearlyAllowanceDays: 12, carryForwardDays: 0, prorateFirstYear: true })).toBe("12 (pro-rated first year)");
    expect(allowanceText({ yearlyAllowanceDays: 12, carryForwardDays: 5, prorateFirstYear: true })).toBe("12 (carry up to 5, pro-rated first year)");
  });
});

describe("LeaveTypesCard table", () => {
  it("shows the rules and who a type is for", () => {
    setup([
      type({ carryForwardDays: 5, prorateFirstYear: true, appliesToEmployeeTypes: ["INTERN"] }),
      type({ id: "t2", name: "Study leave", yearlyAllowanceDays: null, appliesToEmployeeTypes: ["FULL_TIME", "INTERN"] }),
      type({ id: "t3", name: "Old", active: false }),
    ]);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0].textContent).toContain("12 (carry up to 5, pro-rated first year)");
    expect(rows[0].textContent).toContain("Intern");
    expect(rows[1].textContent).toContain("No limit");
    expect(rows[1].textContent).toContain("Full time, Intern");
    expect(rows[2].textContent).toContain("Everyone");
    expect(rows[2].textContent).toContain("Retired");
  });

  it("retires and restores with a one-field edit", async () => {
    const user = setup([type(), type({ id: "t3", name: "Old", active: false })]);
    await user.click(screen.getByRole("button", { name: "Retire Casual leave" }));
    expect(mutate.mock.calls[0][0]).toEqual({ id: "t1", body: { active: false } });
    await user.click(screen.getByRole("button", { name: "Restore Old" }));
    expect(mutate.mock.calls[1][0]).toEqual({ id: "t3", body: { active: true } });
  });

  it("shows the load error and the empty state", () => {
    hooks.useLeaveTypes.mockReturnValue({ data: undefined, error: new ApiError(500, ["Could not load."]), isPending: false, isFetching: false, refetch: vi.fn() });
    hooks.useSaveLeaveType.mockReturnValue({ mutate, isPending: false, error: null });
    render(<LeaveTypesCard />);
    expect(screen.getByText("Could not load.")).toBeTruthy();
    cleanup();
    setup([]);
    expect(screen.getByText("No leave types")).toBeTruthy();
  });
});

describe("leave type sheet", () => {
  const dialog = () => within(screen.getByRole("dialog"));
  const carry = () => dialog().getByLabelText("Carry forward (days)") as HTMLInputElement;
  const prorate = () => dialog().getByRole("checkbox", { name: /Pro-rate the first year/ }) as HTMLInputElement;
  const allowance = () => dialog().getByLabelText("Days a year") as HTMLInputElement;

  async function openNew(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "Add leave type" }));
    await user.type(dialog().getByLabelText(/Name/), "Casual leave");
  }

  async function chooseUnpaid(user: ReturnType<typeof userEvent.setup>) {
    await user.click(dialog().getByRole("combobox", { name: "Pay" }));
    await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: "Unpaid" }));
  }

  it("keeps carry-forward and pro-rating off until there is an allowance", async () => {
    const user = setup();
    await openNew(user);
    expect(carry().disabled).toBe(true);
    expect(prorate().disabled).toBe(true);
    await user.type(allowance(), "12");
    expect(carry().disabled).toBe(false);
    expect(prorate().disabled).toBe(false);
    // clearing the allowance takes them back off and empties them
    await user.type(carry(), "5");
    await user.click(prorate());
    await user.clear(allowance());
    expect(carry().disabled).toBe(true);
    expect(carry().value).toBe("");
    expect(prorate().disabled).toBe(true);
    expect(prorate().checked).toBe(false);
  });

  it("sends the capped payload: allowance, carry-forward, pro-rating and employee types", async () => {
    const user = setup();
    await openNew(user);
    await user.type(allowance(), "12");
    await user.type(carry(), "5");
    await user.click(prorate());
    await user.click(dialog().getByRole("checkbox", { name: "Intern" }));
    await user.click(dialog().getByRole("button", { name: "Save" }));
    expect(mutate.mock.calls[0][0]).toEqual({
      id: null,
      body: { name: "Casual leave", paid: true, yearlyAllowanceDays: 12, carryForwardDays: 5, prorateFirstYear: true, appliesToEmployeeTypes: ["INTERN"], compOff: false },
    });
  });

  it("sends no carry-forward and no pro-rating for a type with no allowance", async () => {
    const user = setup();
    await openNew(user);
    await user.click(dialog().getByRole("button", { name: "Save" }));
    expect(mutate.mock.calls[0][0].body).toEqual({ name: "Casual leave", paid: true, yearlyAllowanceDays: null, carryForwardDays: 0, prorateFirstYear: false, appliesToEmployeeTypes: [], compOff: false });
  });

  it("sends a comp-off type with no allowance of its own (T-2190)", async () => {
    const user = setup();
    await openNew(user);
    await user.type(allowance(), "12");
    await user.click(dialog().getByRole("checkbox", { name: /Comp-off leave/ }));
    expect(allowance().disabled).toBe(true);
    await user.click(dialog().getByRole("button", { name: "Save" }));
    expect(mutate.mock.calls[0][0].body).toEqual({ name: "Casual leave", paid: true, yearlyAllowanceDays: null, carryForwardDays: 0, prorateFirstYear: false, appliesToEmployeeTypes: [], compOff: true });
  });

  it("turns everything off when the type becomes unpaid, and sends it as unpaid with no extras", async () => {
    const user = setup();
    await openNew(user);
    await user.type(allowance(), "12");
    await user.type(carry(), "5");
    await user.click(prorate());
    await chooseUnpaid(user);
    expect(allowance().value).toBe("");
    expect(allowance().disabled).toBe(true);
    expect(carry().disabled).toBe(true);
    expect(carry().value).toBe("");
    expect(prorate().disabled).toBe(true);
    expect(prorate().checked).toBe(false);
    await user.click(dialog().getByRole("button", { name: "Save" }));
    expect(mutate.mock.calls[0][0].body).toMatchObject({ paid: false, yearlyAllowanceDays: null, carryForwardDays: 0, prorateFirstYear: false });
  });

  it("opens an existing type with its values and sends the edit", async () => {
    const user = setup([type({ carryForwardDays: 4, prorateFirstYear: true, appliesToEmployeeTypes: ["FULL_TIME"] })]);
    await user.click(screen.getByRole("button", { name: "Edit Casual leave" }));
    expect(allowance().value).toBe("12");
    expect(carry().value).toBe("4");
    expect(prorate().checked).toBe(true);
    expect((dialog().getByRole("checkbox", { name: "Full time" }) as HTMLInputElement).checked).toBe(true);
    expect((dialog().getByRole("checkbox", { name: "Intern" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.change(carry(), { target: { value: "" } });
    await user.click(prorate());
    await user.click(dialog().getByRole("button", { name: "Save" }));
    expect(mutate.mock.calls[0][0]).toEqual({
      id: "t1",
      body: { name: "Casual leave", paid: true, yearlyAllowanceDays: 12, carryForwardDays: 0, prorateFirstYear: false, appliesToEmployeeTypes: ["FULL_TIME"], compOff: false },
    });
  });

  it("closes and says so after a save, and closes on Cancel without saving", async () => {
    const user = setup();
    await openNew(user);
    mutate.mockImplementation((_vars: unknown, options: { onSuccess: () => void }) => options.onSuccess());
    await user.click(dialog().getByRole("button", { name: "Save" }));
    expect(toast.success).toHaveBeenCalledWith("Casual leave saved.");
    expect(screen.queryByRole("dialog")).toBeNull();
    mutate.mockReset();
    await user.click(screen.getByRole("button", { name: "Add leave type" }));
    await user.click(dialog().getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
  });
});

describe("LeaveTypesCard actions", () => {
  it("says what happened after retiring, restoring, and when it fails", async () => {
    const user = setup([type(), type({ id: "t3", name: "Old", active: false })]);
    mutate.mockImplementation((_vars: unknown, options: { onSuccess: () => void; onError: (e: Error) => void }) => options.onSuccess());
    await user.click(screen.getByRole("button", { name: "Retire Casual leave" }));
    expect(toast.success).toHaveBeenLastCalledWith("Casual leave retired.");
    await user.click(screen.getByRole("button", { name: "Restore Old" }));
    expect(toast.success).toHaveBeenLastCalledWith("Old back in use.");
    mutate.mockImplementation((_vars: unknown, options: { onSuccess: () => void; onError: (e: Error) => void }) => options.onError(new Error("Nope.")));
    await user.click(screen.getByRole("button", { name: "Retire Casual leave" }));
    expect(toast.error).toHaveBeenCalledWith("Nope.");
  });

  it("pages the list", async () => {
    hooks.useLeaveTypes.mockImplementation((page: number, pageSize: number) => ({ data: { items: [type()], total: 25, page, pageSize }, error: null, isPending: false, isFetching: false, refetch: vi.fn() }));
    hooks.useSaveLeaveType.mockReturnValue({ mutate, isPending: false, error: null });
    const user = userEvent.setup();
    render(<LeaveTypesCard />);
    expect(hooks.useLeaveTypes).toHaveBeenLastCalledWith(1, 10);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(hooks.useLeaveTypes).toHaveBeenLastCalledWith(2, 10);
  });

  it("shows a placeholder while loading", () => {
    hooks.useLeaveTypes.mockReturnValue({ data: undefined, error: null, isPending: true, isFetching: true, refetch: vi.fn() });
    hooks.useSaveLeaveType.mockReturnValue({ mutate, isPending: false, error: null });
    const { container } = render(<LeaveTypesCard />);
    expect(container.querySelector('[data-slot="skeleton"]')).toBeTruthy();
  });
});
