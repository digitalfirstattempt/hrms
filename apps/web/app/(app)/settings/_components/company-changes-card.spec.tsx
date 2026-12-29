// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CompanyChangesCard } from "./company-changes-card";

const hook = vi.hoisted(() => ({ useCompanySettingsChanges: vi.fn() }));
vi.mock("@/app/(app)/invoices/_components/queries", () => hook);

const change = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  changes: [
    { field: "legalName", label: "Legal name", from: null, to: "Deepa Staffing" },
    { field: "bankAccountNumber", label: "Bank account number", from: "****6789", to: "****4321" },
    { field: "terms", label: "Terms", from: "Payment within 30 days.", to: null },
  ],
  changedBy: { id: "u1", name: "Deepa" },
  createdAt: "2026-10-28T20:00:00.000Z",
  ...over,
});
const page = (over: Record<string, unknown> = {}) => ({ items: [change()], total: 1, page: 1, pageSize: 20, ...over });
const result = (data: unknown, extra: Record<string, unknown> = {}) => ({ data, error: null, isPending: false, refetch: vi.fn(), ...extra });

beforeEach(() => {
  installDomPolyfills();
  hook.useCompanySettingsChanges.mockReset();
});
afterEach(cleanup);

describe("CompanyChangesCard (T-2210a)", () => {
  it("shows who, when in India time, and each field before and after, an empty side as Not set", () => {
    hook.useCompanySettingsChanges.mockReturnValue(result(page()));
    render(<CompanyChangesCard />);
    expect(screen.getByText(/Deepa · 29 Oct 2026/)).toBeTruthy();
    const values = (label: string) => screen.getByText(label).parentElement?.querySelector("dd")?.textContent;
    expect(values("Legal name")).toBe("BeforeNot setAfterDeepa Staffing");
    expect(values("Bank account number")).toBe("Before****6789After****4321");
    expect(values("Terms")).toBe("BeforePayment within 30 days.AfterNot set");
    // One page only: no pager.
    expect(screen.queryByRole("button", { name: /Next/ })).toBeNull();
  });

  it("lists one row per save", () => {
    hook.useCompanySettingsChanges.mockReturnValue(result(page({ items: [change(), change({ id: "c2", changes: [] })], total: 2 })));
    render(<CompanyChangesCard />);
    expect(within(screen.getByRole("list")).getAllByRole("listitem")).toHaveLength(2);
  });

  it("says so when nothing was changed yet", () => {
    hook.useCompanySettingsChanges.mockReturnValue(result(page({ items: [], total: 0 })));
    render(<CompanyChangesCard />);
    expect(screen.getByText(/No changes yet/)).toBeTruthy();
  });

  it("shows a placeholder while it loads", () => {
    hook.useCompanySettingsChanges.mockReturnValue(result(undefined, { isPending: true }));
    const { container } = render(<CompanyChangesCard />);
    expect(container.querySelector('[data-slot="skeleton"]')).toBeTruthy();
    expect(screen.queryByText(/No changes yet/)).toBeNull();
  });

  it("shows the load error with a retry that asks again", async () => {
    const refetch = vi.fn();
    hook.useCompanySettingsChanges.mockReturnValue(result(undefined, { error: new ApiError(500, ["The changes could not be read."]), refetch }));
    render(<CompanyChangesCard />);
    expect(screen.getByText("The changes could not be read.")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("pages on the server", async () => {
    hook.useCompanySettingsChanges.mockImplementation((n: number, pageSize: number) => result(page({ total: 21, page: n, pageSize })));
    render(<CompanyChangesCard />);
    expect(hook.useCompanySettingsChanges).toHaveBeenLastCalledWith(1, 20);
    await userEvent.setup().click(screen.getByRole("button", { name: /Next/ }));
    expect(hook.useCompanySettingsChanges).toHaveBeenLastCalledWith(2, 20);
  });
});
