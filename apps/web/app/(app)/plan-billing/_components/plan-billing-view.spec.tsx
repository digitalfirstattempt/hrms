// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PlanBillingView } from "./plan-billing-view";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
type Q = Record<string, unknown>;
const h = vi.hoisted(() => ({
  user: { id: "u1", role: "BOSS" } as { id: string; role: string },
  params: new URLSearchParams(),
  setParams: vi.fn(),
  summary: {} as Record<string, unknown>,
  details: {} as Record<string, unknown>,
  invoices: {} as Record<string, unknown>,
  payments: {} as Record<string, unknown>,
  transactions: {} as Record<string, unknown>,
  invoicePages: [] as number[],
  update: undefined as unknown,
  download: undefined as unknown,
  noNav: false,
  noAccess: false,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => h.user }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ get: (k: string) => h.params.get(k) ?? "", page: 1, setParams: h.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/components/patterns/platform-billing-tables", () => ({
  PlatformInvoiceTable: ({ items, actions }: { items: Array<{ id: string; number: string }>; actions: (i: { id: string; number: string }) => ReactNode }) => (
    <ul aria-label="invoices">{items.map((i) => <li key={i.id}>{i.number}{actions(i)}</li>)}</ul>
  ),
  PlatformPaymentTable: ({ items }: { items: Array<{ id: string }> }) => <ul aria-label="payments">{items.map((i) => <li key={i.id}>payment {i.id}</li>)}</ul>,
  PlatformTransactionTable: ({ items }: { items: Array<{ id: string }> }) => <ul aria-label="transactions">{items.map((i) => <li key={i.id}>transaction {i.id}</li>)}</ul>,
}));
vi.mock("./queries", () => ({
  useBillingSummary: () => h.summary,
  useBillingDetails: () => h.details,
  useBillingInvoices: (page: number) => {
    h.invoicePages.push(page);
    return h.invoices;
  },
  useBillingPayments: () => h.payments,
  useBillingTransactions: () => h.transactions,
  useUpdateBillingDetails: () => h.update,
  useDownloadPlanInvoice: () => h.download,
}));
vi.mock("@fa/shared", async (orig) => {
  const real = await orig<typeof import("@fa/shared")>();
  return {
    ...real,
    findNavItem: (...args: Parameters<typeof real.findNavItem>) => (h.noNav ? undefined : real.findNavItem(...args)),
    canAccess: (...args: Parameters<typeof real.canAccess>) => (h.noAccess ? false : real.canAccess(...args)),
  };
});

const page = (items: unknown[], total = items.length): Q => ({ data: { items, page: 1, pageSize: 20, total }, error: null, refetch: vi.fn() });
const details = (over: Record<string, unknown> = {}) => ({ name: "Deepa Staffing", gstin: "27ABCDE1234F1Z5", placeOfSupply: "Maharashtra", address: "12 Main Road", ...over });

let update: Mutation;
let download: Mutation;
beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  h.user = { id: "u1", role: "BOSS" };
  h.params = new URLSearchParams();
  h.invoicePages = [];
  h.noNav = false;
  h.noAccess = false;
  h.summary = { data: { outstandingPaise: 1250050, overduePaise: 500000, paidPaise: 99900000 }, error: null };
  h.details = { data: details(), error: null, refetch: vi.fn() };
  h.invoices = page([{ id: "i1", number: "FA/2026/0007" }]);
  h.payments = page([{ id: "p1" }]);
  h.transactions = page([{ id: "t1" }]);
  update = { mutate: vi.fn(), isPending: false, error: null };
  download = { mutate: vi.fn(), isPending: false, error: null };
  h.update = update;
  h.download = download;
});
afterEach(cleanup);

describe("PlanBillingView access and summary", () => {
  it("renders nothing without a nav entry", () => {
    h.noNav = true;
    const { container } = render(<PlanBillingView />);
    expect(container.textContent).toBe("");
  });

  it("tells a role without access so", () => {
    h.noAccess = true;
    h.user = { id: "u2", role: "MANAGER" };
    render(<PlanBillingView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("shows what is owed, overdue and paid as rupees from paise", () => {
    render(<PlanBillingView />);
    expect(screen.getByText("₹12,500.50")).toBeTruthy();
    expect(screen.getByText("₹5,000")).toBeTruthy();
    expect(screen.getByText("₹9,99,000")).toBeTruthy();
  });

  it("copes with the summary failing", () => {
    h.summary = { data: undefined, error: new ApiError(500, ["down"]) };
    render(<PlanBillingView />);
    expect(screen.getByText("You owe")).toBeTruthy();
  });
});

describe("PlanBillingView billed to", () => {
  it("shows the name, GSTIN with place of supply and address", () => {
    render(<PlanBillingView />);
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
    expect(screen.getByText("GSTIN 27ABCDE1234F1Z5 · Maharashtra")).toBeTruthy();
    expect(screen.getByText("12 Main Road")).toBeTruthy();
  });

  it("shows GSTIN without a place, and the no-GSTIN sentence without an address", () => {
    h.details = { data: details({ placeOfSupply: null }), error: null, refetch: vi.fn() };
    const first = render(<PlanBillingView />);
    expect(screen.getByText("GSTIN 27ABCDE1234F1Z5")).toBeTruthy();
    first.unmount();
    h.details = { data: details({ gstin: null, address: null }), error: null, refetch: vi.fn() };
    render(<PlanBillingView />);
    expect(screen.getByText("No GSTIN: billed within the platform's state.")).toBeTruthy();
    expect(screen.queryByText("12 Main Road")).toBeNull();
  });

  it("shows a skeleton while loading and the error with a retry", async () => {
    const user = userEvent.setup();
    h.details = { data: undefined, error: null, refetch: vi.fn() };
    const first = render(<PlanBillingView />);
    expect(screen.queryByText("Billed to")).toBeNull();
    first.unmount();
    const refetch = vi.fn();
    h.details = { data: undefined, error: new ApiError(500, ["Details are down."]), refetch };
    render(<PlanBillingView />);
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("saves trimmed details, with null for blanks", async () => {
    const user = userEvent.setup();
    render(<PlanBillingView />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    await user.clear(screen.getByLabelText("Name on invoices"));
    await user.type(screen.getByLabelText("Name on invoices"), "  Deepa Pvt  ");
    await user.clear(screen.getByLabelText("GSTIN"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(update.mutate.mock.calls[0][0]).toEqual({ name: "Deepa Pvt", gstin: null, address: "12 Main Road" });
    update.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Billing details saved.");
  });

  it("starts empty fields for a missing GSTIN and address, and cancels", async () => {
    const user = userEvent.setup();
    h.details = { data: details({ gstin: null, address: null }), error: null, refetch: vi.fn() };
    render(<PlanBillingView />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect((screen.getByLabelText("GSTIN") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Address") as HTMLTextAreaElement).value).toBe("");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the API's sentence and a saving state", async () => {
    const user = userEvent.setup();
    update.error = new ApiError(400, ["That GSTIN is not valid."]);
    update.isPending = true;
    render(<PlanBillingView />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect(screen.getByText("That GSTIN is not valid.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("PlanBillingView tabs", () => {
  it("lists invoices by default and downloads one's PDF", async () => {
    const user = userEvent.setup();
    render(<PlanBillingView />);
    expect(screen.getByText(/FA\/2026\/0007/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Download FA/2026/0007" }));
    const call = download.mutate.mock.calls[0];
    expect(call[0].id).toBe("i1");
    call[1].onError(new ApiError(404, ["Invoice not found."]));
    expect(toast.error).toHaveBeenCalledWith("Invoice not found.");
  });

  it("disables the download while one is running", () => {
    download.isPending = true;
    render(<PlanBillingView />);
    expect((screen.getByRole("button", { name: "Download FA/2026/0007" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("pages the invoices", async () => {
    const user = userEvent.setup();
    h.invoices = page([{ id: "i1", number: "FA/2026/0007" }], 45);
    render(<PlanBillingView />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(h.invoicePages.at(-1)).toBe(2);
  });

  it.each([
    ["invoices", "invoices", "No invoices yet"],
    ["payments", "payments", "No payments yet"],
    ["history", "transactions", "Nothing yet"],
  ])("explains an empty %s tab", (tab, key, title) => {
    h.params = new URLSearchParams(`tab=${tab}`);
    (h as unknown as Record<string, unknown>)[key] = page([]);
    render(<PlanBillingView />);
    expect(screen.getByText(title)).toBeTruthy();
  });

  it.each([
    ["invoices", "invoices"],
    ["payments", "payments"],
    ["history", "transactions"],
  ])("shows a skeleton then the error with retry on the %s tab", async (tab, key) => {
    const user = userEvent.setup();
    h.params = new URLSearchParams(`tab=${tab}`);
    (h as unknown as Record<string, unknown>)[key] = { data: undefined, error: null, refetch: vi.fn() };
    const first = render(<PlanBillingView />);
    first.unmount();
    const refetch = vi.fn();
    (h as unknown as Record<string, unknown>)[key] = { data: undefined, error: new ApiError(500, ["Tab is down."]), refetch };
    render(<PlanBillingView />);
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("shows payments and history rows", () => {
    h.params = new URLSearchParams("tab=payments");
    const first = render(<PlanBillingView />);
    expect(screen.getByText("payment p1")).toBeTruthy();
    first.unmount();
    h.params = new URLSearchParams("tab=history");
    render(<PlanBillingView />);
    expect(screen.getByText("transaction t1")).toBeTruthy();
  });

  it("pages payments and history", async () => {
    const user = userEvent.setup();
    h.params = new URLSearchParams("tab=payments");
    h.payments = page([{ id: "p1" }], 45);
    const first = render(<PlanBillingView />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    first.unmount();
    h.params = new URLSearchParams("tab=history");
    h.transactions = page([{ id: "t1" }], 45);
    render(<PlanBillingView />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(screen.getByText("transaction t1")).toBeTruthy();
  });

  it("changes tab through the URL, and back to invoices clears the key", async () => {
    const user = userEvent.setup();
    render(<PlanBillingView />);
    await user.click(screen.getByRole("tab", { name: "Payments" }));
    expect(h.setParams).toHaveBeenCalledWith({ tab: "payments", page: null });
  });

  it("clears the tab key on returning to invoices", async () => {
    const user = userEvent.setup();
    h.params = new URLSearchParams("tab=history");
    render(<PlanBillingView />);
    await user.click(screen.getByRole("tab", { name: "Invoices" }));
    expect(h.setParams).toHaveBeenCalledWith({ tab: null, page: null });
  });
});
