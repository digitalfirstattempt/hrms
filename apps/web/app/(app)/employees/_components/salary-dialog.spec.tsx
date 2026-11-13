// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SalaryDialog } from "./salary-dialog";
import type { Employee } from "./queries";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const q = vi.hoisted(() => ({ useSetSalary: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));

let setSalary: Mutation;
const onOpenChange = vi.fn();

const emp = (over: Record<string, unknown> = {}) =>
  ({ id: "e1", name: "Deepa Rao", paymentFrequency: "MONTHLY", salaryPaise: null, basicSalaryPaise: null, noticePeriodDays: null, ...over }) as unknown as Employee;
const show = (employee: Employee | null) => render(<SalaryDialog employee={employee} onOpenChange={onOpenChange} />);
const type = async (user: ReturnType<typeof userEvent.setup>, label: string | RegExp, text: string) => {
  const input = screen.getByLabelText(label);
  await user.clear(input);
  if (text) await user.type(input, text);
};
const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  setSalary = { mutate: vi.fn(), isPending: false, error: null };
  q.useSetSalary.mockImplementation(() => setSalary);
});
afterEach(cleanup);

describe("SalaryDialog", () => {
  it("renders nothing without an employee", () => {
    show(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("prefills an existing salary in rupees from paise and says how often they are paid", () => {
    show(emp({ salaryPaise: 3500050, basicSalaryPaise: 1750000, noticePeriodDays: 30, paymentFrequency: "WEEKLY" }));
    expect((screen.getByLabelText("Gross salary per pay period") as HTMLInputElement).value).toBe("35000.50");
    expect((screen.getByLabelText("Basic wage per pay period") as HTMLInputElement).value).toBe("17500");
    expect((screen.getByLabelText("Notice period (days)") as HTMLInputElement).value).toBe("30");
    expect(screen.getByText("Paid weekly")).toBeTruthy();
    expect(screen.getByText("Deepa Rao")).toBeTruthy();
  });

  it("saves the gross, basic wage and notice period as paise and days", async () => {
    const user = userEvent.setup();
    show(emp());
    await type(user, "Gross salary per pay period", "35000.5");
    await type(user, "Basic wage per pay period", "17500");
    await type(user, "Notice period (days)", "45");
    await user.click(save());
    const [body, opts] = setSalary.mutate.mock.calls[0];
    expect(body).toEqual({ id: "e1", salaryPaise: 3500050, basicSalaryPaise: 1750000, noticePeriodDays: 45 });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Salary saved for Deepa Rao.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("clears the salary when the gross is emptied, dropping the basic wage", async () => {
    const user = userEvent.setup();
    show(emp({ salaryPaise: 3000000, basicSalaryPaise: 1500000, noticePeriodDays: 30 }));
    await type(user, "Gross salary per pay period", "");
    await user.click(save());
    const [body, opts] = setSalary.mutate.mock.calls[0];
    expect(body).toEqual({ id: "e1", salaryPaise: null, basicSalaryPaise: null, noticePeriodDays: 30 });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Salary cleared for Deepa Rao.");
  });

  it("sends a null notice period when the box is empty", async () => {
    const user = userEvent.setup();
    show(emp({ noticePeriodDays: 30 }));
    await type(user, "Gross salary per pay period", "20000");
    await type(user, "Notice period (days)", "");
    await user.click(save());
    expect(setSalary.mutate.mock.calls[0][0].noticePeriodDays).toBeNull();
    expect(setSalary.mutate.mock.calls[0][0].basicSalaryPaise).toBeNull();
  });

  it("blocks a malformed gross amount", async () => {
    const user = userEvent.setup();
    show(emp());
    await type(user, "Gross salary per pay period", "12.345");
    expect(screen.getByText("Enter an amount in rupees, with up to two decimals.")).toBeTruthy();
    expect(save().disabled).toBe(true);
    expect(screen.getByLabelText("Gross salary per pay period").getAttribute("aria-invalid")).toBe("true");
  });

  it("blocks a basic wage above the gross", async () => {
    const user = userEvent.setup();
    show(emp());
    await type(user, "Gross salary per pay period", "10000");
    await type(user, "Basic wage per pay period", "12000");
    expect(screen.getByText("The basic wage can't be more than the gross salary.")).toBeTruthy();
    expect(save().disabled).toBe(true);
  });

  it("blocks a malformed basic wage with its own sentence", async () => {
    const user = userEvent.setup();
    show(emp());
    await type(user, "Gross salary per pay period", "10000");
    await type(user, "Basic wage per pay period", "abc");
    expect(screen.getAllByText("Enter an amount in rupees, with up to two decimals.").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Basic wage per pay period").getAttribute("aria-invalid")).toBe("true");
    expect(save().disabled).toBe(true);
  });

  it("accepts notice periods 0 to 365 days only", async () => {
    const user = userEvent.setup();
    show(emp());
    await type(user, "Gross salary per pay period", "10000");
    await type(user, "Notice period (days)", "366");
    expect(screen.getByText("Enter whole days, 0 to 365.")).toBeTruthy();
    expect(save().disabled).toBe(true);
    await type(user, "Notice period (days)", "1.5");
    expect(save().disabled).toBe(true);
    await type(user, "Notice period (days)", "0");
    expect(save().disabled).toBe(false);
    await user.click(save());
    expect(setSalary.mutate.mock.calls[0][0].noticePeriodDays).toBe(0);
  });

  it("does not submit an invalid form even when the form is submitted directly", async () => {
    const user = userEvent.setup();
    show(emp());
    await type(user, "Gross salary per pay period", "1.234");
    const form = screen.getByLabelText("Gross salary per pay period").closest("form") as HTMLFormElement;
    form.requestSubmit();
    expect(setSalary.mutate).not.toHaveBeenCalled();
  });

  it("shows the API error and a saving state while the request runs", () => {
    setSalary = { mutate: vi.fn(), isPending: true, error: new ApiError(403, ["Accounts cannot set this salary."]) };
    show(emp({ salaryPaise: 1000000 }));
    expect(screen.getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/Accounts cannot set this salary/)).toBeTruthy();
  });

  it("closes from Cancel", async () => {
    const user = userEvent.setup();
    show(emp());
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
