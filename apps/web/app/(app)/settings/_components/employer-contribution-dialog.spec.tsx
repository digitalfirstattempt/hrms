// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployerContributionDialog, type EmployerContributionMode } from "./employer-contribution-dialog";
import type { EmployerContribution } from "./employer-contribution-queries";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const q = vi.hoisted(() => ({ useCreateEmployerContribution: vi.fn(), useReviseEmployerContribution: vi.fn(), useUpdateEmployerContribution: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./employer-contribution-queries", () => q);
vi.mock("sonner", () => ({ toast }));

let create: Mutation;
let update: Mutation;
let revise: Mutation;

const cost = (over: Record<string, unknown> = {}) =>
  ({
    id: "k1",
    name: "Provident fund",
    category: "STATUTORY",
    kind: "PERCENT_OF_GROSS",
    value: 1200,
    capPaise: 180000,
    wageCeilingPaise: 1500000,
    ceilingRule: "CAP_BASE",
    wageBase: "GROSS",
    rounding: "PAISE_HALF_UP",
    appliesToEmployeeTypes: [],
    effectiveFrom: "2026-04-01",
    effectiveTo: null,
    sortOrder: 2,
    active: true,
    inUse: false,
    ...over,
  }) as unknown as EmployerContribution;

const onOpenChange = vi.fn();
const show = (mode: EmployerContributionMode, component: EmployerContribution | null = null) =>
  render(<EmployerContributionDialog open mode={mode} component={component} onOpenChange={onOpenChange} />);

const type = async (user: ReturnType<typeof userEvent.setup>, label: string | RegExp, text: string) => {
  const input = screen.getByLabelText(label);
  await user.clear(input);
  if (text) await user.type(input, text);
};
const save = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Save" }));

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  create = mut();
  update = mut();
  revise = mut();
  q.useCreateEmployerContribution.mockReturnValue(create);
  q.useUpdateEmployerContribution.mockReturnValue(update);
  q.useReviseEmployerContribution.mockReturnValue(revise);
});
afterEach(cleanup);

describe("EmployerContributionDialog add", () => {
  it("renders nothing while closed", () => {
    render(<EmployerContributionDialog open={false} mode="add" component={null} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks for a name and a percentage, shows both errors and sends nothing", async () => {
    const user = userEvent.setup();
    show("add");
    expect(screen.getByText("Add employer cost")).toBeTruthy();
    await save(user);
    expect(screen.getByText("Enter a name.")).toBeTruthy();
    expect(screen.getByText("Enter a percentage above 0, up to 100, with at most two decimals.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("creates a percent cost with a cap, a ceiling and dates", async () => {
    const user = userEvent.setup();
    show("add");
    await type(user, /^Name/, "  Provident fund ");
    await type(user, /^Percentage of gross pay/, "12");
    await type(user, /^Most per month/, "1800");
    await type(user, /^Wage ceiling/, "15000");
    await user.type(screen.getByLabelText(/^In force from/), "2026-04-01");
    await user.type(screen.getByLabelText(/^In force until/), "2027-03-31");
    await save(user);
    const [body, opts] = create.mutate.mock.calls[0];
    expect(body).toMatchObject({
      name: "Provident fund",
      kind: "PERCENT_OF_GROSS",
      value: 1200,
      capPaise: 180000,
      wageCeilingPaise: 1500000,
      ceilingRule: "CAP_BASE",
      category: "OTHER",
      active: true,
      sortOrder: 0,
      effectiveFrom: "2026-04-01",
      effectiveTo: "2027-03-31",
    });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Employer cost added.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("leaves out the start day when empty and sends a null end day", async () => {
    const user = userEvent.setup();
    show("add");
    await type(user, /^Name/, "Insurance");
    await type(user, /^Percentage of gross pay/, "1.5");
    await save(user);
    const body = create.mutate.mock.calls[0][0];
    expect(body).not.toHaveProperty("effectiveFrom");
    expect(body.effectiveTo).toBeNull();
    expect(body.capPaise).toBeNull();
    expect(body.wageCeilingPaise).toBeNull();
  });

  it("fills the form from a statutory preset", async () => {
    const user = userEvent.setup();
    show("add");
    await user.click(screen.getByRole("combobox", { name: /Start from a statutory preset/ }));
    const options = await screen.findAllByRole("option");
    expect(options.length).toBeGreaterThan(0);
    await user.click(options[0]);
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).not.toBe("");
    expect((screen.getByLabelText(/^Percentage of gross pay|^Amount each month/) as HTMLInputElement).value).not.toBe("");
  });

  it("rejects bad cap, ceiling and an end day before the start day", async () => {
    const user = userEvent.setup();
    show("add");
    await type(user, /^Name/, "Insurance");
    await type(user, /^Percentage of gross pay/, "150");
    await type(user, /^Most per month/, "0");
    await type(user, /^Wage ceiling/, "abc");
    await user.type(screen.getByLabelText(/^In force from/), "2026-06-01");
    await user.type(screen.getByLabelText(/^In force until/), "2026-05-01");
    await save(user);
    expect(screen.getByText("Enter a percentage above 0, up to 100, with at most two decimals.")).toBeTruthy();
    expect(screen.getAllByText("Enter an amount in rupees above 0, or leave it empty for no cap.").length).toBe(1);
    expect(screen.getByText("Enter an amount in rupees above 0, or leave it empty for no ceiling.")).toBeTruthy();
    expect(screen.getByText("The end day cannot be before the start day.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("rejects an empty order", async () => {
    const user = userEvent.setup();
    show("add");
    await type(user, /^Name/, "Insurance");
    await type(user, /^Percentage of gross pay/, "2");
    await type(user, /^Order on the payslip/, "");
    await save(user);
    expect(screen.getByText("Enter a whole number from 0 to 1000.")).toBeTruthy();
  });

  it("a flat cost takes rupees, hides the cap and base, and refuses cap-the-base with a ceiling", async () => {
    const user = userEvent.setup();
    show("add");
    await user.click(screen.getByRole("combobox", { name: /How it is worked out/ }));
    const kinds = await screen.findAllByRole("option");
    await user.click(kinds.find((o) => /flat|fixed/i.test(o.textContent ?? "")) ?? kinds[kinds.length - 1]);
    expect(screen.queryByLabelText(/^Most per month/)).toBeNull();
    expect(screen.queryByRole("combobox", { name: /Worked out on/ })).toBeNull();
    await type(user, /^Name/, "Canteen");
    await type(user, /^Amount each month/, "500");
    await type(user, /^Wage ceiling/, "15000");
    await save(user);
    expect(screen.getByText('A flat amount has no wage to cap. Choose "Nothing owed above the ceiling".')).toBeTruthy();
    await type(user, /^Amount each month/, "");
    await save(user);
    expect(screen.getByText("Enter an amount in rupees above 0.")).toBeTruthy();
  });

  it("a flat cost without a ceiling is sent in paise with no cap", async () => {
    const user = userEvent.setup();
    show("add");
    await user.click(screen.getByRole("combobox", { name: /How it is worked out/ }));
    const kinds = await screen.findAllByRole("option");
    await user.click(kinds.find((o) => /flat|fixed/i.test(o.textContent ?? "")) ?? kinds[kinds.length - 1]);
    await type(user, /^Name/, "Canteen");
    await type(user, /^Amount each month/, "500");
    await save(user);
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ kind: "FLAT_PAISE", value: 50000, capPaise: null });
  });

  it("changes category, wage base, rounding, ceiling rule, employee types and pausing", async () => {
    const user = userEvent.setup();
    show("add");
    await type(user, /^Name/, "Insurance");
    await type(user, /^Percentage of gross pay/, "2");
    const choose = async (name: RegExp, last = true) => {
      await user.click(screen.getByRole("combobox", { name }));
      const options = await screen.findAllByRole("option");
      await user.click(last ? options[options.length - 1] : options[0]);
    };
    await choose(/Kind of cost/);
    await choose(/Worked out on/);
    await choose(/Rounding/);
    await type(user, /^Wage ceiling/, "21000");
    await choose(/What the ceiling does/);
    await choose(/Applies to new payslips/);
    await user.click(screen.getAllByRole("checkbox")[0]);
    await save(user);
    const body = create.mutate.mock.calls[0][0];
    expect(body.active).toBe(false);
    expect(body.appliesToEmployeeTypes).toHaveLength(1);
    expect(body.wageCeilingPaise).toBe(2100000);
  });

  it("shows the API's refusal and a busy label", () => {
    create.error = new ApiError(409, ["That name is taken."]);
    create.isPending = true;
    show("add");
    expect(screen.getAllByText("That name is taken.").length).toBeGreaterThan(0);
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("closes from Cancel", async () => {
    const user = userEvent.setup();
    show("add");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("EmployerContributionDialog edit", () => {
  it("starts from the saved version and saves every term", async () => {
    const user = userEvent.setup();
    show("edit", cost({ appliesToEmployeeTypes: ["FULL_TIME"].filter(() => false) }));
    expect(screen.getByText("Edit employer cost")).toBeTruthy();
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Provident fund");
    expect((screen.getByLabelText(/^Percentage of gross pay/) as HTMLInputElement).value).toBe("12");
    expect((screen.getByLabelText(/^Most per month/) as HTMLInputElement).value).toBe("1800");
    expect((screen.getByLabelText(/^Wage ceiling/) as HTMLInputElement).value).toBe("15000");
    await type(user, /^Name/, "PF");
    await save(user);
    const [arg, opts] = update.mutate.mock.calls[0];
    expect(arg.id).toBe("k1");
    expect(arg.body).toMatchObject({ name: "PF", value: 1200, effectiveFrom: "2026-04-01", effectiveTo: null, sortOrder: 2 });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Employer cost saved.");
  });

  it("sends no start day when the saved one is cleared", async () => {
    const user = userEvent.setup();
    show("edit", cost({ effectiveFrom: null }));
    await save(user);
    expect(update.mutate.mock.calls[0][0].body.effectiveFrom).toBeUndefined();
  });

  it("a version a payslip used keeps its terms and only the end day, order and pausing change", async () => {
    const user = userEvent.setup();
    show("edit", cost({ inUse: true }));
    expect(screen.getByText(/A payslip already used this version/)).toBeTruthy();
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText(/^In force from/) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByLabelText(/^Percentage of gross pay/)).toBeNull();
    await user.type(screen.getByLabelText(/^In force until/), "2027-03-31");
    await type(user, /^Order on the payslip/, "9");
    await save(user);
    expect(update.mutate.mock.calls[0][0].body).toEqual({
      name: "Provident fund",
      kind: "PERCENT_OF_GROSS",
      value: 1200,
      capPaise: 180000,
      category: "STATUTORY",
      wageCeilingPaise: 1500000,
      ceilingRule: "CAP_BASE",
      wageBase: "GROSS",
      rounding: "PAISE_HALF_UP",
      appliesToEmployeeTypes: [],
      effectiveFrom: "2026-04-01",
      effectiveTo: "2027-03-31",
      active: true,
      sortOrder: 9,
    });
  });

  it("a flat saved cost shows rupees and no ceiling rule without a ceiling", () => {
    show("edit", cost({ kind: "FLAT_PAISE", value: 50000, capPaise: null, wageCeilingPaise: null, ceilingRule: "NOTHING_ABOVE" }));
    expect((screen.getByLabelText(/^Amount each month/) as HTMLInputElement).value).toBe("500");
    expect(screen.queryByRole("combobox", { name: /What the ceiling does/ })).toBeNull();
  });

  it("a paused saved cost starts paused", () => {
    show("edit", cost({ active: false }));
    expect(screen.getByRole("combobox", { name: /Applies to new payslips/ }).textContent).toContain("paused");
  });
});

describe("EmployerContributionDialog new version", () => {
  it("names the cost, has no name field or preset, and needs a start day", async () => {
    const user = userEvent.setup();
    show("version", cost());
    expect(screen.getByText("New version of Provident fund")).toBeTruthy();
    expect(screen.queryByLabelText(/^Name/)).toBeNull();
    expect(screen.queryByRole("combobox", { name: /Start from a statutory preset/ })).toBeNull();
    expect((screen.getByLabelText(/^In force from/) as HTMLInputElement).value).toBe("");
    await save(user);
    expect(screen.getByText("Enter the day the new version starts.")).toBeTruthy();
    expect(revise.mutate).not.toHaveBeenCalled();
  });

  it("sends the new terms from the chosen day to the version it follows", async () => {
    const user = userEvent.setup();
    show("version", cost());
    await user.type(screen.getByLabelText(/^In force from/), "2027-04-01");
    await type(user, /^Percentage of gross pay/, "13");
    await save(user);
    const [arg, opts] = revise.mutate.mock.calls[0];
    expect(arg.id).toBe("k1");
    expect(arg.body).toMatchObject({ value: 1300, effectiveFrom: "2027-04-01", effectiveTo: null });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("New version added.");
  });

  it("falls back to a generic title with no component", () => {
    show("version", null);
    expect(screen.getByText("New version of cost")).toBeTruthy();
  });
});
