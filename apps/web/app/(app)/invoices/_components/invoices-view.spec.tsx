// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InvoicesView } from "./invoices-view";

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "ACCOUNTS",
  invoices: vi.fn(),
  settings: vi.fn(),
  quick: vi.fn(),
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({ useInvoices: mocks.invoices, useCompanySettings: mocks.settings }));
vi.mock("./view-switch", () => ({ InvoicesViewSwitch: () => null }));
vi.mock("@/lib/quick-action", () => ({ useOpenCreateFromUrl: (can: boolean, open: () => void) => mocks.quick(can, open) }));
vi.mock("./raise-invoice-sheet", () => ({
  RaiseInvoiceSheet: ({ open, onOpenChange, settingsMissing, onRaised }: { open: boolean; onOpenChange: (o: boolean) => void; settingsMissing: boolean; onRaised: (i: { id: string }) => void }) =>
    open ? (
      <div>
        <p>raise sheet missing={String(settingsMissing)}</p>
        <button type="button" onClick={() => onRaised({ id: "i9" })}>
          raised i9
        </button>
        <button type="button" onClick={() => onOpenChange(false)}>
          close raise
        </button>
      </div>
    ) : null,
}));
vi.mock("./company-settings-sheet", () => ({
  CompanySettingsSheet: ({ open, onOpenChange, role }: { open: boolean; onOpenChange: (o: boolean) => void; role: string }) =>
    open ? (
      <div>
        <p>settings sheet for {role}</p>
        <button type="button" onClick={() => onOpenChange(false)}>
          close settings
        </button>
      </div>
    ) : null,
}));
vi.mock("./invoice-detail-sheet", () => ({
  InvoiceDetailSheet: ({ id, canWrite, onOpenChange, onVoid }: { id: string | null; canWrite: boolean; onOpenChange: (o: boolean) => void; onVoid: (i: { number: string }) => void }) =>
    id ? (
      <div>
        <p>
          detail {id} write={String(canWrite)}
        </p>
        <button type="button" onClick={() => onVoid({ number: "INV-V" })}>
          void from detail
        </button>
        <button type="button" onClick={() => onOpenChange(false)}>
          close detail
        </button>
        <button type="button" onClick={() => onOpenChange(true)}>
          keep detail
        </button>
      </div>
    ) : null,
}));
vi.mock("./void-invoice-dialog", () => ({
  VoidInvoiceDialog: ({ invoice, onOpenChange }: { invoice: { number: string } | null; onOpenChange: (o: boolean) => void }) =>
    invoice ? (
      <div>
        <p>void dialog {invoice.number}</p>
        <button type="button" onClick={() => onOpenChange(false)}>
          close void
        </button>
        <button type="button" onClick={() => onOpenChange(true)}>
          keep void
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
vi.mock("@/components/patterns/date-filter", () => ({
  DateFilter: ({ onChange, ariaLabel }: { onChange: (v: string) => void; ariaLabel: string }) => (
    <button type="button" onClick={() => onChange("2026-10")}>
      {ariaLabel}
    </button>
  ),
}));

const invoice = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  number: "INV/26-27/0004",
  kind: "PLACEMENT",
  billingMonth: null,
  site: null,
  costCentre: null,
  client: { name: "Deepa Foods" },
  invoiceDate: "2026-10-01",
  dueDate: "2026-10-31",
  totalPaise: 11800000,
  outstandingPaise: 5900000,
  standing: "OPEN",
  lineCount: 1,
  firstLine: { candidateName: "Deepa Candidate", requirementTitle: "Cook" },
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 20, invoicedPaise: 50000000, outstandingPaise: 12345600, ...over });
const state = (data: unknown, extra: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...extra });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "ACCOUNTS";
  mocks.invoices.mockReturnValue(state(page([invoice()])));
  mocks.settings.mockReturnValue({ data: { gstin: "27AAPFU0939F1ZV", state: "Maharashtra" } });
});
afterEach(cleanup);

describe("InvoicesView access", () => {
  it("shows No access to a Recruiter and never calls the API", () => {
    mocks.role = "RECRUITER";
    render(<InvoicesView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.invoices).not.toHaveBeenCalled();
  });

  it("Accounts can raise and open Company GST; a Manager can read the GST card but not raise", () => {
    render(<InvoicesView />);
    expect(screen.getByRole("button", { name: /Raise invoice/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Company GST/ })).toBeTruthy();
    cleanup();
    mocks.role = "MANAGER";
    render(<InvoicesView />);
    expect(screen.queryByRole("button", { name: /Raise invoice/ })).toBeNull();
  });

  it("only asks for the company settings when the role may read them", () => {
    mocks.role = "MANAGER";
    render(<InvoicesView />);
    expect(mocks.settings).toHaveBeenCalledWith(expect.any(Boolean));
  });

  it("registers the quick action only for roles that raise invoices, and it opens the raise sheet", () => {
    render(<InvoicesView />);
    expect(mocks.quick).toHaveBeenCalledWith(true, expect.any(Function));
    act(() => (mocks.quick.mock.calls[0]?.[1] as () => void)());
    expect(screen.getByText(/raise sheet/)).toBeTruthy();
    cleanup();
    mocks.role = "MANAGER";
    render(<InvoicesView />);
    expect(mocks.quick).toHaveBeenLastCalledWith(false, expect.any(Function));
  });
});

describe("InvoicesView list", () => {
  it("prints the two totals and a placement row with its candidate, job, dates and INR amounts", () => {
    render(<InvoicesView />);
    expect(screen.getByText("₹5,00,000")).toBeTruthy();
    expect(screen.getByText("₹1,23,456")).toBeTruthy();
    expect(screen.getAllByText("Deepa Foods").length).toBeGreaterThan(0);
    expect(screen.getByText("INV/26-27/0004")).toBeTruthy();
    expect(screen.getByText(/Deepa Candidate, Cook/)).toBeTruthy();
    expect(screen.getAllByText("1 Oct 2026").length).toBeGreaterThan(0);
    expect(screen.getAllByText("₹1,18,000").length).toBeGreaterThan(0);
    expect(screen.getAllByText("₹59,000").length).toBeGreaterThan(0);
  });

  it("adds '+N more' for several lines, the staffing month, the site and the cost centre", () => {
    mocks.invoices.mockReturnValue(
      state(
        page([
          invoice({ lineCount: 3 }),
          invoice({ id: "i2", number: "INV-S", kind: "STAFFING", billingMonth: "2026-09-01", site: "Pune plant", costCentre: "CC-7", firstLine: null }),
        ]),
      ),
    );
    render(<InvoicesView />);
    expect(screen.getByText(/\+2 more/)).toBeTruthy();
    expect(screen.getByText(/Staffing September 2026/)).toBeTruthy();
    expect(screen.getByText(/Pune plant/)).toBeTruthy();
    expect(screen.getByText(/CC-7/)).toBeTruthy();
  });

  it("marks an overdue due date in red", () => {
    mocks.invoices.mockReturnValue(state(page([invoice({ standing: "OVERDUE" })])));
    render(<InvoicesView />);
    expect(screen.getAllByText("31 Oct 2026")[0].className).toContain("text-danger");
  });

  it("opens the detail sheet from a row and closes it, then opens the void dialog from it", async () => {
    const user = userEvent.setup();
    render(<InvoicesView />);
    await user.click(screen.getByRole("button", { name: /INV\/26-27\/0004/ }));
    expect(screen.getByText("detail i1 write=true")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "keep detail" }));
    expect(screen.getByText(/detail i1/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "void from detail" }));
    expect(screen.getByText("void dialog INV-V")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "keep void" }));
    expect(screen.getByText("void dialog INV-V")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close void" }));
    expect(screen.queryByText(/void dialog/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "close detail" }));
    expect(screen.queryByText(/detail i1/)).toBeNull();
  });

  it("a Manager's detail sheet is read only", async () => {
    const user = userEvent.setup();
    mocks.role = "MANAGER";
    render(<InvoicesView />);
    await user.click(screen.getByRole("button", { name: /INV\/26-27\/0004/ }));
    expect(screen.getByText("detail i1 write=false")).toBeTruthy();
  });

  it("raising an invoice opens its detail sheet and the sheet can be closed", async () => {
    const user = userEvent.setup();
    render(<InvoicesView />);
    await user.click(screen.getByRole("button", { name: /Raise invoice/ }));
    expect(screen.getByText("raise sheet missing=false")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "raised i9" }));
    expect(screen.getByText("detail i9 write=true")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close raise" }));
    expect(screen.queryByText(/raise sheet/)).toBeNull();
  });
});

describe("InvoicesView GST details banner", () => {
  it("warns the Owner and offers Set GST details", async () => {
    const user = userEvent.setup();
    mocks.role = "BOSS";
    mocks.settings.mockReturnValue({ data: { gstin: null, state: "Maharashtra" } });
    render(<InvoicesView />);
    expect(screen.getByRole("status").textContent).toContain("GSTIN and state are not set");
    expect(screen.getByRole("status").textContent).not.toContain("Ask the Owner");
    await user.click(screen.getByRole("button", { name: "Set GST details" }));
    expect(screen.getByText("settings sheet for BOSS")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "close settings" }));
    expect(screen.queryByText(/settings sheet/)).toBeNull();
  });

  it("tells Accounts to ask the Owner and offers no edit button", () => {
    mocks.settings.mockReturnValue({ data: { gstin: "27AAPFU0939F1ZV", state: null } });
    render(<InvoicesView />);
    expect(screen.getByRole("status").textContent).toContain("Ask the Owner to set them.");
    expect(screen.queryByRole("button", { name: "Set GST details" })).toBeNull();
  });

  it("shows no banner when both are set, or while settings are loading, and the Company GST button opens the sheet", async () => {
    const user = userEvent.setup();
    render(<InvoicesView />);
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
    mocks.settings.mockReturnValue({ data: undefined });
    render(<InvoicesView />);
    expect(screen.queryByRole("status")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Company GST/ }));
    expect(screen.getByText("settings sheet for ACCOUNTS")).toBeTruthy();
  });

  it("tells the raise sheet when the GST details are missing", async () => {
    const user = userEvent.setup();
    mocks.settings.mockReturnValue({ data: { gstin: null, state: null } });
    render(<InvoicesView />);
    await user.click(screen.getByRole("button", { name: /Raise invoice/ }));
    expect(screen.getByText("raise sheet missing=true")).toBeTruthy();
  });
});

describe("InvoicesView filters, states and paging", () => {
  it("passes every filter from the URL to the query in India month bounds", () => {
    mocks.q = new URLSearchParams("q=pune&standing=OVERDUE&costCentre=CC-7&month=2026-10");
    render(<InvoicesView />);
    expect(mocks.invoices).toHaveBeenCalledWith({
      q: "pune",
      standing: "OVERDUE",
      costCentre: "CC-7",
      from: expect.any(String),
      to: expect.any(String),
      page: 1,
      pageSize: 20,
    });
    expect(screen.getByText("Invoiced (matching)")).toBeTruthy();
    expect(screen.getByText("Outstanding (matching)")).toBeTruthy();
  });

  it("ignores an unknown standing", () => {
    mocks.q = new URLSearchParams("standing=NOPE");
    render(<InvoicesView />);
    expect(mocks.invoices).toHaveBeenLastCalledWith(expect.objectContaining({ standing: undefined, from: undefined, to: undefined, q: undefined, costCentre: undefined }));
  });

  it("writes search, cost centre, standing and month to the URL, and clears the standing", async () => {
    const user = userEvent.setup();
    render(<InvoicesView />);
    await user.click(screen.getByRole("button", { name: "Search invoices" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("button", { name: "Filter by cost centre" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ costCentre: "deepa", page: null });
    await user.click(screen.getByRole("button", { name: "Filter by invoice month" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ month: "2026-10", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "Overdue" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ standing: "OVERDUE", page: null });
    cleanup();
    mocks.q = new URLSearchParams("standing=OVERDUE");
    render(<InvoicesView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(await screen.findByRole("option", { name: "All statuses" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ standing: null, page: null });
  });

  it("shows loading, error and the three empty states", () => {
    mocks.invoices.mockReturnValue(state(undefined, { isPending: true }));
    let view = render(<InvoicesView />);
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(3);
    view.unmount();
    mocks.invoices.mockReturnValue(state(undefined, { error: new ApiError(500, ["Invoices failed."]) }));
    view = render(<InvoicesView />);
    expect(screen.getByText(/Invoices failed/)).toBeTruthy();
    expect(screen.getAllByText(/Couldn.t load this number/)).toHaveLength(2);
    view.unmount();
    mocks.invoices.mockReturnValue(state(page([])));
    view = render(<InvoicesView />);
    expect(screen.getByText("No invoices yet")).toBeTruthy();
    expect(screen.getByText(/Raise the first invoice/)).toBeTruthy();
    view.unmount();
    mocks.role = "MANAGER";
    view = render(<InvoicesView />);
    expect(screen.getByText(/once Accounts raises them/)).toBeTruthy();
    view.unmount();
    mocks.q = new URLSearchParams("q=zz");
    render(<InvoicesView />);
    expect(screen.getByText("No invoices match these filters")).toBeTruthy();
  });

  it("pages forward and back", async () => {
    const user = userEvent.setup();
    mocks.invoices.mockReturnValue(state(page([invoice()], { total: 50, page: 2 })));
    render(<InvoicesView />);
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
  });
});
