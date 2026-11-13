// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeeDirectory } from "./employee-directory";
import type { Employee } from "./queries";

const m = vi.hoisted(() => ({ role: "BOSS", useEmployees: vi.fn(), clamp: vi.fn() }));
vi.mock("./queries", () => ({ useEmployees: m.useEmployees }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: m.role }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: m.clamp }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));

const emp = (over: Record<string, unknown> = {}) =>
  ({
    id: "e1",
    name: "Deepa Rao",
    email: "deepa@example.com",
    role: "RECRUITER",
    reportsTo: { id: "t1", name: "Deepa Lead" },
    joiningDate: "2026-04-01",
    department: "Hiring",
    designation: "Sourcer",
    branch: null,
    employeeType: "FULL_TIME",
    paymentFrequency: "MONTHLY",
    salaryPaise: 3500050,
    shiftStart: "10:00",
    shiftEnd: "18:00",
    archivedAt: null,
    attendanceStatus: "PRESENT",
    presence: "ACTIVE",
    ...over,
  }) as unknown as Employee;

const page = (items: Employee[], total = items.length) => ({ data: { items, total, page: 1, pageSize: 25 }, isPending: false, error: null, isFetching: false });

const handlers = () => ({
  onSearch: vi.fn(),
  onPage: vi.fn(),
  onView: vi.fn(),
  onEdit: vi.fn(),
  onMove: vi.fn(),
  onSetSalary: vi.fn(),
});

const show = (over: Partial<React.ComponentProps<typeof EmployeeDirectory>> = {}, h = handlers()) => {
  render(
    <EmployeeDirectory
      q=""
      archived={false}
      page={1}
      pageSize={25}
      onSearch={h.onSearch}
      onPage={h.onPage}
      onView={h.onView}
      canEdit={() => true}
      onEdit={h.onEdit}
      onMove={h.onMove}
      showSalary
      canSetSalary={() => true}
      onSetSalary={h.onSetSalary}
      {...over}
    />,
  );
  return h;
};

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  m.role = "BOSS";
  m.useEmployees.mockReturnValue(page([emp()]));
});
afterEach(cleanup);

describe("EmployeeDirectory states", () => {
  it("shows skeletons while loading", () => {
    m.useEmployees.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
    show();
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBe(5);
  });

  it("shows the API sentence when the list fails", () => {
    m.useEmployees.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Directory is down."]), isFetching: false });
    show();
    expect(screen.getByText(/Directory is down/)).toBeTruthy();
  });

  it("explains each empty state", () => {
    m.useEmployees.mockReturnValue(page([]));
    const { unmount } = render(
      <EmployeeDirectory q="zzz" archived={false} page={1} pageSize={25} onSearch={vi.fn()} onPage={vi.fn()} onView={vi.fn()} canEdit={() => true} onEdit={vi.fn()} onMove={vi.fn()} showSalary={false} canSetSalary={() => false} onSetSalary={vi.fn()} />,
    );
    expect(screen.getByText("No one matches your search")).toBeTruthy();
    unmount();
    cleanup();
    show({ archived: true });
    expect(screen.getByText("No archived people")).toBeTruthy();
    cleanup();
    show();
    expect(screen.getByText("No employees yet")).toBeTruthy();
  });

  it("asks the API for the search, archived flag and page", () => {
    show({ q: "deepa", archived: true, page: 2 });
    expect(m.useEmployees).toHaveBeenCalledWith({ q: "deepa", archived: true, page: 2, pageSize: 25 });
    cleanup();
    show();
    expect(m.useEmployees).toHaveBeenLastCalledWith({ q: undefined, archived: undefined, page: 1, pageSize: 25 });
    expect(m.clamp).toHaveBeenCalled();
  });
});

describe("EmployeeDirectory rows", () => {
  it("prints the person, shift, joining date and salary as INR from paise", () => {
    show();
    const row = screen.getByRole("row", { name: /Deepa Rao/ });
    expect(within(row).getByText("deepa@example.com")).toBeTruthy();
    expect(within(row).getByText("Deepa Lead")).toBeTruthy();
    expect(within(row).getByText("Hiring")).toBeTruthy();
    expect(within(row).getByText("1 Apr 2026")).toBeTruthy();
    expect(within(row).getByText("10:00–18:00")).toBeTruthy();
    expect(within(row).getByText(/35,000\.50/)).toBeTruthy();
    expect(within(row).getByText(/\/ monthly/)).toBeTruthy();
  });

  it("uses dashes for missing fields and hides the salary column when not allowed", () => {
    m.useEmployees.mockReturnValue(
      page([emp({ reportsTo: null, designation: null, department: null, shiftStart: null, attendanceStatus: null, presence: null, salaryPaise: null })]),
    );
    show();
    const row = screen.getByRole("row", { name: /Deepa Rao/ });
    expect(within(row).getAllByText("—").length).toBeGreaterThanOrEqual(5);
    cleanup();
    show({ showSalary: false });
    expect(screen.queryByRole("columnheader", { name: "Salary" })).toBeNull();
  });

  it("shows the Now column only to attendance leads", () => {
    show();
    expect(screen.getByRole("columnheader", { name: "Now" })).toBeTruthy();
    cleanup();
    m.role = "RECRUITER";
    show();
    expect(screen.queryByRole("columnheader", { name: "Now" })).toBeNull();
  });

  it("opens the detail when the name is clicked", async () => {
    const user = userEvent.setup();
    const h = show();
    await user.click(screen.getByRole("button", { name: "Deepa Rao" }));
    expect(h.onView).toHaveBeenCalledWith(expect.objectContaining({ id: "e1" }));
  });

  it("offers Edit, Set salary and Move for a recruiter", async () => {
    const user = userEvent.setup();
    const h = show();
    await user.click(screen.getByRole("button", { name: "Actions for Deepa Rao" }));
    await user.click(screen.getByRole("menuitem", { name: /Edit/ }));
    expect(h.onEdit).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Actions for Deepa Rao" }));
    await user.click(screen.getByRole("menuitem", { name: /Set salary/ }));
    expect(h.onSetSalary).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Actions for Deepa Rao" }));
    await user.click(screen.getByRole("menuitem", { name: /Move to another team lead/ }));
    expect(h.onMove).toHaveBeenCalled();
  });

  it("does not offer Move for a team lead and offers only salary when not editable", async () => {
    const user = userEvent.setup();
    m.useEmployees.mockReturnValue(page([emp({ role: "TL" })]));
    show({ canEdit: () => false });
    await user.click(screen.getByRole("button", { name: "Actions for Deepa Rao" }));
    expect(screen.queryByRole("menuitem", { name: /Edit/ })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /Move/ })).toBeNull();
    expect(screen.getByRole("menuitem", { name: /Set salary/ })).toBeTruthy();
  });

  it("has no action menu when nothing is allowed, or in the archived view", () => {
    show({ canEdit: () => false, canSetSalary: () => false });
    expect(screen.queryByRole("button", { name: /Actions for/ })).toBeNull();
    cleanup();
    show({ archived: true });
    expect(screen.queryByRole("button", { name: /Actions for/ })).toBeNull();
  });
});

describe("EmployeeDirectory controls", () => {
  it("searches with the trimmed text on Enter", async () => {
    const user = userEvent.setup();
    const h = show();
    await user.type(screen.getByRole("textbox", { name: "Search employees" }), "  asha {Enter}");
    expect(h.onSearch).toHaveBeenCalledWith("asha");
  });

  it("toggles the archived view only when the caller may", async () => {
    const user = userEvent.setup();
    const onArchived = vi.fn();
    show({ onArchived });
    await user.click(screen.getByRole("button", { name: /Show archived/ }));
    expect(onArchived).toHaveBeenCalledWith(true);
    cleanup();
    show({ onArchived, archived: true });
    const button = screen.getByRole("button", { name: /Show active people/ });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    await user.click(button);
    expect(onArchived).toHaveBeenLastCalledWith(false);
    cleanup();
    show();
    expect(screen.queryByRole("button", { name: /archived/i })).toBeNull();
  });

  it("pages forward from the pager", async () => {
    const user = userEvent.setup();
    m.useEmployees.mockReturnValue(page([emp()], 60));
    const h = show();
    expect(screen.getByText("Showing 1–25 of 60")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(h.onPage).toHaveBeenCalledWith(2);
  });
});
