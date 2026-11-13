// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ExpensesView } from "./expenses-view";

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "ACCOUNTS",
  expenses: vi.fn(),
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({ useExpenses: mocks.expenses, useCreateExpense: () => ({ mutate: vi.fn(), isPending: false, error: null }), useDecideExpense: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }) }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/components/patterns/search-box", () => ({
  SearchBox: ({ onSearch, label }: { onSearch: (v: string) => void; label: string }) => (
    <button type="button" onClick={() => onSearch("cab")}>
      {label}
    </button>
  ),
}));
vi.mock("@/components/patterns/date-filter", () => ({
  DateFilter: ({ onChange, ariaLabel }: { onChange: (v: string) => void; ariaLabel: string }) => (
    <button type="button" onClick={() => onChange("2026-10")}>
      {ariaLabel}
    </button>
  ),
}));

const expense = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  code: 3,
  title: "Cab to Deepa Foods",
  category: "TRAVEL",
  amountPaise: 45050,
  spentOn: "2026-10-05",
  status: "PENDING",
  notes: null,
  canDecide: false,
  submittedBy: { name: "Deepa Recruiter", role: "RECRUITER" },
  history: [],
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 20, totalAmountPaise: 1234500, ...over });
const state = (data: unknown, extra: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...extra });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "ACCOUNTS";
  mocks.expenses.mockReturnValue(state(page([expense()])));
});
afterEach(cleanup);

describe("ExpensesView", () => {
  it("shows No access to a Recruiter and never calls the API", () => {
    mocks.role = "RECRUITER";
    render(<ExpensesView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.expenses).not.toHaveBeenCalled();
  });

  it("lists the expense with its code, category, person, India date and INR amount", () => {
    render(<ExpensesView />);
    expect(screen.getByText("Cab to Deepa Foods")).toBeTruthy();
    expect(screen.getByText(/EXP-0003/)).toBeTruthy();
    expect(screen.getByText("Deepa Recruiter")).toBeTruthy();
    expect(screen.getByText("5 Oct 2026")).toBeTruthy();
    expect(screen.getByText("₹450.50")).toBeTruthy();
    expect(screen.getByText("₹12,345.00")).toBeTruthy();
    expect(screen.getByText("Total (excluding rejected)")).toBeTruthy();
  });

  it("says the total is for the month with a month filter, and drops the note under a status filter", () => {
    mocks.q = new URLSearchParams("month=2026-10&status=APPROVED");
    render(<ExpensesView />);
    expect(screen.getByText("Total for the month")).toBeTruthy();
    expect(mocks.expenses).toHaveBeenCalledWith(expect.objectContaining({ status: "APPROVED", from: expect.any(String), to: expect.any(String) }));
  });

  it("ignores an unknown status in the URL", () => {
    mocks.q = new URLSearchParams("status=BOGUS");
    render(<ExpensesView />);
    expect(mocks.expenses).toHaveBeenCalledWith(expect.objectContaining({ status: undefined, q: undefined }));
  });

  it("only offers Review on rows the API lets the user decide", () => {
    mocks.expenses.mockReturnValue(state(page([expense(), expense({ id: "e2", title: "Lunch", canDecide: true })])));
    render(<ExpensesView />);
    expect(screen.getAllByRole("button", { name: "Review" })).toHaveLength(1);
  });

  it("opens the detail sheet from the title and from Review", async () => {
    const user = userEvent.setup();
    mocks.expenses.mockReturnValue(state(page([expense({ canDecide: true, notes: "Receipt 5" })])));
    render(<ExpensesView />);
    await user.click(screen.getByRole("button", { name: /Cab to Deepa Foods/ }));
    expect(await screen.findByText("Receipt 5")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByText("Receipt 5")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Review" }));
    expect(await screen.findByRole("button", { name: /Approve/ })).toBeTruthy();
  });

  it("opens the log form from the header button", async () => {
    const user = userEvent.setup();
    render(<ExpensesView />);
    await user.click(screen.getByRole("button", { name: /Log expense/ }));
    expect(await screen.findByText(/It stays pending until/)).toBeTruthy();
  });

  it("writes search, status and month to the URL and resets the page", async () => {
    const user = userEvent.setup();
    render(<ExpensesView />);
    await user.click(screen.getByRole("button", { name: "Search expenses" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "cab", page: null });
    await user.click(screen.getByRole("button", { name: "Filter by month spent" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ month: "2026-10", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "Approved" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: "APPROVED", page: null });
  });

  it("clears the status with All statuses", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("status=REJECTED");
    render(<ExpensesView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "All statuses" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: null, page: null });
  });

  it("shows loading rows, the load error and the two empty states", () => {
    mocks.expenses.mockReturnValue(state(undefined, { isPending: true }));
    const view = render(<ExpensesView />);
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
    view.unmount();
    mocks.expenses.mockReturnValue(state(undefined, { error: new ApiError(500, ["Server fell over."]) }));
    const errored = render(<ExpensesView />);
    expect(screen.getByText(/Server fell over/)).toBeTruthy();
    errored.unmount();
    mocks.expenses.mockReturnValue(state(page([])));
    const empty = render(<ExpensesView />);
    expect(screen.getByText("No expenses yet")).toBeTruthy();
    empty.unmount();
    mocks.q = new URLSearchParams("q=zzz");
    render(<ExpensesView />);
    expect(screen.getByText("No expenses match these filters")).toBeTruthy();
  });

  it("goes to the next page through the pager", async () => {
    const user = userEvent.setup();
    mocks.expenses.mockReturnValue(state(page([expense()], { total: 45 })));
    render(<ExpensesView />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
  });

  it("goes back to page 1 and drops ?page", async () => {
    const user = userEvent.setup();
    mocks.expenses.mockReturnValue(state(page([expense()], { total: 45, page: 2 })));
    render(<ExpensesView />);
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: null });
  });
});
