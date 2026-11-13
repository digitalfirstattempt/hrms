// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "./app-shell";

const mocks = vi.hoisted(() => ({
  user: { role: "MANAGER", agencyId: "a1" } as Record<string, unknown>,
  platformAdmin: false,
  payslips: { enabled: false } as { enabled: boolean } | undefined,
  payslipsArgs: vi.fn(),
  sidebar: vi.fn(),
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => mocks.user }));
vi.mock("@/lib/my-payslips", () => ({
  useMyPayslipsOpen: (enabled: boolean) => {
    mocks.payslipsArgs(enabled);
    return { data: mocks.payslips };
  },
}));
vi.mock("@fa/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@fa/shared")>();
  return { ...actual, isPlatformAdmin: () => mocks.platformAdmin };
});
vi.mock("@/components/shell/attendance-autopilot", () => ({ AttendanceAutopilot: () => <div>Autopilot</div> }));
vi.mock("@/components/shell/app-sidebar", () => ({
  AppSidebar: (props: { sections: { items: { slug: string }[] }[] }) => {
    mocks.sidebar(props);
    return <nav>Sidebar</nav>;
  },
}));
vi.mock("@/components/shell/topbar", () => ({ Topbar: () => <header>Topbar</header> }));
vi.mock("@/components/shell/agency-access-gate", () => ({ AgencyAccessGate: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/ui/sidebar", () => ({
  SidebarProvider: ({ children, defaultOpen, ...rest }: { children: React.ReactNode; defaultOpen: boolean } & Record<string, unknown>) => (
    <div data-testid="provider" data-open={String(defaultOpen)} data-role={String(rest["data-role"])}>{children}</div>
  ),
  SidebarInset: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

beforeEach(() => {
  mocks.user = { role: "MANAGER", agencyId: "a1" };
  mocks.platformAdmin = false;
  mocks.payslips = { enabled: false };
  mocks.payslipsArgs.mockReset();
  mocks.sidebar.mockReset();
});
afterEach(cleanup);

const slugs = () => (mocks.sidebar.mock.calls.at(-1)?.[0].sections as { items: { slug: string }[] }[]).flatMap((s) => s.items.map((i) => i.slug));

describe("AppShell", () => {
  it("wraps the page in the sidebar, topbar and access gate, with the role and default open state", () => {
    render(<AppShell defaultOpen={false}>Page body</AppShell>);
    expect(screen.getByText("Sidebar")).toBeTruthy();
    expect(screen.getByText("Topbar")).toBeTruthy();
    expect(screen.getByText("Autopilot")).toBeTruthy();
    expect(screen.getByText("Page body")).toBeTruthy();
    expect(screen.getByTestId("provider").getAttribute("data-open")).toBe("false");
    expect(screen.getByTestId("provider").getAttribute("data-role")).toBe("MANAGER");
  });

  it("hides My payslips while the Owner's setting is off, and shows it once on", () => {
    render(<AppShell defaultOpen>Page</AppShell>);
    expect(mocks.payslipsArgs).toHaveBeenCalledWith(true);
    expect(slugs()).not.toContain("my-payslips");
    cleanup();
    mocks.payslips = { enabled: true };
    render(<AppShell defaultOpen>Page</AppShell>);
    expect(slugs()).toContain("my-payslips");
  });

  it("does not ask about payslips for a role with no such entry, and treats an unknown answer as off", () => {
    mocks.user = { role: "BOSS", agencyId: "a1" };
    mocks.payslips = undefined;
    render(<AppShell defaultOpen>Page</AppShell>);
    expect(mocks.payslipsArgs).toHaveBeenCalledWith(false);
    expect(slugs()).not.toContain("my-payslips");
  });

  it("hides the platform items from anyone outside the platform agency", () => {
    mocks.user = { role: "BOSS", agencyId: "a1" };
    render(<AppShell defaultOpen>Page</AppShell>);
    expect(slugs().filter((s) => ["platform-dashboard", "agency-registrations", "platform-billing", "platform-usage", "platform-admins"].includes(s))).toEqual([]);
  });

  it("keeps the platform items for a platform admin", () => {
    mocks.user = { role: "BOSS", agencyId: "platform" };
    mocks.platformAdmin = true;
    render(<AppShell defaultOpen>Page</AppShell>);
    expect(slugs().some((s) => s.startsWith("platform") || s === "agency-registrations")).toBe(true);
  });
});
