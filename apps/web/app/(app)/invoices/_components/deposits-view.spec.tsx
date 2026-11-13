// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DepositsView } from "./deposits-view";

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "ACCOUNTS",
  deposits: vi.fn(),
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({ useDeposits: mocks.deposits }));
vi.mock("./view-switch", () => ({ InvoicesViewSwitch: () => null }));
vi.mock("./open-deposit-form", () => ({
  OpenDepositForm: ({ onDone }: { onDone: () => void }) => (
    <div>
      <p>open deposit form</p>
      <button type="button" onClick={onDone}>
        finish form
      </button>
    </div>
  ),
}));
vi.mock("./deposit-ledger-sheet", () => ({
  DepositLedgerSheet: ({ deposit, onOpenChange }: { deposit: { id: string; title: string } | null; onOpenChange: (open: boolean) => void }) =>
    deposit ? (
      <div>
        <p>ledger of {deposit.title}</p>
        <button type="button" onClick={() => onOpenChange(false)}>
          close ledger
        </button>
        <button type="button" onClick={() => onOpenChange(true)}>
          keep ledger
        </button>
      </div>
    ) : null,
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/components/patterns/search-box", () => ({
  SearchBox: ({ onSearch, label }: { onSearch: (v: string) => void; label: string }) => (
    <button type="button" onClick={() => onSearch("deepa")}>
      {label}
    </button>
  ),
}));

const row = (over: Record<string, unknown> = {}) => ({
  id: "d1",
  clientName: "Deepa Foods",
  title: "Staffing deposit",
  agreementTitle: "MSA 2026",
  kind: "SECURITY_DEPOSIT",
  status: "OPEN",
  balancePaise: 5000050,
  openedBy: { name: "Deepa Accounts" },
  createdAt: "2026-10-05T19:00:00.000Z",
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 20, heldPaise: 12300000, openCount: 3, ...over });
const state = (data: unknown, extra: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...extra });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "ACCOUNTS";
  mocks.deposits.mockReturnValue(state(page([row()])));
});
afterEach(cleanup);

describe("DepositsView", () => {
  it("shows No access to a Recruiter", () => {
    mocks.role = "RECRUITER";
    render(<DepositsView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.deposits).not.toHaveBeenCalled();
  });

  it("prints the held total and open count, and the row with the contract, kind, who and India time", () => {
    render(<DepositsView />);
    expect(screen.getByText("₹1,23,000")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getAllByText("Deepa Foods").length).toBeGreaterThan(0);
    expect(screen.getByText("Staffing deposit · MSA 2026")).toBeTruthy();
    expect(screen.getByText("₹50,000.50")).toBeTruthy();
    expect(screen.getByText(/Deepa Accounts · 6 Oct 2026/)).toBeTruthy();
    expect(screen.getAllByText("Open").length).toBeGreaterThan(0);
  });

  it("leaves out the contract when there is none and shows a closed deposit as Closed", () => {
    mocks.deposits.mockReturnValue(state(page([row({ agreementTitle: null, status: "CLOSED", kind: "ADVANCE" })])));
    render(<DepositsView />);
    expect(screen.getByText("Staffing deposit")).toBeTruthy();
    expect(screen.getAllByText("Closed").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Advance").length).toBeGreaterThan(0);
  });

  it("Accounts and the Owner can add a deposit; a Manager only reads", async () => {
    const user = userEvent.setup();
    render(<DepositsView />);
    await user.click(screen.getByRole("button", { name: "Add deposit" }));
    expect(screen.getByText("open deposit form")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "finish form" }));
    expect(screen.queryByText("open deposit form")).toBeNull();
    cleanup();
    mocks.role = "MANAGER";
    render(<DepositsView />);
    expect(screen.queryByRole("button", { name: "Add deposit" })).toBeNull();
  });

  it("opens and closes the ledger of a row, from the current list data", async () => {
    const user = userEvent.setup();
    render(<DepositsView />);
    await user.click(screen.getByRole("button", { name: "Open ledger of Staffing deposit for Deepa Foods" }));
    expect(screen.getByText("ledger of Staffing deposit")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "keep ledger" }));
    expect(screen.getByText("ledger of Staffing deposit")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close ledger" }));
    expect(screen.queryByText(/ledger of Staffing deposit/)).toBeNull();
  });

  it("passes the filters from the URL to the query and ignores unknown ones", () => {
    mocks.q = new URLSearchParams("q=pune&kind=ADVANCE&status=CLOSED");
    render(<DepositsView />);
    expect(mocks.deposits).toHaveBeenCalledWith({ q: "pune", kind: "ADVANCE", status: "CLOSED", page: 1, pageSize: 20 });
    cleanup();
    mocks.q = new URLSearchParams("kind=NOPE&status=NOPE");
    render(<DepositsView />);
    expect(mocks.deposits).toHaveBeenLastCalledWith({ q: undefined, kind: undefined, status: undefined, page: 1, pageSize: 20 });
  });

  it("writes search, kind and status to the URL, and clears them", async () => {
    const user = userEvent.setup();
    render(<DepositsView />);
    await user.click(screen.getByRole("button", { name: "Search deposits" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by kind" }));
    await user.click(await screen.findByRole("option", { name: "Advance" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ kind: "ADVANCE", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "Closed" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ status: "CLOSED", page: null });
    cleanup();
    mocks.q = new URLSearchParams("kind=ADVANCE&status=CLOSED");
    render(<DepositsView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by kind" }));
    await user.click(await screen.findByRole("option", { name: "All kinds" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ kind: null, page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "All statuses" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ status: null, page: null });
  });

  it("shows loading, error and both empty states", () => {
    mocks.deposits.mockReturnValue(state(undefined, { isPending: true }));
    let view = render(<DepositsView />);
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(3);
    view.unmount();
    mocks.deposits.mockReturnValue(state(undefined, { error: new ApiError(500, ["Deposits failed."]) }));
    view = render(<DepositsView />);
    expect(screen.getByText(/Deposits failed/)).toBeTruthy();
    expect(screen.getAllByText(/Couldn.t load this number/)).toHaveLength(2);
    view.unmount();
    mocks.deposits.mockReturnValue(state(page([])));
    view = render(<DepositsView />);
    expect(screen.getByText("No deposits yet")).toBeTruthy();
    view.unmount();
    mocks.q = new URLSearchParams("q=zz");
    render(<DepositsView />);
    expect(screen.getByText("No deposits match these filters")).toBeTruthy();
  });

  it("pages forward and back", async () => {
    const user = userEvent.setup();
    mocks.deposits.mockReturnValue(state(page([row()], { total: 50, page: 2 })));
    render(<DepositsView />);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
  });
});
