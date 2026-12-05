// @vitest-environment jsdom
import { EMAIL_MESSAGE } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeeFormSheet } from "./employee-form-sheet";
import type { Employee } from "./queries";

const mocks = vi.hoisted(() => ({ calls: [] as { kind: string; input: Record<string, unknown> }[] }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./queries", () => {
  const mutation = (kind: string) => () => ({
    mutate: (input: Record<string, unknown>, options: { onSuccess: () => void }) => {
      mocks.calls.push({ kind, input });
      options.onSuccess();
    },
    error: null,
    isError: false,
    isPending: false,
  });
  return { useCreateEmployee: mutation("create"), useUpdateEmployee: mutation("update") };
});

beforeEach(() => {
  installDomPolyfills();
  mocks.calls = [];
});
afterEach(cleanup);

const me = { id: "boss", role: "BOSS" as const };
// A stand-in for an address saved before the shared rule (T-2441a).
const stored = {
  id: "e1",
  name: "Deepa",
  email: "deepa@example",
  role: "MANAGER",
  reportsTo: null,
  joiningDate: null,
  department: null,
  designation: null,
  employeeType: "FULL_TIME",
  paymentFrequency: "MONTHLY",
  shiftStart: null,
  shiftEnd: null,
} as unknown as Employee;

const open = (employee?: Employee) => render(<EmployeeFormSheet open onOpenChange={() => undefined} employee={employee} tree={[]} me={me} />);
const replace = async (user: ReturnType<typeof userEvent.setup>, label: RegExp, value: string) => {
  await user.clear(screen.getByLabelText(label));
  if (value) await user.type(screen.getByLabelText(label), value);
};

describe("EmployeeFormSheet email (T-2441a)", () => {
  it("leaves an unchanged stored email out on edit and saves", async () => {
    const user = userEvent.setup();
    open(stored);
    await replace(user, /^Designation/, "Branch head");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.queryByText(EMAIL_MESSAGE)).toBeNull();
    expect(mocks.calls).toHaveLength(1);
    const body = mocks.calls[0].input.body as Record<string, unknown>;
    expect(body).not.toHaveProperty("email");
    expect(body.designation).toBe("Branch head");
  });

  it("treats the same address in other case as unchanged", async () => {
    const user = userEvent.setup();
    open(stored);
    await replace(user, /Work email/, " Deepa@Example ");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.calls[0].input.body).not.toHaveProperty("email");
  });

  it("checks a changed email on edit and sends it once valid", async () => {
    const user = userEvent.setup();
    open(stored);
    await replace(user, /Work email/, "deepa@example.c");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByText(EMAIL_MESSAGE)).toBeTruthy();
    expect(screen.getByLabelText(/Work email/).getAttribute("aria-invalid")).toBe("true");
    expect(mocks.calls).toEqual([]);
    await replace(user, /Work email/, "deepa@firstattempt.test");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(mocks.calls[0].input.body).toMatchObject({ email: "deepa@firstattempt.test" });
  });

  it("checks the email on add", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByLabelText(/Full name/), "Deepa");
    await user.type(screen.getByLabelText(/Work email/), "deepa@firstattempt");
    await user.type(screen.getByLabelText(/First password/), "long-enough");
    await user.click(screen.getByRole("button", { name: "Add employee" }));
    expect(screen.getByText(EMAIL_MESSAGE)).toBeTruthy();
    expect(mocks.calls).toEqual([]);
  });
});
