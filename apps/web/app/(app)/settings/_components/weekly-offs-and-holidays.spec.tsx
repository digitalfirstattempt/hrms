// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { HolidaysCard } from "./holidays-card";
import { WeeklyOffsCard } from "./weekly-offs-card";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: unknown };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const hooks = vi.hoisted(() => ({ useWeeklyOffs: vi.fn(), useSetWeeklyOffs: vi.fn(), useHolidays: vi.fn(), useAddHoliday: vi.fn(), useDeleteHoliday: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./leave-policy-queries", () => hooks);
vi.mock("sonner", () => ({ toast }));

let setOffs: Mutation;
let add: Mutation;
let remove: Mutation;

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-31T19:00:00.000Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("WeeklyOffsCard", () => {
  const offs = (over: Record<string, unknown> = {}) => ({ data: { days: [0], updatedAt: null, updatedBy: null, ...over }, error: null, isPending: false, refetch: vi.fn() });
  function setup(result: unknown = offs()) {
    setOffs = mut();
    hooks.useWeeklyOffs.mockReturnValue(result);
    hooks.useSetWeeklyOffs.mockReturnValue(setOffs);
    render(<WeeklyOffsCard />);
    return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  }

  it("lists the week Monday first with Sunday ticked by default, and says it was never changed", () => {
    setup();
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes.map((b) => b.parentElement?.textContent)).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
    expect((screen.getByRole("checkbox", { name: "Sunday" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText("Never changed. Sunday is off until you set it.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says who set it and when in India time", () => {
    setup(offs({ updatedAt: "2026-11-01T19:00:00.000Z", updatedBy: { name: "Deepa Owner" } }));
    expect(screen.getByText(/Set by Deepa Owner on 2 Nov 2026/)).toBeTruthy();
  });

  it("enables Save after a change and sends the chosen day numbers", async () => {
    const user = setup();
    await user.click(screen.getByRole("checkbox", { name: "Saturday" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    const call = setOffs.mutate.mock.calls[0];
    expect(call[0]).toEqual([0, 6]);
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Weekly offs saved.");
  });

  it("turns Save off again when the change is undone", async () => {
    const user = setup();
    await user.click(screen.getByRole("checkbox", { name: "Saturday" }));
    await user.click(screen.getByRole("checkbox", { name: "Saturday" }));
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("refuses to make all seven days off", async () => {
    const user = setup(offs({ days: [0, 1, 2, 3, 4, 5] }));
    await user.click(screen.getByRole("checkbox", { name: "Saturday" }));
    expect(screen.getByText("At least one day of the week must be a working day.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the API's sentence and a saving label", async () => {
    const user = setup();
    setOffs.error = new ApiError(400, ["Choose a working day."]);
    setOffs.isPending = true;
    await user.click(screen.getByRole("checkbox", { name: "Friday" }));
    expect(screen.getByText("Choose a working day.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
  });

  it("shows a skeleton while loading and a load error with retry", async () => {
    setup({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    expect(screen.queryByRole("checkbox")).toBeNull();
    cleanup();
    const refetch = vi.fn();
    const user = setup({ data: undefined, error: new ApiError(500, ["Offs failed."]), isPending: false, refetch });
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });
});

describe("HolidaysCard", () => {
  const holiday = (over: Record<string, unknown> = {}) => ({ id: "h1", date: "2026-11-08", name: "Diwali", ...over });
  const list = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, error: null, isPending: false, isFetching: false, refetch: vi.fn() });
  function setup(result: unknown = list([holiday()])) {
    add = mut();
    remove = mut();
    hooks.useHolidays.mockReturnValue(result);
    hooks.useAddHoliday.mockReturnValue(add);
    hooks.useDeleteHoliday.mockReturnValue(remove);
    render(<HolidaysCard />);
    return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  }

  it("starts on the current year in India time (1 Jan 2027 there) and lists holidays with their weekday", () => {
    setup();
    expect(hooks.useHolidays).toHaveBeenLastCalledWith({ year: 2027, page: 1, pageSize: 10 });
    expect((screen.getByLabelText("Year") as HTMLInputElement).value).toBe("2027");
    expect(screen.getByText("Diwali")).toBeTruthy();
    expect(screen.getByText(/Sun, 8 Nov, 2026/)).toBeTruthy();
  });

  // Quirk, not asserted: typing in the Year box cannot start from empty, because each partial value is out of range and the
  // controlled input snaps back (holidays-card.tsx, the Year onChange). The spinner and a pasted full value work.
  it("changes the year within 2000 to 2100 and ignores a value outside it", () => {
    setup();
    const year = screen.getByLabelText("Year");
    fireEvent.change(year, { target: { value: "2026" } });
    expect(hooks.useHolidays).toHaveBeenLastCalledWith({ year: 2026, page: 1, pageSize: 10 });
    fireEvent.change(year, { target: { value: "1999" } });
    expect(hooks.useHolidays).not.toHaveBeenLastCalledWith({ year: 1999, page: 1, pageSize: 10 });
    expect((year as HTMLInputElement).value).toBe("2026");
  });

  it("adds a holiday with a trimmed name, clears the form and stays on the year when it is the same", async () => {
    const user = setup();
    await user.type(screen.getByLabelText(/^Date/), "2027-01-26");
    await user.type(screen.getByLabelText(/^Name/), "  Republic Day  ");
    await user.click(screen.getByRole("button", { name: "Add holiday" }));
    const call = add.mutate.mock.calls[0];
    expect(call[0]).toEqual({ date: "2027-01-26", name: "Republic Day" });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Holiday added.");
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Year") as HTMLInputElement).value).toBe("2027");
  });

  it("jumps to the year of a holiday added in another year", async () => {
    const user = setup();
    await user.type(screen.getByLabelText(/^Date/), "2026-11-08");
    await user.type(screen.getByLabelText(/^Name/), "Diwali");
    await user.click(screen.getByRole("button", { name: "Add holiday" }));
    act(() => add.mutate.mock.calls[0][1].onSuccess());
    expect(hooks.useHolidays).toHaveBeenLastCalledWith({ year: 2026, page: 1, pageSize: 10 });
  });

  it("shows the API's duplicate-date sentence and a pending label", async () => {
    add = mut();
    add.error = new ApiError(409, ["There is already a holiday on that date."]);
    add.isPending = true;
    remove = mut();
    hooks.useHolidays.mockReturnValue(list([holiday()]));
    hooks.useAddHoliday.mockReturnValue(add);
    hooks.useDeleteHoliday.mockReturnValue(remove);
    render(<HolidaysCard />);
    expect(screen.getByText("There is already a holiday on that date.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Adding…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("asks before deleting, naming the date, then deletes and toasts", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Delete Diwali" }));
    expect(screen.getByText("Delete this holiday?")).toBeTruthy();
    expect(screen.getByText(/Diwali on Sun, 8 Nov, 2026 will count as a working day again/)).toBeTruthy();
    expect(remove.mutate).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete holiday" }));
    expect(remove.mutate.mock.calls[0][0]).toBe("h1");
    act(() => remove.mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Holiday deleted.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("toasts the error message and closes the confirm when deleting fails", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Delete Diwali" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete holiday" }));
    act(() => remove.mutate.mock.calls[0][1].onError(new ApiError(404, ["Holiday not found."])));
    expect(toast.error).toHaveBeenCalledWith("Holiday not found.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the empty state for the year, a skeleton, and a load error with retry", async () => {
    setup(list([], { total: 0 }));
    expect(screen.getByText("No holidays in 2027")).toBeTruthy();
    cleanup();
    setup({ data: undefined, error: null, isPending: true, isFetching: true, refetch: vi.fn() });
    expect(screen.queryByRole("table")).toBeNull();
    cleanup();
    const refetch = vi.fn();
    const user = setup({ data: undefined, error: new ApiError(500, ["Holidays failed."]), isPending: false, isFetching: false, refetch });
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("pages the holidays", async () => {
    const user = setup(list([holiday()], { total: 25 }));
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(hooks.useHolidays).toHaveBeenLastCalledWith({ year: 2027, page: 2, pageSize: 10 });
  });
});
