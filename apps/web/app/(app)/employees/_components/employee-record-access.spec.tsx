// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeeRecordAccess } from "./employee-record-access";
import type { Employee } from "./queries";

const save = vi.hoisted(() => ({ mutateAsync: vi.fn(), isPending: false, error: null as unknown }));
vi.mock("./queries", () => ({ useSetRecordAccess: () => save }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

const employee = { id: "e1", name: "Deepa", role: "TL", recordScope: null, branch: "Pune" } as unknown as Employee;

beforeEach(installDomPolyfills);
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const change = async () => {
  const onSaved = vi.fn();
  render(<EmployeeRecordAccess employee={employee} onSaved={onSaved} />);
  const user = userEvent.setup();
  await user.clear(screen.getByLabelText(/Branch/));
  await user.type(screen.getByLabelText(/Branch/), "Nashik");
  await user.click(screen.getByRole("button", { name: "Save access" }));
  return onSaved;
};

describe("EmployeeRecordAccess (PE-13, T-2508)", () => {
  it("hands the saved person back, so the sheet shows the new branch", async () => {
    const saved = { ...employee, branch: "Nashik" };
    save.mutateAsync.mockResolvedValue(saved);
    const onSaved = await change();
    expect(save.mutateAsync).toHaveBeenCalledWith({ id: "e1", recordScope: null, branch: "Nashik" });
    expect(onSaved).toHaveBeenCalledWith(saved);
  });

  it("keeps the person on screen when the API refuses", async () => {
    save.mutateAsync.mockRejectedValue(new Error("refused"));
    expect(await change()).not.toHaveBeenCalled();
  });
});
