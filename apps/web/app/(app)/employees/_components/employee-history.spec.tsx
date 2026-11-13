// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { EmployeeHistory } from "./employee-history";

const q = vi.hoisted(() => ({ useEmployeeChanges: vi.fn() }));
vi.mock("./queries", () => q);

const change = (over: Record<string, unknown>) => ({
  id: "c1",
  kind: "ROLE",
  fromRole: "RECRUITER",
  toRole: "TL",
  fromReportsTo: null,
  toReportsTo: null,
  changedBy: { id: "o", name: "Deepa Owner" },
  createdAt: "2026-10-09T20:30:00.000Z",
  ...over,
});
const result = (items: unknown[], total = items.length, page = 1) => ({ data: { items, total, page, pageSize: items.length > 2 && total === items.length ? 10 : 2 }, isPending: false, error: null });

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("EmployeeHistory", () => {
  it("shows a skeleton while pending", () => {
    q.useEmployeeChanges.mockReturnValue({ data: undefined, isPending: true, error: null });
    const { container } = render(<EmployeeHistory employeeId="e1" />);
    expect(container.querySelector('[data-slot="skeleton"]')).toBeTruthy();
  });

  it("shows the error message", () => {
    q.useEmployeeChanges.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["Not allowed."]) });
    render(<EmployeeHistory employeeId="e1" />);
    expect(screen.getByText("Not allowed.")).toBeTruthy();
  });

  it("explains an empty log", () => {
    q.useEmployeeChanges.mockReturnValue(result([]));
    render(<EmployeeHistory employeeId="e1" />);
    expect(screen.getByText(/No changes recorded/)).toBeTruthy();
  });

  it("lists role, reporting line and archive changes with who and when in India time", () => {
    q.useEmployeeChanges.mockReturnValue(
      result([
        change({}),
        change({ id: "c2", kind: "REPORTING_LINE", fromRole: null, toRole: null, fromReportsTo: { id: "a", name: "Deepa Alpha" }, toReportsTo: null }),
        change({ id: "c3", kind: "REPORTING_LINE", fromRole: null, toRole: null, fromReportsTo: null, toReportsTo: { id: "b", name: "Deepa Beta" } }),
        change({ id: "c4", kind: "ARCHIVE", fromRole: null, toRole: null }),
        change({ id: "c5", kind: "ROLE", fromRole: null, toRole: null }),
      ]),
    );
    render(<EmployeeHistory employeeId="e1" />);
    expect(screen.getByText("Deepa Alpha → No one", { exact: false })).toBeTruthy();
    expect(screen.getByText("No one → Deepa Beta", { exact: false })).toBeTruthy();
    expect(screen.getByText(/Recruiter to/)).toBeTruthy();
    // 20:30 UTC on 9 Oct is 02:00 on 10 Oct in Kolkata.
    expect(screen.getAllByText(/Deepa Owner · 10 Oct 2026/).length).toBe(5);
    // No pager when everything fits on one page.
    expect(screen.queryByRole("button", { name: /Next/ })).toBeNull();
  });

  it("pages through a long log", async () => {
    const user = userEvent.setup();
    q.useEmployeeChanges.mockReturnValue(result([change({}), change({ id: "c2" })], 5));
    render(<EmployeeHistory employeeId="e1" />);
    expect(q.useEmployeeChanges).toHaveBeenLastCalledWith("e1", 1);
    expect(screen.getByText("Showing 1–2 of 5")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(q.useEmployeeChanges).toHaveBeenLastCalledWith("e1", 2);
  });
});
