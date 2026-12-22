// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgencyAccessGate } from "./agency-access-gate";

const mocks = vi.hoisted(() => ({ data: undefined as unknown, pathname: "/invoices" }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/lib/agency-access", () => ({ useAgencyAccess: () => ({ data: mocks.data }) }));

const access = (over: Record<string, unknown> = {}) => ({
  state: "FULL",
  notice: null,
  periodEnd: "2026-12-28T00:00:00.000Z",
  nextStateAt: null,
  nextState: null,
  canManageSubscription: true,
  ...over,
});
const page = (
  <AgencyAccessGate>
    <input aria-label="Page field" />
  </AgencyAccessGate>
);
const field = () => screen.queryByLabelText<HTMLInputElement>("Page field");

beforeEach(() => {
  mocks.data = undefined;
  mocks.pathname = "/invoices";
});
afterEach(cleanup);

describe("AgencyAccessGate", () => {
  it.each([
    ["nothing to say", access()],
    ["a banner", access({ notice: "PLAN_ENDING" })],
  ])("keeps the page and what was typed in it when the state arrives with %s (T-2507c)", (_, data) => {
    const { rerender } = render(page);
    const before = field();
    fireEvent.change(before!, { target: { value: "Deepa" } });
    mocks.data = data;
    rerender(<AgencyAccessGate><input aria-label="Page field" /></AgencyAccessGate>);
    expect(field()).toBe(before);
    expect(field()?.value).toBe("Deepa");
  });

  it("shows no banner while the state loads or when there is nothing to say", () => {
    const { rerender } = render(page);
    expect(screen.queryByRole("status")).toBeNull();
    mocks.data = access();
    rerender(<AgencyAccessGate><input aria-label="Page field" /></AgencyAccessGate>);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows the read-only banner, with the way to renew only for the Owner", () => {
    mocks.data = access({ state: "RESTRICTED" });
    render(page);
    expect(screen.getByRole("status").textContent).toContain("read only");
    expect(screen.getByRole("link", { name: "Renew" })).toBeTruthy();
    cleanup();
    mocks.data = access({ state: "RESTRICTED", canManageSubscription: false });
    render(page);
    expect(screen.queryByRole("link", { name: "Renew" })).toBeNull();
  });

  it("replaces every page but Subscription and Support while the agency is suspended", () => {
    mocks.data = access({ state: "SUSPENDED" });
    render(page);
    expect(field()).toBeNull();
    expect(screen.getByText("Your agency is suspended")).toBeTruthy();
    cleanup();
    mocks.pathname = "/support";
    render(page);
    expect(field()).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Only Subscription and Support are open");
  });
});
