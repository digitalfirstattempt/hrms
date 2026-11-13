// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployeeDetailSheet } from "./employee-detail-sheet";
import type { Employee } from "./queries";

const m = vi.hoisted(() => ({ me: { id: "boss", role: "BOSS" } as { id: string; role: string }, assets: undefined as unknown, deployments: undefined as unknown }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => m.me }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./employee-assets", () => ({
  EmployeeAssets: (p: Record<string, unknown>) => {
    m.assets = p;
    return <div data-testid="assets" />;
  },
}));
vi.mock("./employee-deployments", () => ({
  EmployeeDeployments: (p: Record<string, unknown>) => {
    m.deployments = p;
    return <div data-testid="deployments" />;
  },
}));
vi.mock("./employee-documents", () => ({ EmployeeDocuments: () => <div data-testid="documents" /> }));
vi.mock("./employee-identity", () => ({ EmployeeIdentity: () => <div data-testid="identity" /> }));
vi.mock("./employee-history", () => ({ EmployeeHistory: () => <div data-testid="history" /> }));
vi.mock("./employee-mfa-reset", () => ({ EmployeeMfaReset: () => <div data-testid="mfa" /> }));
vi.mock("./employee-record-access", () => ({ EmployeeRecordAccess: () => <div data-testid="access" /> }));

const emp = (over: Record<string, unknown> = {}) =>
  ({
    id: "rec",
    name: "Deepa Rao",
    email: "rec@example.com",
    role: "RECRUITER",
    reportsTo: { id: "tl", name: "Deepa Lead" },
    designation: "Sourcer",
    department: "Hiring",
    branch: "Pune",
    employeeType: "FULL_TIME",
    joiningDate: "2026-04-01",
    archivedAt: null,
    recordScope: null,
    ...over,
  }) as unknown as Employee;
const onOpenChange = vi.fn();
const show = (employee: Employee | null, canSeeHistory = true) => render(<EmployeeDetailSheet employee={employee} canSeeHistory={canSeeHistory} onOpenChange={onOpenChange} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  m.me = { id: "boss", role: "BOSS" };
});
afterEach(cleanup);

describe("EmployeeDetailSheet", () => {
  it("renders nothing while no one is selected", () => {
    show(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("prints the profile fields with dashes for missing ones", () => {
    show(emp({ reportsTo: null, designation: null, department: null, branch: null, joiningDate: null }));
    expect(screen.getByRole("heading", { name: "Deepa Rao" })).toBeTruthy();
    expect(screen.getByText("rec@example.com")).toBeTruthy();
    expect(screen.getByText("Full time")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBe(5);
  });

  it("prints reporting line, designation, branch and the joining date", () => {
    show(emp());
    expect(screen.getByText("Deepa Lead")).toBeTruthy();
    expect(screen.getByText("Sourcer")).toBeTruthy();
    expect(screen.getByText("Pune")).toBeTruthy();
    expect(screen.getByText("1 Apr 2026")).toBeTruthy();
  });

  it("gives the Owner every section for an active person, with Profile, Assets and Deployment tabs", async () => {
    const user = userEvent.setup();
    show(emp());
    expect(screen.getByTestId("identity")).toBeTruthy();
    expect(screen.getByTestId("documents")).toBeTruthy();
    expect(screen.getByTestId("access")).toBeTruthy();
    expect(screen.getByTestId("mfa")).toBeTruthy();
    expect(screen.getByTestId("history")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Assets" }));
    expect(m.assets).toMatchObject({ employeeId: "rec", employeeName: "Deepa Rao", mayManage: true, mayAssign: true });
    await user.click(screen.getByRole("tab", { name: "Deployment" }));
    expect(m.deployments).toMatchObject({ employeeId: "rec", mayWrite: true, maySeeSettlement: true });
  });

  it("hides history without permission", () => {
    show(emp(), false);
    expect(screen.queryByTestId("history")).toBeNull();
  });

  it("gives an archived person no record access, no MFA reset and no new assignments, only Take back", async () => {
    const user = userEvent.setup();
    show(emp({ archivedAt: "2026-01-01T00:00:00Z" }));
    expect(screen.queryByTestId("access")).toBeNull();
    expect(screen.queryByTestId("mfa")).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Assets" }));
    expect(m.assets).toMatchObject({ mayManage: true, mayAssign: false });
    await user.click(screen.getByRole("tab", { name: "Deployment" }));
    expect(m.deployments).toMatchObject({ mayWrite: false });
  });

  it("does not offer the Owner a two-step reset for themselves", () => {
    show(emp({ id: "boss", role: "BOSS" }));
    expect(screen.queryByTestId("mfa")).toBeNull();
    expect(screen.getByTestId("access")).toBeTruthy();
  });

  it("shows a Recruiter their own profile with an Assets tab but no admin sections", async () => {
    const user = userEvent.setup();
    m.me = { id: "rec", role: "RECRUITER" };
    show(emp(), false);
    expect(screen.getByRole("tab", { name: "Assets" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Deployment" })).toBeNull();
    expect(screen.queryByTestId("access")).toBeNull();
    expect(screen.queryByTestId("mfa")).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Assets" }));
    expect(m.assets).toMatchObject({ mayManage: false, mayAssign: false });
  });

  it("shows a Recruiter someone else's profile as a plain page with no tabs", () => {
    m.me = { id: "rec", role: "RECRUITER" };
    show(emp({ id: "other" }), false);
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByText("rec@example.com")).toBeTruthy();
  });

  it("gives Accounts the Deployment tab read-only, with the settlement but no write", async () => {
    const user = userEvent.setup();
    m.me = { id: "acc", role: "ACCOUNTS" };
    show(emp(), false);
    expect(screen.queryByRole("tab", { name: "Assets" })).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Deployment" }));
    expect(m.deployments).toMatchObject({ mayWrite: false, maySeeSettlement: true });
  });

  it("gives a Manager with history rights the Assets tab", () => {
    m.me = { id: "mgr", role: "MANAGER" };
    show(emp(), true);
    expect(screen.getByRole("tab", { name: "Assets" })).toBeTruthy();
    cleanup();
    show(emp(), false);
    expect(screen.queryByRole("tab", { name: "Assets" })).toBeNull();
  });
});
