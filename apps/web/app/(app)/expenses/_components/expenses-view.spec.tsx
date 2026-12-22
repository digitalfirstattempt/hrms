// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExpensesView } from "./expenses-view";

const nav = vi.hoisted(() => ({ replace: vi.fn(), search: "" }));
vi.mock("@/lib/permissions", () => ({ useCan: () => true }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/expenses",
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "ACCOUNTS" }) }));
const useExpenses = vi.hoisted(() => vi.fn());
vi.mock("./queries", async (load) => ({ ...(await load<object>()), useExpenses }));

beforeEach(() => {
  useExpenses.mockReturnValue({ data: { items: [], total: 0, totalPaise: 0, page: 1, pageSize: 20 }, isPending: false, isFetching: false, error: null });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ExpensesView: the dashboard's Approved this month link (T-2507)", () => {
  it("lists by the month of approval, says so, and clears back to every expense", async () => {
    nav.search = "approved=2026-12";
    render(<ExpensesView />);
    expect(useExpenses.mock.lastCall?.[0]).toMatchObject({ approvedMonth: "2026-12", from: undefined, to: undefined });
    expect(screen.getByText("Approved in December 2026")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Approved in December 2026 filter/ }));
    expect(nav.replace.mock.lastCall?.[0]).toBe("/expenses");
  });

  it.each(["", "approved=2026-13", "approved=x"])("sends no approval month for %j", (search) => {
    nav.search = search;
    render(<ExpensesView />);
    expect(useExpenses.mock.lastCall?.[0].approvedMonth).toBeUndefined();
    expect(screen.queryByText("Showing")).toBeNull();
  });
});
