// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PayComponentDialog } from "./pay-component-dialog";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const create = { mutate: vi.fn(), isPending: false, error: null };
const update = { mutate: vi.fn(), isPending: false, error: null };
const placeholders = { percent: "12", flat: "500", cap: "1800", yearlyCap: "250000" };

function open(applicability: boolean, extra: Partial<React.ComponentProps<typeof PayComponentDialog>> = {}) {
  const onOpenChange = vi.fn();
  render(<PayComponentDialog open component={null} onOpenChange={onOpenChange} noun="deduction" action="Taken off" yearlyLimit={false} applicability={applicability} placeholders={placeholders} create={create} update={update} {...extra} />);
  return onOpenChange;
}

beforeEach(() => {
  installDomPolyfills();
  create.mutate.mockReset();
  update.mutate.mockReset();
});
afterEach(cleanup);

// The roles and employee types pickers are the shared ChoiceGroup (T-762 moved it to components/patterns).
describe("PayComponentDialog applicability", () => {
  it("shows the roles and employee types groups for a deduction and sends what is ticked", async () => {
    const user = userEvent.setup();
    open(true);
    const roles = screen.getByRole("group", { name: "Applies to roles" });
    const types = screen.getByRole("group", { name: "Applies to employee types" });
    expect(within(types).getAllByRole("checkbox").length).toBe(2);
    await user.click(within(roles).getByLabelText("Recruiter"));
    await user.click(within(types).getByLabelText("Intern"));
    await user.type(screen.getByLabelText(/Name/), "Professional tax");
    await user.type(screen.getByLabelText(/Percentage of gross pay/), "2");
    await user.click(screen.getByRole("button", { name: /Save|Add/ }));
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ appliesToRoles: ["RECRUITER"], appliesToEmployeeTypes: ["INTERN"] });
  });

  it("shows neither group for an earning, which applies to everyone", () => {
    open(false);
    expect(screen.queryByRole("group", { name: "Applies to roles" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Applies to employee types" })).toBeNull();
  });
});

describe("PayComponentDialog form", () => {
  const save = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Save" }));

  it("refuses an empty form with a sentence at each field and sends nothing", async () => {
    const user = userEvent.setup();
    open(false);
    await user.clear(screen.getByLabelText(/Order on the payslip/));
    await save(user);
    expect(screen.getByText("Enter a name.")).toBeTruthy();
    expect(screen.getByText(/Enter a percentage above 0, up to 100/)).toBeTruthy();
    expect(screen.getByText("Enter a whole number from 0 to 1000.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("refuses a cap of 0 and a yearly limit of 0 in rupees", async () => {
    const user = userEvent.setup();
    open(false, { yearlyLimit: true });
    await user.type(screen.getByLabelText(/Name/), "Tax");
    await user.type(screen.getByLabelText(/Percentage of gross pay/), "2");
    await user.type(screen.getByLabelText(/Most per month/), "0");
    await user.type(screen.getByLabelText(/Most per financial year/), "0");
    await save(user);
    expect(screen.getAllByText(/Enter an amount in rupees above 0, or leave it empty/).length).toBe(2);
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("sends a percent deduction with its caps in paise and basis points", async () => {
    const user = userEvent.setup();
    open(false, { yearlyLimit: true });
    await user.type(screen.getByLabelText(/Name/), "  Professional tax ");
    await user.type(screen.getByLabelText(/Percentage of gross pay/), "12.5");
    await user.type(screen.getByLabelText(/Most per month/), "1800");
    await user.type(screen.getByLabelText(/Most per financial year/), "2500");
    await save(user);
    expect(create.mutate.mock.calls[0][0]).toEqual({ name: "Professional tax", kind: "PERCENT_OF_GROSS", value: 1250, capPaise: 180000, yearlyCapPaise: 250000, active: true, sortOrder: 0 });
  });

  it("switches to a flat amount, which has no monthly cap field", async () => {
    const user = userEvent.setup();
    open(false);
    await user.click(screen.getByRole("combobox", { name: "How it is worked out" }));
    await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: "Flat amount" }));
    expect(screen.queryByLabelText(/Most per month/)).toBeNull();
    await user.type(screen.getByLabelText(/Name/), "Canteen");
    await user.type(screen.getByLabelText(/Amount each month/), "500");
    await save(user);
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ kind: "FLAT_PAISE", value: 50000, capPaise: null });
  });

  it("opens an existing component filled in and saves it as an edit, paused", async () => {
    const user = userEvent.setup();
    open(true, { component: { id: "c1", name: "PF", kind: "PERCENT_OF_GROSS", value: 1200, capPaise: 180000, yearlyCapPaise: null, appliesToRoles: ["ACCOUNTS"], appliesToEmployeeTypes: ["FULL_TIME"], active: true, sortOrder: 3 } });
    expect((screen.getByLabelText(/Name/) as HTMLInputElement).value).toBe("PF");
    expect((screen.getByLabelText(/Percentage of gross pay/) as HTMLInputElement).value).toBe("12");
    expect((screen.getByLabelText("Accounts") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Full time") as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByRole("combobox", { name: /Taken off new payslips/ }));
    await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: "No, paused" }));
    await save(user);
    expect(update.mutate.mock.calls[0][0]).toMatchObject({ id: "c1", body: { name: "PF", value: 1200, capPaise: 180000, appliesToRoles: ["ACCOUNTS"], appliesToEmployeeTypes: ["FULL_TIME"], active: false, sortOrder: 3 } });
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("closes without saving on Cancel", async () => {
    const user = userEvent.setup();
    const onOpenChange = open(false);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("calls onDone through the save callback", async () => {
    const user = userEvent.setup();
    const onOpenChange = open(false);
    create.mutate.mockImplementation((_body: unknown, options: { onSuccess: () => void }) => options.onSuccess());
    await user.type(screen.getByLabelText(/Name/), "Tax");
    await user.type(screen.getByLabelText(/Percentage of gross pay/), "2");
    await save(user);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
