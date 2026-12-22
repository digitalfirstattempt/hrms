// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EmployeeArchive } from "./employee-archive";

type Options = { onSuccess: () => void };
const archive = vi.hoisted(() => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as unknown }));
vi.mock("./queries", () => ({ useArchiveEmployee: () => archive }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  archive.error = null;
});

const open = async (onArchived = vi.fn()) => {
  const user = userEvent.setup();
  render(<EmployeeArchive employeeId="e1" employeeName="Deepa" onArchived={onArchived} />);
  await user.click(screen.getByRole("button", { name: "Archive employee" }));
  return user;
};

describe("EmployeeArchive (T-2507)", () => {
  it("asks first, then archives the person and closes the sheet", async () => {
    archive.mutate.mockImplementation((_id: string, options: Options) => options.onSuccess());
    const onArchived = vi.fn();
    const user = await open(onArchived);
    expect(archive.mutate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Archive" }));
    expect(archive.mutate).toHaveBeenCalledWith("e1", expect.anything());
    expect(onArchived).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("archives nobody on Cancel", async () => {
    const user = await open();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(archive.mutate).not.toHaveBeenCalled();
  });

  it("stays open when the API refuses", async () => {
    const onArchived = vi.fn();
    const user = await open(onArchived);
    await user.click(screen.getByRole("button", { name: "Archive" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(onArchived).not.toHaveBeenCalled();
  });
});
