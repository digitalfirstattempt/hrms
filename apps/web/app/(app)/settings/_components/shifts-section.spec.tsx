// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ShiftsSection } from "./shifts-section";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: unknown };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const hooks = vi.hoisted(() => ({ useShifts: vi.fn(), useCreateShift: vi.fn(), useUpdateShift: vi.fn(), useArchiveShift: vi.fn(), useAssignShift: vi.fn(), useEmployees: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./shift-queries", () => hooks);
vi.mock("@/app/(app)/employees/_components/queries", () => ({ useEmployees: hooks.useEmployees }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("sonner", () => ({ toast }));

let create: Mutation;
let update: Mutation;
let archive: Mutation;
let assign: Mutation;

const shift = (over: Record<string, unknown> = {}) => ({ id: "s1", name: "Morning", shiftStart: "09:30", shiftEnd: "18:30", ...over });
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, error: null, isPending: false, refetch: vi.fn() });
const people = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, error: null, isPending: false, refetch: vi.fn() });
const deepa = { id: "u1", name: "Deepa Recruiter", shiftStart: "10:00", shiftEnd: "19:00" };
const deepa2 = { id: "u2", name: "Deepa TL", shiftStart: null, shiftEnd: null };

function setup(list: unknown = page([shift()]), staff: unknown = people([deepa, deepa2])) {
  create = mut();
  update = mut();
  archive = mut();
  assign = mut();
  hooks.useShifts.mockReturnValue(list);
  hooks.useCreateShift.mockReturnValue(create);
  hooks.useUpdateShift.mockReturnValue(update);
  hooks.useArchiveShift.mockReturnValue(archive);
  hooks.useAssignShift.mockReturnValue(assign);
  hooks.useEmployees.mockReturnValue(staff);
  render(<ShiftsSection />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("shift list", () => {
  it("prints each shift's times in India time", () => {
    setup();
    expect(screen.getByText("09:30 to 18:30 India time")).toBeTruthy();
  });

  it("disables Add at the maximum, and shows empty, loading and error states", async () => {
    setup(page([shift()], { total: 50 }));
    const add = screen.getByRole("button", { name: /Add shift/ }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(add.title).toBe("At most 50 shifts");
    cleanup();
    setup(page([], { total: 0 }));
    expect(screen.getByText("No named shifts")).toBeTruthy();
    cleanup();
    setup({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    expect(document.querySelector("[aria-busy=true]")).toBeTruthy();
    cleanup();
    const refetch = vi.fn();
    const user = setup({ data: undefined, error: new ApiError(500, ["Shifts failed."]), isPending: false, refetch });
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("pages the list", async () => {
    const user = setup(page([shift()], { total: 25 }));
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(hooks.useShifts).toHaveBeenLastCalledWith(2, expect.any(Number));
  });

  it("archives after a confirm, toasting the name or the API's refusal", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Archive Morning" }));
    expect(screen.getByText(/People who already have these times keep them/)).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Archive" }));
    expect(archive.mutate.mock.calls[0][0]).toBe("s1");
    act(() => archive.mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Morning archived.");
    archive.mutate.mock.calls[0][1].onError(new ApiError(409, ["In use."]));
    expect(toast.error).toHaveBeenCalledWith("In use.");
  });
});

describe("shift dialog", () => {
  it("adds a shift with the default 09:30 to 18:30 and a trimmed name", async () => {
    const user = setup(page([]));
    await user.click(screen.getByRole("button", { name: /Add shift/ }));
    expect((screen.getByLabelText(/^Starts/) as HTMLInputElement).value).toBe("09:30");
    expect((screen.getByLabelText(/^Ends/) as HTMLInputElement).value).toBe("18:30");
    await user.type(screen.getByLabelText(/^Name/), "  Morning  ");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const call = create.mutate.mock.calls[0];
    expect(call[0]).toEqual({ name: "Morning", shiftStart: "09:30", shiftEnd: "18:30" });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Shift added.");
  });

  it("requires a name and refuses equal start and end", async () => {
    const user = setup(page([]));
    await user.click(screen.getByRole("button", { name: /Add shift/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Enter a name.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Name/), "Night");
    fireTime(screen.getByLabelText(/^Ends/) as HTMLInputElement, "09:30");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("A shift can't start and end at the same time.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("asks for the times when they are cleared", async () => {
    const user = setup(page([]));
    await user.click(screen.getByRole("button", { name: /Add shift/ }));
    await user.type(screen.getByLabelText(/^Name/), "Night");
    fireTime(screen.getByLabelText(/^Starts/) as HTMLInputElement, "");
    fireTime(screen.getByLabelText(/^Ends/) as HTMLInputElement, "");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Enter the start time.")).toBeTruthy();
    expect(screen.getByText("Enter the end time.")).toBeTruthy();
  });

  it("accepts an overnight shift (end before start)", async () => {
    const user = setup(page([]));
    await user.click(screen.getByRole("button", { name: /Add shift/ }));
    await user.type(screen.getByLabelText(/^Name/), "Night");
    fireTime(screen.getByLabelText(/^Starts/) as HTMLInputElement, "22:00");
    fireTime(screen.getByLabelText(/^Ends/) as HTMLInputElement, "06:00");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(create.mutate.mock.calls[0][0]).toEqual({ name: "Night", shiftStart: "22:00", shiftEnd: "06:00" });
  });

  it("edits by id, prefilled, and shows the API's sentence while saving", async () => {
    const user = setup();
    update.error = new ApiError(409, ["Name already used."]);
    update.isPending = true;
    await user.click(screen.getByRole("button", { name: "Edit Morning" }));
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Morning");
    expect(screen.getByText("Name already used.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("saves an edit under its id and toasts Shift saved", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Edit Morning" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    const call = update.mutate.mock.calls[0];
    expect(call[0]).toEqual({ id: "s1", body: { name: "Morning", shiftStart: "09:30", shiftEnd: "18:30" } });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Shift saved.");
  });
});

describe("give a shift to people", () => {
  it("shows each person's current shift or No shift, and Give shift stays off until someone is chosen", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Give Morning to people" }));
    expect(screen.getByText(/09:30 to 18:30, India time/)).toBeTruthy();
    expect(screen.getByText("Now 10:00 to 19:00")).toBeTruthy();
    expect(screen.getByText("No shift")).toBeTruthy();
    expect(screen.getByText("Choose at least one person.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Give shift" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("sends the chosen ids, counts the choice, and toasts in singular and plural", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Give Morning to people" }));
    await user.click(screen.getByRole("checkbox", { name: /Deepa Recruiter/ }));
    expect(screen.getByText("1 chosen.")).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: /Deepa TL/ }));
    await user.click(screen.getByRole("checkbox", { name: /Deepa TL/ }));
    await user.click(screen.getByRole("button", { name: "Give shift" }));
    const call = assign.mutate.mock.calls[0];
    expect(call[0]).toEqual({ id: "s1", userIds: ["u1"] });
    act(() => call[1].onSuccess({ assigned: 1 }));
    expect(toast.success).toHaveBeenCalledWith("Morning given to 1 person.");
    act(() => call[1].onSuccess({ assigned: 3 }));
    expect(toast.success).toHaveBeenCalledWith("Morning given to 3 people.");
  });

  it("toasts the API's refusal, and Cancel closes", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Give Morning to people" }));
    await user.click(screen.getByRole("checkbox", { name: /Deepa Recruiter/ }));
    await user.click(screen.getByRole("button", { name: "Give shift" }));
    assign.mutate.mock.calls[0][1].onError(new ApiError(400, ["Someone is archived."]));
    expect(toast.error).toHaveBeenCalledWith("Someone is archived.");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the choice across a page change, and pages the directory", async () => {
    const user = setup(page([shift()]), people([deepa], { total: 25 }));
    await user.click(screen.getByRole("button", { name: "Give Morning to people" }));
    await user.click(screen.getByRole("checkbox", { name: /Deepa Recruiter/ }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Next/ }));
    expect(hooks.useEmployees).toHaveBeenLastCalledWith({ page: 2, pageSize: 10 });
    expect(screen.getByText("1 chosen.")).toBeTruthy();
  });

  it("warns and blocks when more than the limit is chosen", async () => {
    const many = Array.from({ length: 201 }, (_, i) => ({ id: `p${i}`, name: `Deepa ${i}`, shiftStart: null, shiftEnd: null }));
    const user = setup(page([shift()]), people(many));
    await user.click(screen.getByRole("button", { name: "Give Morning to people" }));
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    expect(screen.getByText(/At most \d+ at a time\./)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Give shift" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows a loading placeholder and a load error with retry", async () => {
    const refetch = vi.fn();
    const user = setup(page([shift()]), { data: undefined, error: new ApiError(500, ["Directory failed."]), isPending: false, refetch });
    await user.click(screen.getByRole("button", { name: "Give Morning to people" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
    cleanup();
    const loading = setup(page([shift()]), { data: undefined, error: null, isPending: true, refetch: vi.fn() });
    await loading.click(screen.getByRole("button", { name: "Give Morning to people" }));
    expect(document.querySelectorAll("[aria-busy=true]").length).toBeGreaterThan(0);
  });

  it("shows a saving label while assigning", async () => {
    const user = setup();
    assign.isPending = true;
    await user.click(screen.getByRole("button", { name: "Give Morning to people" }));
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
  });
});

function fireTime(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
