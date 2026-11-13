// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgencyAccessGate } from "./agency-access-gate";

const mocks = vi.hoisted(() => ({ access: undefined as unknown, pathname: "/clients" }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/lib/agency-access", () => ({ useAgencyAccess: () => ({ data: mocks.access }) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

beforeEach(() => {
  mocks.access = undefined;
  mocks.pathname = "/clients";
});
afterEach(cleanup);

const view = (access: Record<string, unknown>) => {
  mocks.access = { state: "FULL", notice: null, periodEnd: null, nextStateAt: null, canManageSubscription: false, ...access };
  return render(<AgencyAccessGate>Page</AgencyAccessGate>);
};

describe("AgencyAccessGate", () => {
  it("renders just the page until the access state is known", () => {
    render(<AgencyAccessGate>Page</AgencyAccessGate>);
    expect(screen.getByText("Page")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("renders just the page when there is nothing to say", () => {
    view({});
    expect(screen.getByText("Page")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("warns that the trial is ending, with a Choose a plan link for the Owner", () => {
    view({ notice: "TRIAL_ENDING", periodEnd: "2026-10-09T10:00:00.000Z", canManageSubscription: true });
    expect(screen.getByRole("status").textContent).toContain("Your free trial ends on 9 Oct 2026.");
    expect(screen.getByRole("link", { name: "Choose a plan" }).getAttribute("href")).toBe("/subscription");
    expect(screen.getByText("Page")).toBeTruthy();
  });

  it("warns that the plan is ending, with no link for a person who cannot manage it", () => {
    view({ notice: "PLAN_ENDING", periodEnd: "2026-10-09T10:00:00.000Z" });
    expect(screen.getByRole("status").textContent).toContain("Your plan ends on 9 Oct 2026.");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("says in grace when the workspace becomes read only, and offers Renew", () => {
    view({ state: "GRACE", periodEnd: "2026-10-09T10:00:00.000Z", nextStateAt: "2026-10-16T10:00:00.000Z", canManageSubscription: true });
    const text = screen.getByRole("status").textContent ?? "";
    expect(text).toContain("Your plan ended on 9 Oct 2026. Everything still works for now.");
    expect(text).toContain("read only on 16 Oct 2026");
    expect(screen.getByRole("link", { name: "Renew" })).toBeTruthy();
  });

  it("leaves the read-only date out of the grace text when none is known", () => {
    view({ state: "GRACE", periodEnd: "2026-10-09T10:00:00.000Z" });
    expect(screen.getByRole("status").textContent).not.toContain("read only");
  });

  it("explains read-only mode with the suspension date", () => {
    view({ state: "RESTRICTED", nextStateAt: "2026-10-30T10:00:00.000Z" });
    const text = screen.getByRole("status").textContent ?? "";
    expect(text).toContain("the workspace is read only");
    expect(text).toContain("suspended on 30 Oct 2026");
  });

  it("explains read-only mode without a suspension date", () => {
    view({ state: "RESTRICTED" });
    expect(screen.getByRole("status").textContent).not.toContain("suspended on");
  });

  it("replaces the page for a suspended agency and lets the Owner choose a plan", () => {
    view({ state: "SUSPENDED", canManageSubscription: true });
    expect(screen.queryByText("Page")).toBeNull();
    expect(screen.getByText("Your agency is suspended")).toBeTruthy();
    expect(screen.getByText(/Choose a plan to reactivate/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Choose a plan" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Contact support" }).getAttribute("href")).toBe("/support");
  });

  it("tells a non-Owner to ask the Owner", () => {
    view({ state: "SUSPENDED" });
    expect(screen.getByText(/Ask your Owner to choose a plan/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Choose a plan" })).toBeNull();
  });

  it("tells a platform-suspended agency to contact support, with no plan link even for the Owner", () => {
    view({ state: "SUSPENDED", notice: "SUSPENDED_BY_PLATFORM", canManageSubscription: true });
    expect(screen.getByText(/The platform has suspended this agency/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Choose a plan" })).toBeNull();
  });

  it.each(["/subscription", "/subscription/history", "/support"])("keeps %s open while suspended, under a banner", (path) => {
    mocks.pathname = path;
    view({ state: "SUSPENDED", canManageSubscription: true });
    expect(screen.getByText("Page")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Only Subscription and Support are open.");
  });

  it("does not treat a path that only starts with the same letters as open", () => {
    mocks.pathname = "/supportive";
    view({ state: "SUSPENDED" });
    expect(screen.queryByText("Page")).toBeNull();
  });
});
