// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { BillingDueView } from "./billing-due-view";
import { CollectionsView } from "./collections-view";

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "ACCOUNTS",
  due: vi.fn(),
  collections: vi.fn(),
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({ useBillingDue: mocks.due, useCollections: mocks.collections }));
vi.mock("./view-switch", () => ({ InvoicesViewSwitch: () => null }));
vi.mock("./billing-days-dialog", () => ({
  BillingDaysDialog: ({ row, onOpenChange }: { row: { candidate: { name: string } } | null; onOpenChange: (open: boolean) => void }) =>
    row ? (
      <div>
        <p>billing days for {row.candidate.name}</p>
        <button type="button" onClick={() => onOpenChange(false)}>
          close billing days
        </button>
        <button type="button" onClick={() => onOpenChange(true)}>
          keep billing days
        </button>
      </div>
    ) : null,
}));
vi.mock("./collection-follow-up-sheet", () => ({
  FollowUpSheet: ({ row, canWrite, canResolve, onOpenChange }: { row: { number: string } | null; canWrite: boolean; canResolve: boolean; onOpenChange: (open: boolean) => void }) =>
    row ? (
      <div>
        <p>
          follow-up {row.number} write={String(canWrite)} resolve={String(canResolve)}
        </p>
        <button type="button" onClick={() => onOpenChange(false)}>
          close follow-up
        </button>
        <button type="button" onClick={() => onOpenChange(true)}>
          keep follow-up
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

const state = (data: unknown, extra: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...extra });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "ACCOUNTS";
});
afterEach(cleanup);

describe("BillingDueView", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    joiningId: "j1",
    candidate: { name: "Deepa Candidate" },
    requirement: { title: "Cook" },
    client: { name: "Deepa Foods" },
    joiningDate: "2026-09-01",
    billingDays: 30,
    maturesOn: "2026-10-01",
    daysToMaturity: 20,
    feePaise: 8350000,
    status: "UPCOMING",
    blockedReason: null,
    ...over,
  });
  const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 20, dueCount: 4, upcomingCount: 7, ...over });

  beforeEach(() => {
    mocks.due.mockReturnValue(state(page([row()])));
  });

  it("shows No access to a Recruiter", () => {
    mocks.role = "RECRUITER";
    render(<BillingDueView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.due).not.toHaveBeenCalled();
  });

  it("prints the counts and the row with job, client, joining and maturity dates and the fee in INR", () => {
    render(<BillingDueView />);
    expect(screen.getByText("4")).toBeTruthy();
    expect(screen.getByText("7")).toBeTruthy();
    expect(screen.getByText("Deepa Candidate")).toBeTruthy();
    expect(screen.getByText("Cook, Deepa Foods")).toBeTruthy();
    expect(screen.getAllByText(/1 Sep\w* 2026/).length).toBeGreaterThan(0);
    expect(screen.getByText("1 Oct 2026")).toBeTruthy();
    expect(screen.getAllByText("₹83,500").length).toBeGreaterThan(0);
    expect(screen.getByText("in 20 days")).toBeTruthy();
  });

  it.each([
    [0, "today"],
    [1, "in 1 day"],
    [-1, "1 day ago"],
    [-15, "15 days ago"],
  ])("words a maturity %i days away as %s", (days, text) => {
    mocks.due.mockReturnValue(state(page([row({ daysToMaturity: days })])));
    render(<BillingDueView />);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it("highlights a due row, shows a dash for no fee and the reason it is blocked", () => {
    mocks.due.mockReturnValue(state(page([row({ status: "DUE", feePaise: null, blockedReason: "Fee terms are not agreed." })])));
    render(<BillingDueView />);
    expect(screen.getByText("1 Oct 2026").className).toContain("text-warning");
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.getByText("Fee terms are not agreed.")).toBeTruthy();
    expect(screen.getAllByText("Due").length).toBeGreaterThan(0);
  });

  it("Accounts and the Owner can edit the billing days of a placement", async () => {
    const user = userEvent.setup();
    render(<BillingDueView />);
    await user.click(screen.getByRole("button", { name: "Edit billing days for Deepa Candidate" }));
    expect(screen.getByText("billing days for Deepa Candidate")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "keep billing days" }));
    expect(screen.getByText("billing days for Deepa Candidate")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close billing days" }));
    expect(screen.queryByText(/billing days for Deepa Candidate/)).toBeNull();
  });

  it("a Manager reads only: no edit column", () => {
    mocks.role = "MANAGER";
    render(<BillingDueView />);
    expect(screen.queryByRole("button", { name: /Edit billing days/ })).toBeNull();
    expect(screen.queryByText("Edit billing days", { selector: "span.sr-only" })).toBeNull();
  });

  it("filters through the URL and passes the filters to the query", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("q=cook&status=DUE");
    render(<BillingDueView />);
    expect(mocks.due).toHaveBeenCalledWith({ q: "cook", status: "DUE", page: 1, pageSize: 20 });
    await user.click(screen.getByRole("button", { name: "Search billing due" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "All statuses" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ status: null, page: null });
  });

  it("picks a status and ignores an unknown one", async () => {
    const user = userEvent.setup();
    render(<BillingDueView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "Upcoming" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ status: "UPCOMING", page: null });
    cleanup();
    mocks.q = new URLSearchParams("status=NOPE");
    render(<BillingDueView />);
    expect(mocks.due).toHaveBeenLastCalledWith(expect.objectContaining({ status: undefined }));
  });

  it("shows loading, error and both empty states", () => {
    mocks.due.mockReturnValue(state(undefined, { isPending: true }));
    let view = render(<BillingDueView />);
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(3);
    view.unmount();
    mocks.due.mockReturnValue(state(undefined, { error: new ApiError(500, ["Billing due failed."]) }));
    view = render(<BillingDueView />);
    expect(screen.getByText(/Billing due failed/)).toBeTruthy();
    view.unmount();
    mocks.due.mockReturnValue(state(page([])));
    view = render(<BillingDueView />);
    expect(screen.getByText("Nothing to bill")).toBeTruthy();
    view.unmount();
    mocks.q = new URLSearchParams("q=zz");
    render(<BillingDueView />);
    expect(screen.getByText("No placements match these filters")).toBeTruthy();
  });

  it("pages forward and back", async () => {
    const user = userEvent.setup();
    mocks.due.mockReturnValue(state(page([row()], { total: 50, page: 2 })));
    render(<BillingDueView />);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
  });
});

describe("CollectionsView", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    invoiceId: "i1",
    number: "INV-0001",
    clientName: "Deepa Foods",
    dueDate: "2026-10-01",
    standing: "OVERDUE",
    daysOverdue: 43,
    outstandingPaise: 400000,
    debitOwedPaise: 0,
    disputed: false,
    reminders: { count: 0, lastAt: null },
    commitment: null,
    escalation: null,
    ...over,
  });
  const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 20, overdueCount: 6, overduePaise: 4500000, missedCount: 2, escalatedCount: 1, ...over });

  beforeEach(() => {
    mocks.collections.mockReturnValue(state(page([row()])));
  });

  it("shows No access to a Recruiter", () => {
    mocks.role = "RECRUITER";
    render(<CollectionsView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.collections).not.toHaveBeenCalled();
  });

  it("prints the four tiles and the overdue row with days, due day and what is owed", () => {
    render(<CollectionsView />);
    expect(screen.getByText("6")).toBeTruthy();
    expect(screen.getByText("₹45,000")).toBeTruthy();
    expect(screen.getByText("Deepa Foods")).toBeTruthy();
    expect(screen.getAllByText("43 days").length).toBeGreaterThan(0);
    expect(screen.getByText("due 1 Oct 2026")).toBeTruthy();
    expect(screen.getAllByText("₹4,000").length).toBeGreaterThan(0);
    expect(screen.getByText("None sent")).toBeTruthy();
    expect(screen.getByText("No commitment")).toBeTruthy();
  });

  it("says '1 day' for one day overdue", () => {
    mocks.collections.mockReturnValue(state(page([row({ daysOverdue: 1 })])));
    render(<CollectionsView />);
    expect(screen.getAllByText("1 day").length).toBeGreaterThan(0);
  });

  it("shows a standing badge and a dash instead of days for an invoice that is not overdue", () => {
    mocks.collections.mockReturnValue(state(page([row({ standing: "PART_PAID" })])));
    render(<CollectionsView />);
    expect(screen.getAllByText("Part paid").length).toBeGreaterThan(0);
    expect(screen.queryByText("43 days")).toBeNull();
  });

  it("adds the debit note owed to the amount and says so", () => {
    mocks.collections.mockReturnValue(state(page([row({ debitOwedPaise: 118000 })])));
    render(<CollectionsView />);
    expect(screen.getAllByText("₹5,180").length).toBeGreaterThan(0);
    expect(screen.getByText("incl. ₹1,180 debit note")).toBeTruthy();
  });

  it("shows reminders sent with the India time of the last one, or none", () => {
    mocks.collections.mockReturnValue(state(page([row({ reminders: { count: 3, lastAt: "2026-10-05T19:00:00.000Z" } }), row({ invoiceId: "i2", number: "INV-0002", reminders: { count: 1, lastAt: null } })])));
    render(<CollectionsView />);
    expect(screen.getByText("3 sent")).toBeTruthy();
    expect(screen.getByText(/last 6 Oct/)).toBeTruthy();
    expect(screen.getByText("1 sent")).toBeTruthy();
  });

  it("shows the promise with amount and day, Missed in a different badge, Disputed and Escalated", () => {
    mocks.collections.mockReturnValue(
      state(
        page([
          row({ commitment: { missed: false, amountPaise: 300000, promisedOn: "2026-11-20" } }),
          row({ invoiceId: "i2", number: "INV-0002", commitment: { missed: true, amountPaise: 100000, promisedOn: "2026-10-10" }, disputed: true, escalation: { id: "e1" } }),
        ]),
      ),
    );
    render(<CollectionsView />);
    expect(screen.getByText("Promised")).toBeTruthy();
    expect(screen.getByText("Missed")).toBeTruthy();
    expect(screen.getByText("₹3,000 by 20 Nov 2026")).toBeTruthy();
    expect(screen.getByText("₹1,000 by 10 Oct 2026")).toBeTruthy();
    expect(screen.getByText("Disputed")).toBeTruthy();
    expect(screen.getAllByText("Escalated").length).toBe(2);
  });

  it("opens the follow-up sheet with the role's rights and closes it", async () => {
    const user = userEvent.setup();
    render(<CollectionsView />);
    await user.click(screen.getAllByRole("button", { name: "Follow up INV-0001" })[0]);
    expect(screen.getByText("follow-up INV-0001 write=true resolve=false")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "keep follow-up" }));
    expect(screen.getByText(/follow-up INV-0001/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close follow-up" }));
    expect(screen.queryByText(/follow-up INV-0001/)).toBeNull();
  });

  it("gives the Owner write and resolve, and a Manager resolve only", async () => {
    const user = userEvent.setup();
    mocks.role = "BOSS";
    render(<CollectionsView />);
    await user.click(screen.getAllByRole("button", { name: "Follow up INV-0001" })[0]);
    expect(screen.getByText("follow-up INV-0001 write=true resolve=true")).toBeTruthy();
    cleanup();
    mocks.role = "MANAGER";
    render(<CollectionsView />);
    await user.click(screen.getAllByRole("button", { name: "Follow up INV-0001" })[0]);
    expect(screen.getByText("follow-up INV-0001 write=false resolve=true")).toBeTruthy();
  });

  it("filters through the URL and passes the filters to the query", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("q=pune&focus=MISSED");
    render(<CollectionsView />);
    expect(mocks.collections).toHaveBeenCalledWith({ q: "pune", focus: "MISSED", page: 1, pageSize: 20 });
    await user.click(screen.getByRole("button", { name: "Search collections" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by follow-up" }));
    await user.click(await screen.findByRole("option", { name: "All overdue" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ focus: null, page: null });
  });

  it("picks a focus and ignores an unknown one", async () => {
    const user = userEvent.setup();
    render(<CollectionsView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by follow-up" }));
    await user.click(await screen.findByRole("option", { name: "Escalated" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ focus: "ESCALATED", page: null });
    cleanup();
    mocks.q = new URLSearchParams("focus=NOPE");
    render(<CollectionsView />);
    expect(mocks.collections).toHaveBeenLastCalledWith(expect.objectContaining({ focus: undefined }));
  });

  it("shows loading, error and both empty states", () => {
    mocks.collections.mockReturnValue(state(undefined, { isPending: true }));
    let view = render(<CollectionsView />);
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(4);
    view.unmount();
    mocks.collections.mockReturnValue(state(undefined, { error: new ApiError(500, ["Collections failed."]) }));
    view = render(<CollectionsView />);
    expect(screen.getByText(/Collections failed/)).toBeTruthy();
    expect(screen.getAllByText(/Couldn.t load this number/)).toHaveLength(4);
    view.unmount();
    mocks.collections.mockReturnValue(state(page([])));
    view = render(<CollectionsView />);
    expect(screen.getByText("Nothing overdue")).toBeTruthy();
    view.unmount();
    mocks.q = new URLSearchParams("q=zz");
    render(<CollectionsView />);
    expect(screen.getByText("No overdue invoices match these filters")).toBeTruthy();
  });

  it("pages forward and back", async () => {
    const user = userEvent.setup();
    mocks.collections.mockReturnValue(state(page([row()], { total: 50, page: 2 })));
    render(<CollectionsView />);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
  });

  it("keeps within(): the first row has a Follow up button on both layouts", () => {
    render(<CollectionsView />);
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("button", { name: "Follow up INV-0001" })).toHaveLength(2);
  });
});
