// @vitest-environment jsdom
import { PLATFORM_AGENCY_ID } from "@fa/shared";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PlatformBillingView } from "./platform-billing-view";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  clamp: [] as ((p: number) => void)[],
  user: { id: "me", role: "BOSS", agencyId: "plat", platformAdmin: true } as { id: string; role: string; agencyId: string; platformAdmin: boolean },
  queries: {
    useDownloadPlatformInvoice: vi.fn(),
    useIssuePlatformInvoice: vi.fn(),
    usePlatformAgencies: vi.fn(),
    usePlatformInvoices: vi.fn(),
    usePlatformPayments: vi.fn(),
    usePlatformTransactions: vi.fn(),
    useRecordPlatformPayment: vi.fn(),
    useReversePlatformPayment: vi.fn(),
    useVoidPlatformInvoice: vi.fn(),
  },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("./queries", () => mocks.queries);
vi.mock("./seller-profile", () => ({ SellerProfile: () => <p>seller card</p> }));
vi.mock("./access-settings", () => ({ AccessSettings: () => <p>access card</p> }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => mocks.user }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, get: (k: string) => mocks.q.get(k) ?? "", page: Number(mocks.q.get("page")) || 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: (_data: unknown, onPage: (p: number) => void) => void mocks.clamp.push(onPage) }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/components/patterns/platform-billing-tables", () => ({
  PlatformInvoiceTable: ({ items, actions }: { items: { id: string; number: string }[]; actions: (i: never) => React.ReactNode }) => (
    <ul aria-label="invoices">
      {items.map((i) => (
        <li key={i.id}>
          {i.number}
          {actions(i as never)}
        </li>
      ))}
    </ul>
  ),
  PlatformPaymentTable: ({ items, actions }: { items: { id: string; invoiceNumber: string }[]; actions: (p: never) => React.ReactNode }) => (
    <ul aria-label="payments">
      {items.map((p) => (
        <li key={p.id}>
          {p.invoiceNumber}
          {actions(p as never)}
        </li>
      ))}
    </ul>
  ),
  PlatformTransactionTable: ({ items }: { items: { id: string }[] }) => <p>{items.length} transactions</p>,
}));

let issueCreated: boolean | null = null;
let issue: Mutation;
let voidInv: Mutation;
let record: Mutation;
let reverse: Mutation;
let download: Mutation;

const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, error: null, refetch: vi.fn() });
const agency = (over: Record<string, unknown> = {}) => ({ id: "a1", name: "Deepa Staffing", planName: "Growth", subscriptionStatus: "ACTIVE", currentPeriodEnd: "2026-12-10T18:30:00.000Z", pricePaise: 300000, outstandingPaise: 0, currentPeriodInvoiced: false, ...over });
const invoice = (over: Record<string, unknown> = {}) => ({ id: "i1", number: "FA/2026/0001", agencyName: "Deepa Staffing", status: "ISSUED", outstandingPaise: 354000, paidPaise: 0, ...over });

function setup(opts: { agencies?: unknown; invoices?: unknown; payments?: unknown; history?: unknown; tab?: string } = {}) {
  issue = mut();
  if (issueCreated !== null) {
    const created = issueCreated;
    issue.mutate.mockImplementation((_id: string, o: { onSuccess: (d: unknown) => void }) => o.onSuccess({ created, invoice: { number: "FA/2026/0009" } }));
  }
  voidInv = mut();
  record = mut();
  reverse = mut();
  download = mut();
  mocks.queries.useIssuePlatformInvoice.mockReturnValue(issue);
  mocks.queries.useVoidPlatformInvoice.mockReturnValue(voidInv);
  mocks.queries.useRecordPlatformPayment.mockReturnValue(record);
  mocks.queries.useReversePlatformPayment.mockReturnValue(reverse);
  mocks.queries.useDownloadPlatformInvoice.mockReturnValue(download);
  mocks.queries.usePlatformAgencies.mockReturnValue(opts.agencies ?? page([agency()]));
  mocks.queries.usePlatformInvoices.mockReturnValue(opts.invoices ?? page([invoice()]));
  mocks.queries.usePlatformPayments.mockReturnValue(opts.payments ?? page([{ id: "p1", invoiceNumber: "FA/2026/0001", amountPaise: 100000, reversedAt: null }, { id: "p2", invoiceNumber: "FA/2026/0002", amountPaise: 5000, reversedAt: "2026-11-01T00:00:00.000Z" }]));
  mocks.queries.usePlatformTransactions.mockReturnValue(opts.history ?? page([{ id: "t1" }, { id: "t2" }]));
  if (opts.tab) mocks.q = new URLSearchParams({ tab: opts.tab });
  render(<PlatformBillingView />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.clamp = [];
  issueCreated = null;
  mocks.q = new URLSearchParams();
  mocks.user = { id: "me", role: "BOSS", agencyId: PLATFORM_AGENCY_ID, platformAdmin: true };
});
afterEach(cleanup);

describe("PlatformBillingView access", () => {
  it("tells a Recruiter the page is not theirs and loads nothing", () => {
    mocks.user.role = "RECRUITER";
    setup();
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.queries.usePlatformAgencies).not.toHaveBeenCalled();
  });

  it("tells an Owner of an ordinary agency that only the platform owner can open it", () => {
    mocks.user = { id: "me", role: "BOSS", agencyId: "a1", platformAdmin: false };
    setup();
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.getByText(/Owner can't open Platform billing\. Only the platform owner can\./)).toBeTruthy();
    expect(mocks.queries.usePlatformAgencies).not.toHaveBeenCalled();
  });
});

describe("Agencies tab", () => {
  it("lists agencies with plan, period end in India time, price and owed in rupees", () => {
    setup({ agencies: page([agency({ outstandingPaise: 118000 })]) });
    const row = screen.getByRole("row", { name: /Deepa Staffing/ });
    expect(within(row).getByText("Growth")).toBeTruthy();
    expect(within(row).getByText("11 Dec 2026")).toBeTruthy();
    expect(within(row).getByText("₹3,000")).toBeTruthy();
    expect(within(row).getByText("₹1,180")).toBeTruthy();
    expect(within(row).getByText("Not invoiced")).toBeTruthy();
  });

  it("prints No plan and dashes for an agency with no subscription, and offers no Issue button", () => {
    setup({ agencies: page([agency({ planName: null, subscriptionStatus: null, currentPeriodEnd: null, pricePaise: null })]) });
    const row = screen.getByRole("row", { name: /Deepa Staffing/ });
    expect(within(row).getByText("No plan")).toBeTruthy();
    expect(within(row).getAllByText("–").length).toBe(2);
    expect(within(row).queryByRole("button", { name: "Issue invoice" })).toBeNull();
  });

  it("shows Invoiced and no Issue button when the period is already billed", () => {
    setup({ agencies: page([agency({ currentPeriodInvoiced: true })]) });
    expect(screen.getByText("Invoiced")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Issue invoice" })).toBeNull();
  });

  it("shows the empty state, a skeleton and a load error with retry", async () => {
    const { unmount } = render(<div />);
    unmount();
    cleanup();
    setup({ agencies: page([], { total: 0 }) });
    expect(screen.getByText("No agencies found")).toBeTruthy();
    cleanup();
    setup({ agencies: { data: undefined, error: null, refetch: vi.fn() } });
    expect(screen.queryByText("No agencies found")).toBeNull();
    cleanup();
    const refetch = vi.fn();
    const user = setup({ agencies: { data: undefined, error: new ApiError(500, ["Agencies failed."]), refetch } });
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("searches, resetting the page", async () => {
    const user = setup();
    await user.type(screen.getByLabelText("Search agencies"), "deepa{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    await user.clear(screen.getByLabelText("Search agencies"));
    await user.type(screen.getByLabelText("Search agencies"), "{Enter}");
    expect(mocks.setParams).toHaveBeenLastCalledWith({ q: null, page: null });
  });

  it("opens one agency's invoices", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Invoices" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ tab: "invoices", agency: "a1", page: null, q: null });
  });

  it("changes page through the pager, dropping page 1 from the URL", async () => {
    const user = setup({ agencies: page([agency()], { total: 25, page: 1, pageSize: 10 }) });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
  });

  it("issues an invoice after a confirm that shows the price before GST, and toasts the new number", async () => {
    issueSuccess(true);
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Issue invoice" }));
    expect(screen.getByText("Issue invoice to Deepa Staffing?")).toBeTruthy();
    expect(screen.getByText(/₹3,000 before GST/)).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Issue invoice" }));
    expect(issue.mutate).toHaveBeenCalledWith("a1", expect.anything());
    expect(mocks.toast.success).toHaveBeenCalledWith("FA/2026/0009 issued.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says the invoice already existed when the API reports it was not created", async () => {
    issueSuccess(false);
    const user = setup({ agencies: page([agency({ pricePaise: null })]) });
    await user.click(screen.getByRole("button", { name: "Issue invoice" }));
    expect(screen.queryByText(/before GST/)).toBeNull();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Issue invoice" }));
    expect(mocks.toast.success).toHaveBeenCalledWith("FA/2026/0009 was already issued for this period.");
  });

  it("cancels the issue dialog without calling the API", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Issue invoice" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(issue.mutate).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

function issueSuccess(created: boolean) {
  issueCreated = created;
}

describe("tabs and URL state", () => {
  it("switches tab, clearing page and search, and omits the tab key for Agencies", async () => {
    const user = setup();
    await user.click(screen.getByRole("tab", { name: "Payments" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ tab: "payments", page: null, q: null });
    mocks.q = new URLSearchParams({ tab: "payments" });
    cleanup();
    const again = setup({ tab: "payments" });
    await again.click(screen.getByRole("tab", { name: "Agencies" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ tab: null, page: null, q: null });
  });

  it("falls back to Agencies for an unknown tab value", () => {
    setup({ tab: "nonsense" });
    expect(screen.getByLabelText("Search agencies")).toBeTruthy();
  });

  it("shows the One agency chip on a filtered tab and clears it", async () => {
    mocks.q = new URLSearchParams({ tab: "invoices", agency: "a1" });
    const user = setup();
    expect(screen.getByText("One agency")).toBeTruthy();
    expect(mocks.queries.usePlatformInvoices).toHaveBeenCalledWith({ page: 1, q: undefined, agencyId: "a1" });
    await user.click(screen.getByRole("button", { name: "Show every agency" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ agency: null, page: null });
  });

  it("shows the seller and lapse cards on the Seller tab", () => {
    setup({ tab: "seller" });
    expect(screen.getByText("seller card")).toBeTruthy();
    expect(screen.getByText("access card")).toBeTruthy();
  });
});

describe("Invoices tab", () => {
  it("shows PDF, Record payment and Void on an unpaid issued invoice, and downloads the PDF", async () => {
    const user = setup({ tab: "invoices" });
    expect(screen.getByRole("button", { name: "Record payment" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Void" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Download FA/2026/0001" }));
    expect(download.mutate).toHaveBeenCalledWith(expect.objectContaining({ id: "i1" }), expect.anything());
  });

  it("toasts the API's sentence when the PDF download fails", async () => {
    const user = setup({ tab: "invoices" });
    await user.click(screen.getByRole("button", { name: "Download FA/2026/0001" }));
    const options = download.mutate.mock.calls[0][1] as { onError: (e: Error) => void };
    options.onError(new ApiError(404, ["Invoice file not found."]));
    expect(mocks.toast.error).toHaveBeenCalledWith("Invoice file not found.");
  });

  it("hides Record payment when nothing is owed and Void when money was paid", () => {
    setup({ tab: "invoices", invoices: page([invoice({ outstandingPaise: 0, paidPaise: 354000 })]) });
    expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Void" })).toBeNull();
  });

  it("hides both actions on a void invoice", () => {
    setup({ tab: "invoices", invoices: page([invoice({ status: "VOID" })]) });
    expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Void" })).toBeNull();
  });

  it("shows empty, loading and error states", async () => {
    setup({ tab: "invoices", invoices: page([], { total: 0 }) });
    expect(screen.getByText("No invoices")).toBeTruthy();
    expect(screen.getByText("Issue one from the Agencies tab.")).toBeTruthy();
    cleanup();
    setup({ tab: "invoices", invoices: { data: undefined, error: null, refetch: vi.fn() } });
    expect(screen.queryByText("No invoices")).toBeNull();
    cleanup();
    setup({ tab: "invoices", invoices: { data: undefined, error: new ApiError(403, ["Not allowed."]), refetch: vi.fn() } });
    expect(screen.getByText(/No access|Not allowed/)).toBeTruthy();
  });

  it("searches invoices", async () => {
    const user = setup({ tab: "invoices" });
    await user.type(screen.getByLabelText("Search invoices"), "0001{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "0001", page: null });
  });

  it("voids with a required reason, sends it trimmed, toasts and closes", async () => {
    const user = setup({ tab: "invoices" });
    await user.click(screen.getByRole("button", { name: "Void" }));
    expect(screen.getByText("Void FA/2026/0001?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Void invoice" }));
    expect(screen.getByText("Give a reason.")).toBeTruthy();
    expect(voidInv.mutate).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/^Reason/), "  Wrong period  ");
    await user.click(screen.getByRole("button", { name: "Void invoice" }));
    expect(voidInv.mutate).toHaveBeenCalledWith({ id: "i1", reason: "Wrong period" }, expect.anything());
    const options = voidInv.mutate.mock.calls[0][1] as { onSuccess: () => void };
    options.onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("FA/2026/0001 voided.");
  });

  it("shows the API's 409 sentence in the void dialog and disables the button while saving", async () => {
    mocks.queries.useVoidPlatformInvoice.mockReturnValue({ mutate: vi.fn(), isPending: true, error: new ApiError(409, ["Already void."]) });
    const user = setup({ tab: "invoices" });
    mocks.queries.useVoidPlatformInvoice.mockReturnValue({ mutate: vi.fn(), isPending: true, error: new ApiError(409, ["Already void."]) });
    await user.click(screen.getByRole("button", { name: "Void" }));
    expect(screen.getByText("Already void.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("Record payment dialog", () => {
  it("starts with the amount owed in rupees and today's date, and sends paise with a trimmed reference", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-13T19:00:00.000Z"));
    try {
      const user = setup({ tab: "invoices" });
      await user.click(screen.getByRole("button", { name: "Record payment" }));
      expect(screen.getByText("Record payment for FA/2026/0001")).toBeTruthy();
      expect(screen.getByText(/Deepa Staffing still owes ₹3,540/)).toBeTruthy();
      expect((screen.getByLabelText(/Amount \(INR\)/) as HTMLInputElement).value).toBe("3540");
      expect((screen.getByLabelText(/Received on/) as HTMLInputElement).value).toBe("2026-11-14");
      await user.type(screen.getByLabelText("Reference"), "  UTR123  ");
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Record payment" }));
      expect(record.mutate).toHaveBeenCalledWith({ id: "i1", body: { amountPaise: 354000, receivedOn: "2026-11-14", method: "BANK_TRANSFER", reference: "UTR123" } }, expect.anything());
      (record.mutate.mock.calls[0][1] as { onSuccess: () => void }).onSuccess();
      expect(mocks.toast.success).toHaveBeenCalledWith("Payment recorded.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends a null reference when blank, and a part payment amount in paise", async () => {
    const user = setup({ tab: "invoices" });
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    const amount = screen.getByLabelText(/Amount \(INR\)/);
    await user.clear(amount);
    await user.type(amount, "1000.50");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Record payment" }));
    expect(record.mutate.mock.calls[0][0].body).toMatchObject({ amountPaise: 100050, reference: null });
  });

  it("refuses a blank amount with a message and does not call the API", async () => {
    const user = setup({ tab: "invoices" });
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    await user.clear(screen.getByLabelText(/Amount \(INR\)/));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Record payment" }));
    expect(screen.getByText("Enter the amount in rupees.")).toBeTruthy();
    expect(record.mutate).not.toHaveBeenCalled();
  });

  it("lets the operator pick how it was paid", async () => {
    const user = setup({ tab: "invoices" });
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    await user.click(screen.getByRole("combobox", { name: /How it was paid/ }));
    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThan(1);
    await user.click(options[1]);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Record payment" }));
    expect(record.mutate.mock.calls[0][0].body.method).not.toBe("BANK_TRANSFER");
  });

  it("shows the API's sentence for a refused payment", async () => {
    mocks.queries.useRecordPlatformPayment.mockReturnValue({ mutate: vi.fn(), isPending: false, error: new ApiError(409, ["Invoice is void."]) });
    const user = setup({ tab: "invoices" });
    mocks.queries.useRecordPlatformPayment.mockReturnValue({ mutate: vi.fn(), isPending: false, error: new ApiError(409, ["Invoice is void."]) });
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    expect(screen.getByText("Invoice is void.")).toBeTruthy();
  });
});

describe("Payments tab", () => {
  it("offers Reverse only on a payment that is not reversed, and asks for a reason first", async () => {
    const user = setup({ tab: "payments" });
    expect(screen.getAllByRole("button", { name: "Reverse" }).length).toBe(1);
    await user.click(screen.getByRole("button", { name: "Reverse" }));
    expect(screen.getByText("Reverse payment of ₹1,000?")).toBeTruthy();
    expect(screen.getByText(/no longer counts against FA\/2026\/0001/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reverse payment" }));
    expect(screen.getByText("Give a reason.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Reason/), "Cheque bounced");
    await user.click(screen.getByRole("button", { name: "Reverse payment" }));
    expect(reverse.mutate).toHaveBeenCalledWith({ id: "p1", reason: "Cheque bounced" }, expect.anything());
    (reverse.mutate.mock.calls[0][1] as { onSuccess: () => void }).onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith("Payment reversed.");
  });

  it("shows empty, loading and error states", () => {
    setup({ tab: "payments", payments: page([], { total: 0 }) });
    expect(screen.getByText("No payments recorded")).toBeTruthy();
    cleanup();
    setup({ tab: "payments", payments: { data: undefined, error: null, refetch: vi.fn() } });
    expect(screen.queryByText("No payments recorded")).toBeNull();
    cleanup();
    setup({ tab: "payments", payments: { data: undefined, error: new ApiError(500, ["Payments failed."]), refetch: vi.fn() } });
    expect(screen.getByText(/Payments failed\./)).toBeTruthy();
  });

  it("pages through the payments", async () => {
    const user = setup({ tab: "payments", payments: page([{ id: "p1", invoiceNumber: "X", reversedAt: null, amountPaise: 1 }], { total: 30 }) });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
  });
});

describe("History tab", () => {
  it("shows the transactions, and empty, loading and error states", () => {
    setup({ tab: "history" });
    expect(screen.getByText("2 transactions")).toBeTruthy();
    cleanup();
    setup({ tab: "history", history: page([], { total: 0 }) });
    expect(screen.getByText("No transactions yet")).toBeTruthy();
    cleanup();
    setup({ tab: "history", history: { data: undefined, error: null, refetch: vi.fn() } });
    expect(screen.queryByText("No transactions yet")).toBeNull();
    cleanup();
    setup({ tab: "history", history: { data: undefined, error: new ApiError(500, ["History failed."]), refetch: vi.fn() } });
    expect(screen.getByText(/History failed\./)).toBeTruthy();
  });

  it("pages the history", async () => {
    const user = setup({ tab: "history", history: page([{ id: "t1" }], { total: 30 }) });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
  });
});

describe("pages and dialogs", () => {
  it("sends a stale page back through the URL: page 1 clears the key, a later page is written", () => {
    setup({ tab: "payments" });
    const clamp = mocks.clamp.at(-1);
    act(() => clamp?.(1));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
    act(() => clamp?.(3));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ page: "3" });
  });

  it("does the same on the agencies, invoices and history tabs", () => {
    for (const tab of ["agencies", "invoices", "history"]) {
      cleanup();
      mocks.clamp = [];
      setup({ tab });
      act(() => mocks.clamp.at(-1)?.(2));
      expect(mocks.setParams).toHaveBeenLastCalledWith({ page: "2" });
      act(() => mocks.clamp.at(-1)?.(1));
      expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
    }
  });

  it("goes back to page 1 from page 2 on every list tab by dropping the page key", async () => {
    for (const tab of ["agencies", "invoices", "payments", "history"]) {
      cleanup();
      mocks.q = new URLSearchParams({ tab, page: "2" });
      const rows = { items: tab === "payments" ? [{ id: "p1", invoiceNumber: "X", reversedAt: null }] : tab === "history" ? [{ id: "t1" }] : [tab === "agencies" ? agency() : invoice()], total: 25, page: 2, pageSize: 10 };
      const user = setup({ tab, agencies: { data: rows, error: null }, invoices: { data: rows, error: null }, payments: { data: rows, error: null }, history: { data: rows, error: null } });
      await user.click(screen.getByRole("button", { name: /Previous/ }));
      expect(mocks.setParams).toHaveBeenLastCalledWith({ page: null });
    }
  });

  it("closes an open dialog with Escape without calling the API", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Issue invoice" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(issue.mutate).not.toHaveBeenCalled();
  });
});
