// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeesView } from "./employees-view";
import type { Employee, OrgNode } from "./queries";

const m = vi.hoisted(() => ({
  denyAccess: false,
  noItem: false,
  me: { id: "boss", role: "BOSS" } as { id: string; role: string },
  params: new URLSearchParams(),
  setParams: vi.fn(),
  tree: { data: undefined as unknown, isPending: false, error: null as unknown },
  rule: undefined as boolean | undefined,
  useSalaryRule: vi.fn(),
  directory: undefined as unknown as React.ComponentProps<typeof import("./employee-directory").EmployeeDirectory>,
  form: undefined as unknown as React.ComponentProps<typeof import("./employee-form-sheet").EmployeeFormSheet>,
  detail: undefined as unknown as React.ComponentProps<typeof import("./employee-detail-sheet").EmployeeDetailSheet>,
  move: undefined as unknown as React.ComponentProps<typeof import("./move-recruiter-dialog").MoveRecruiterDialog>,
  salary: undefined as unknown as React.ComponentProps<typeof import("./salary-dialog").SalaryDialog>,
}));

vi.mock("@fa/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@fa/shared")>();
  return {
    ...actual,
    canAccess: (...args: Parameters<typeof actual.canAccess>) => !m.denyAccess && actual.canAccess(...args),
    findNavItem: (...args: Parameters<typeof actual.findNavItem>) => (m.noItem ? undefined : actual.findNavItem(...args)),
  };
});
vi.mock("@/lib/session", () => ({ useCurrentUser: () => m.me }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: m.params, page: 1, setParams: m.setParams }) }));
vi.mock("./queries", () => ({
  useOrgTree: () => m.tree,
  useSalaryRule: (enabled: boolean) => {
    m.useSalaryRule(enabled);
    return { data: m.rule === undefined ? undefined : { accountsMayTarget: m.rule } };
  },
}));
vi.mock("./employee-directory", () => ({
  EmployeeDirectory: (p: typeof m.directory) => {
    m.directory = p;
    return <div data-testid="directory" />;
  },
}));
vi.mock("./org-tree", () => ({ OrgTree: () => <div data-testid="tree" /> }));
vi.mock("./employee-form-sheet", () => ({
  EmployeeFormSheet: (p: typeof m.form) => {
    m.form = p;
    return <div data-testid="form" data-open={String(p.open)} data-editing={p.employee?.id ?? ""} />;
  },
}));
vi.mock("./employee-detail-sheet", () => ({
  EmployeeDetailSheet: (p: typeof m.detail) => {
    m.detail = p;
    return <div data-testid="detail" data-history={String(p.canSeeHistory)} data-viewing={p.employee?.id ?? ""} />;
  },
}));
vi.mock("./move-recruiter-dialog", () => ({
  MoveRecruiterDialog: (p: typeof m.move) => {
    m.move = p;
    return <div data-testid="move" data-moving={p.recruiter?.id ?? ""} />;
  },
}));
vi.mock("./salary-dialog", () => ({
  SalaryDialog: (p: typeof m.salary) => {
    m.salary = p;
    return <div data-testid="salary" data-for={p.employee?.id ?? ""} />;
  },
}));

const person = (id: string, role: Employee["role"], over: Record<string, unknown> = {}) => ({ id, role, name: `Deepa ${id}`, archivedAt: null, ...over }) as unknown as Employee;
const node = (id: string, role: OrgNode["role"], reports: OrgNode[] = []) => ({ id, role, name: `Deepa ${id}`, designation: null, reports }) as unknown as OrgNode;
const tree = [node("boss", "BOSS", [node("mgr", "MANAGER", [node("tl", "TL", [node("rec", "RECRUITER")])]), node("acc", "ACCOUNTS")])];

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  m.me = { id: "boss", role: "BOSS" };
  m.params = new URLSearchParams();
  m.tree = { data: tree, isPending: false, error: null };
  m.rule = undefined;
  m.denyAccess = false;
  m.noItem = false;
});
afterEach(cleanup);

describe("EmployeesView layout", () => {
  it("shows the Owner the header, directory and the add button", async () => {
    const user = userEvent.setup();
    render(<EmployeesView />);
    expect(screen.getByRole("heading", { name: "Employees" })).toBeTruthy();
    expect(screen.getByTestId("directory")).toBeTruthy();
    expect(m.form.open).toBe(false);
    await user.click(screen.getByRole("button", { name: /Add employee/ }));
    expect(screen.getByTestId("form").dataset.open).toBe("true");
    expect(screen.getByTestId("form").dataset.editing).toBe("");
  });

  it("disables Add employee until the org tree has loaded", () => {
    m.tree = { data: undefined, isPending: true, error: null };
    render(<EmployeesView />);
    expect((screen.getByRole("button", { name: /Add employee/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("hides add, form sheet and move dialog from roles that cannot manage", () => {
    m.me = { id: "tl", role: "TL" };
    render(<EmployeesView />);
    expect(screen.queryByRole("button", { name: /Add employee/ })).toBeNull();
    expect(screen.queryByTestId("form")).toBeNull();
    expect(screen.queryByTestId("move")).toBeNull();
    expect(m.directory.onArchived).toBeUndefined();
    expect(screen.queryByTestId("salary")).toBeNull();
    expect(m.useSalaryRule).toHaveBeenCalledWith(false);
  });

  it("switches to the org tree and back, keeping the URL in step", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<EmployeesView />);
    await user.click(screen.getByRole("tab", { name: "Org tree" }));
    expect(m.setParams).toHaveBeenCalledWith({ view: "tree" });
    unmount();
    m.params = new URLSearchParams("view=tree");
    render(<EmployeesView />);
    expect(screen.getByTestId("tree")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Directory" }));
    expect(m.setParams).toHaveBeenLastCalledWith({ view: null });
  });

  it("falls back to the directory for an unknown view", () => {
    m.params = new URLSearchParams("view=weird");
    render(<EmployeesView />);
    expect(screen.getByTestId("directory")).toBeTruthy();
  });
});

describe("EmployeesView directory wiring", () => {
  it("passes the URL search and archived flag and writes changes back", () => {
    m.params = new URLSearchParams("q=asha&archived=1");
    render(<EmployeesView />);
    expect(m.directory.q).toBe("asha");
    expect(m.directory.archived).toBe(true);
    m.directory.onSearch("neel");
    expect(m.setParams).toHaveBeenCalledWith({ q: "neel", page: null });
    m.directory.onPage(3);
    expect(m.setParams).toHaveBeenCalledWith({ page: "3" });
    m.directory.onPage(1);
    expect(m.setParams).toHaveBeenCalledWith({ page: null });
    m.directory.onArchived?.(true);
    expect(m.setParams).toHaveBeenCalledWith({ archived: "1", page: null });
    m.directory.onArchived?.(false);
    expect(m.setParams).toHaveBeenCalledWith({ archived: null, page: null });
  });

  it("lets the Owner edit everyone and set any salary, including their own", () => {
    render(<EmployeesView />);
    expect(m.directory.showSalary).toBe(true);
    expect(m.directory.canEdit(person("rec", "RECRUITER"))).toBe(true);
    expect(m.directory.canSetSalary(person("rec", "RECRUITER"))).toBe(true);
    expect(m.directory.canSetSalary(person("boss", "BOSS"))).toBe(true);
  });

  it("limits a Manager to the team leads and recruiters below them and gives no salary", () => {
    m.me = { id: "mgr", role: "MANAGER" };
    render(<EmployeesView />);
    expect(m.directory.showSalary).toBe(false);
    expect(m.directory.canEdit(person("tl", "TL"))).toBe(true);
    expect(m.directory.canEdit(person("acc", "ACCOUNTS"))).toBe(false);
    expect(m.directory.canSetSalary(person("tl", "TL"))).toBe(false);
  });

  it("follows the Owner's rule for Accounts and never lets Accounts set their own", () => {
    m.me = { id: "acc", role: "ACCOUNTS" };
    const { unmount } = render(<EmployeesView />);
    expect(m.useSalaryRule).toHaveBeenCalledWith(true);
    // The rule has not loaded yet, so nothing can be set.
    expect(m.directory.canSetSalary(person("rec", "RECRUITER"))).toBe(false);
    unmount();
    m.rule = true;
    render(<EmployeesView />);
    expect(m.directory.canSetSalary(person("rec", "RECRUITER"))).toBe(true);
    expect(m.directory.canSetSalary(person("acc", "ACCOUNTS"))).toBe(false);
    expect(screen.getByTestId("salary")).toBeTruthy();
  });

  it("opens and closes the edit sheet, move dialog, salary dialog and detail sheet", async () => {
    const { rerender } = render(<EmployeesView />);
    const rec = person("rec", "RECRUITER");
    const act = async (fn: () => void) => {
      const { act: reactAct } = await import("@testing-library/react");
      reactAct(fn);
    };
    await act(() => m.directory.onEdit(rec));
    expect(screen.getByTestId("form").dataset.editing).toBe("rec");
    await act(() => m.form.onOpenChange(false));
    expect(screen.getByTestId("form").dataset.open).toBe("false");

    await act(() => m.directory.onMove(rec));
    expect(screen.getByTestId("move").dataset.moving).toBe("rec");
    await act(() => m.move.onOpenChange(true));
    expect(screen.getByTestId("move").dataset.moving).toBe("rec");
    await act(() => m.move.onOpenChange(false));
    expect(screen.getByTestId("move").dataset.moving).toBe("");

    await act(() => m.directory.onSetSalary(rec));
    expect(screen.getByTestId("salary").dataset.for).toBe("rec");
    await act(() => m.salary.onOpenChange(true));
    expect(screen.getByTestId("salary").dataset.for).toBe("rec");
    await act(() => m.salary.onOpenChange(false));
    expect(screen.getByTestId("salary").dataset.for).toBe("");

    await act(() => m.directory.onView(rec));
    expect(screen.getByTestId("detail").dataset.viewing).toBe("rec");
    await act(() => m.detail.onOpenChange(true));
    expect(screen.getByTestId("detail").dataset.viewing).toBe("rec");
    await act(() => m.detail.onOpenChange(false));
    expect(screen.getByTestId("detail").dataset.viewing).toBe("");
    rerender(<EmployeesView />);
  });

  it("gives the history to people the caller may edit, and to archived people for a manager", async () => {
    const { act } = await import("@testing-library/react");
    m.me = { id: "mgr", role: "MANAGER" };
    render(<EmployeesView />);
    expect(screen.getByTestId("detail").dataset.history).toBe("false");
    act(() => m.directory.onView(person("tl", "TL")));
    expect(screen.getByTestId("detail").dataset.history).toBe("true");
    act(() => m.directory.onView(person("gone", "TL", { archivedAt: "2026-01-01T00:00:00Z" })));
    expect(screen.getByTestId("detail").dataset.history).toBe("true");
    act(() => m.directory.onView(person("acc", "ACCOUNTS")));
    expect(screen.getByTestId("detail").dataset.history).toBe("false");
  });

  it("shows an empty tree to everyone while the tree has no data", () => {
    m.tree = { data: undefined, isPending: true, error: null };
    render(<EmployeesView />);
    expect(m.form.tree).toEqual([]);
  });
});

describe("EmployeesView access", () => {
  it("shows No access naming the role when the nav says the role cannot open the page", () => {
    m.denyAccess = true;
    m.me = { id: "x", role: "RECRUITER" };
    render(<EmployeesView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.getByText(/Recruiter can't open Employees/)).toBeTruthy();
    expect(screen.queryByTestId("directory")).toBeNull();
  });

  it("renders nothing when the module is missing from the nav", () => {
    m.noItem = true;
    const { container } = render(<EmployeesView />);
    expect(container.innerHTML).toBe("");
  });
});
