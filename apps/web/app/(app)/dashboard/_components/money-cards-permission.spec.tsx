// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PendingPayments } from "./pending-payments";
import { ReceivablePayable } from "./receivable-payable";
import { RevenueChart } from "./revenue-chart";
import { TrendChart } from "./trend-chart";

const mocks = vi.hoisted(() => ({
  role: "MANAGER",
  can: vi.fn(),
  usePendingInvoices: vi.fn(),
  usePaymentTotals: vi.fn(),
  useRevenueChart: vi.fn(),
  useDashboardTrends: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/permissions", () => ({ useCan: mocks.can }));
vi.mock("./manager-queries", () => mocks);
vi.mock("./revenue-queries", () => mocks);
vi.mock("./trend-queries", () => mocks);

beforeEach(() => {
  for (const hook of [mocks.usePendingInvoices, mocks.usePaymentTotals, mocks.useRevenueChart, mocks.useDashboardTrends]) {
    hook.mockReset().mockReturnValue({ data: undefined, isPending: true, isError: false });
  }
});
afterEach(cleanup);

/** A card whose page the Owner switched off for the person draws nothing and asks the API for nothing (T-2508). */
describe("dashboard money cards follow the permission", () => {
  it.each([
    ["RevenueChart", RevenueChart, mocks.useRevenueChart, "invoices", "MANAGER"],
    ["PendingPayments", PendingPayments, mocks.usePendingInvoices, "invoices", "MANAGER"],
    ["ReceivablePayable", ReceivablePayable, mocks.usePaymentTotals, "payments", "MANAGER"],
    ["TrendChart (Accounts: revenue)", TrendChart, mocks.useDashboardTrends, "invoices", "ACCOUNTS"],
  ])("%s", (_name, Card, query, module, role) => {
    mocks.role = role;
    mocks.can.mockImplementation((m: string) => m !== module);
    const { container } = render(<Card />);
    expect(container.innerHTML).toBe("");
    expect(query).toHaveBeenCalledWith(false);
    cleanup();
    mocks.can.mockReturnValue(true);
    render(<Card />);
    expect(query).toHaveBeenLastCalledWith(true);
  });

  it("keeps a Manager's trend, which is submissions and joinings, without Invoices", () => {
    mocks.role = "MANAGER";
    mocks.can.mockReturnValue(false);
    render(<TrendChart />);
    expect(mocks.useDashboardTrends).toHaveBeenCalledWith(true);
  });
});
