// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { SalaryDialog } from "./salary-dialog";
import type { Employee } from "./queries";

vi.mock("./queries", () => ({ useSetSalary: () => ({ mutate: vi.fn(), error: null, isPending: false }) }));

const employee = { id: "e1", name: "Deepa", paymentFrequency: "MONTHLY", salaryPaise: 3500000, basicSalaryPaise: null, noticePeriodDays: null } as Employee;

beforeEach(installDomPolyfills);
afterEach(cleanup);

describe("SalaryDialog", () => {
  it("marks only the basic wage when only the basic wage is wrong (T-1677)", async () => {
    const user = userEvent.setup();
    render(<SalaryDialog employee={employee} onOpenChange={() => undefined} />);
    await user.type(screen.getByLabelText("Basic wage per pay period"), "abc");
    const gross = screen.getByLabelText("Gross salary per pay period");
    expect(gross.getAttribute("aria-invalid")).toBe("false");
    expect(screen.getByText(/^In rupees, paid monthly/)).toBeTruthy();
    expect(screen.getByLabelText("Basic wage per pay period").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("button", { name: /Save/ }).hasAttribute("disabled")).toBe(true);
  });

  it("marks the gross when the gross is wrong", async () => {
    const user = userEvent.setup();
    render(<SalaryDialog employee={employee} onOpenChange={() => undefined} />);
    await user.type(screen.getByLabelText("Gross salary per pay period"), "x");
    expect(screen.getByLabelText("Gross salary per pay period").getAttribute("aria-invalid")).toBe("true");
  });
});
