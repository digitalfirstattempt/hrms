// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DeductionsSection } from "./deductions-section";
import { EarningsSection } from "./earnings-section";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: unknown };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const hooks = vi.hoisted(() => ({
  earning: { useEarningComponents: vi.fn(), useEarningChanges: vi.fn(), useCreateEarning: vi.fn(), useUpdateEarning: vi.fn(), useArchiveEarning: vi.fn() },
  deduction: { useDeductionComponents: vi.fn(), useDeductionChanges: vi.fn(), useCreateDeduction: vi.fn(), useUpdateDeduction: vi.fn(), useArchiveDeduction: vi.fn() },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./earning-queries", () => hooks.earning);
vi.mock("./deduction-queries", () => hooks.deduction);
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("sonner", () => ({ toast }));

let create: Mutation;
let update: Mutation;
let archive: Mutation;

const comp = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  name: "Provident fund",
  kind: "PERCENT_OF_GROSS",
  value: 1200,
  capPaise: 180000,
  yearlyCapPaise: null,
  appliesToRoles: [],
  appliesToEmployeeTypes: [],
  active: true,
  sortOrder: 1,
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, error: null, isPending: false, refetch: vi.fn() });
const log = (items: unknown[], extra: Record<string, unknown> = {}) => page(items, extra);

function wire(which: "earning" | "deduction", list: unknown, changes: unknown = log([])) {
  create = mut();
  update = mut();
  archive = mut();
  if (which === "earning") {
    hooks.earning.useEarningComponents.mockReturnValue(list);
    hooks.earning.useEarningChanges.mockReturnValue(changes);
    hooks.earning.useCreateEarning.mockReturnValue(create);
    hooks.earning.useUpdateEarning.mockReturnValue(update);
    hooks.earning.useArchiveEarning.mockReturnValue(archive);
    render(<EarningsSection />);
  } else {
    hooks.deduction.useDeductionComponents.mockReturnValue(list);
    hooks.deduction.useDeductionChanges.mockReturnValue(changes);
    hooks.deduction.useCreateDeduction.mockReturnValue(create);
    hooks.deduction.useUpdateDeduction.mockReturnValue(update);
    hooks.deduction.useArchiveDeduction.mockReturnValue(archive);
    render(<DeductionsSection />);
  }
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("DeductionsSection list", () => {
  it("prints each deduction's rate with its cap in INR, and who it applies to", () => {
    wire("deduction", page([comp(), comp({ id: "c2", name: "Professional tax", kind: "FLAT_PAISE", value: 20000, capPaise: null, yearlyCapPaise: 250000, appliesToRoles: ["RECRUITER"], active: false })]));
    expect(screen.getByRole("heading", { name: "Payroll deductions" })).toBeTruthy();
    expect(screen.getByText(/12% of gross pay, at most ₹1,800 a month/)).toBeTruthy();
    expect(screen.getByText(/₹200 a month, at most ₹2,500 a year/)).toBeTruthy();
    expect(screen.getByText(/Applies to: Recruiter/)).toBeTruthy();
    expect(screen.getByText("Paused")).toBeTruthy();
  });

  it("shows an empty state that says net equals gross", () => {
    wire("deduction", page([], { total: 0 }));
    expect(screen.getByText("No deductions")).toBeTruthy();
    expect(screen.getByText(/net pay equals gross pay/)).toBeTruthy();
  });

  it("shows a loading placeholder and a load error with retry", async () => {
    wire("deduction", { data: undefined, error: null, isPending: true, refetch: vi.fn() });
    expect(document.querySelector("[aria-busy=true]")).toBeTruthy();
    cleanup();
    const refetch = vi.fn();
    const user = wire("deduction", { data: undefined, error: new ApiError(500, ["List failed."]), isPending: false, refetch });
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("disables Add at the shared maximum", () => {
    wire("deduction", page([comp()], { total: 1000 }));
    const add = screen.getByRole("button", { name: /Add deduction/ }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(add.title).toMatch(/At most \d+ deductions/);
  });

  it("pages the list", async () => {
    const user = wire("deduction", page([comp()], { total: 25 }));
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(hooks.deduction.useDeductionComponents).toHaveBeenLastCalledWith(2, expect.any(Number));
  });
});

describe("Archive from the list", () => {
  it("asks first, then archives and toasts the name", async () => {
    const user = wire("deduction", page([comp()]));
    await user.click(screen.getByRole("button", { name: "Archive Provident fund" }));
    expect(screen.getByText("Archive Provident fund?")).toBeTruthy();
    expect(archive.mutate).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Archive" }));
    expect(archive.mutate).toHaveBeenCalledWith("c1", expect.anything());
    archive.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Provident fund archived.");
  });

  it("toasts the API's sentence when archiving fails, and Cancel archives nothing", async () => {
    const user = wire("deduction", page([comp()]));
    await user.click(screen.getByRole("button", { name: "Archive Provident fund" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Archive" }));
    archive.mutate.mock.calls[0][1].onError(new ApiError(409, ["Used by a payslip run."]));
    expect(toast.error).toHaveBeenCalledWith("Used by a payslip run.");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Add and edit dialogs", () => {
  it("adds a deduction through the deduction dialog (yearly limit field present)", async () => {
    const user = wire("deduction", page([]));
    await user.click(screen.getByRole("button", { name: /Add deduction/ }));
    expect(screen.getByLabelText(/Most per financial year/)).toBeTruthy();
    await user.type(screen.getByLabelText(/^Name/), "Provident fund");
    await user.type(screen.getByLabelText(/Percentage of gross pay/), "12");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ name: "Provident fund", value: 1200, kind: "PERCENT_OF_GROSS" });
    expect(update.mutate).not.toHaveBeenCalled();
  });

  it("edits an earning through the earning dialog (no yearly limit), updating by id", async () => {
    const user = wire("earning", page([comp({ id: "e1", name: "Conveyance", kind: "FLAT_PAISE", value: 160000, capPaise: null })]));
    expect(screen.getByRole("heading", { name: "Payroll earnings" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Edit Conveyance" }));
    expect(screen.queryByLabelText(/Most per financial year/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(update.mutate.mock.calls[0][0]).toMatchObject({ id: "e1" });
  });

  it("shows the earnings empty state", () => {
    wire("earning", page([], { total: 0 }));
    expect(screen.getByText("No earnings")).toBeTruthy();
    expect(screen.getByText(/Payslips show gross pay only/)).toBeTruthy();
  });

  it("closes the dialog on Cancel without saving", async () => {
    const user = wire("deduction", page([comp()]));
    await user.click(screen.getByRole("button", { name: "Edit Provident fund" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(update.mutate).not.toHaveBeenCalled();
  });
});

describe("Change log", () => {
  const entry = (over: Record<string, unknown>) => ({
    id: "l1",
    action: "UPDATED",
    from: comp({ value: 1000 }),
    to: comp({ value: 1200 }),
    changedBy: { id: "u1", name: "Deepa Owner" },
    createdAt: "2026-11-01T19:00:00.000Z",
    ...over,
  });

  it("words an update as the rate moved, and who changed it in India time", () => {
    wire("deduction", page([comp()]), log([entry({})]));
    expect(screen.getByText("Changed")).toBeTruthy();
    expect(screen.getByText(/Rate: 10% of gross pay, at most ₹1,800 a month → 12% of gross pay/)).toBeTruthy();
    expect(screen.getByText(/Deepa Owner · 2 Nov 2026/)).toBeTruthy();
  });

  it("prints the rate for an add and an archive instead of a diff", () => {
    wire("deduction", page([comp()]), log([entry({ id: "l2", action: "CREATED", from: null }), entry({ id: "l3", action: "ARCHIVED" })]));
    expect(screen.getByText("Added")).toBeTruthy();
    expect(screen.getByText("Archived")).toBeTruthy();
    expect(screen.getAllByText(/12% of gross pay, at most ₹1,800 a month/).length).toBeGreaterThanOrEqual(2);
  });

  it("says no changes yet, using 'an' for earning and 'a' for deduction", () => {
    wire("earning", page([comp()]), log([], { total: 0 }));
    expect(screen.getByText(/shows here/).textContent).toMatch(/changing or archiving an earning/);
    cleanup();
    wire("deduction", page([comp()]), log([], { total: 0 }));
    expect(screen.getByText(/shows here/).textContent).toMatch(/changing or archiving a deduction/);
  });

  it("shows loading, a load error with retry, and a pager only past one page", async () => {
    wire("deduction", page([comp()]), { data: undefined, error: null, isPending: true, refetch: vi.fn() });
    cleanup();
    const refetch = vi.fn();
    const user = wire("deduction", page([comp()]), { data: undefined, error: new ApiError(500, ["Log failed."]), isPending: false, refetch });
    await user.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
    cleanup();
    const paged = wire("deduction", page([comp()]), log([entry({})], { total: 25 }));
    await paged.click(screen.getAllByRole("button", { name: /Next/ }).at(-1) as HTMLElement);
    expect(hooks.deduction.useDeductionChanges).toHaveBeenLastCalledWith(2, expect.any(Number));
  });
});
