// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PaymentOverviewStrip } from "./payment-overview-strip";
import { PayoutForecastTab } from "./payout-forecast-tab";
import { ReceiptsTab } from "./receipts-tab";

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  receipts: vi.fn(),
  forecast: vi.fn(),
  overview: vi.fn(),
}));
vi.mock("./queries", () => ({ useReceipts: mocks.receipts, usePayoutForecast: mocks.forecast, usePaymentOverview: mocks.overview }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1, setParams: vi.fn() }) }));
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
});
afterEach(cleanup);

describe("ReceiptsTab", () => {
  const receipt = (over: Record<string, unknown> = {}) => ({
    id: "r1",
    code: 8,
    client: { name: "Deepa Foods" },
    receivedOn: "2026-10-05",
    method: "UPI",
    reference: "UTR9",
    amountPaise: 1000000,
    allocatedPaise: 400000,
    unallocatedPaise: 600000,
    voided: false,
    ...over,
  });
  const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 20, totalAmountPaise: 5000000, totalUnallocatedPaise: 1200000, ...over });
  const setup = (canWrite = true) => {
    const handlers = { setParams: vi.fn(), onAllocate: vi.fn(), onVoid: vi.fn() };
    render(<ReceiptsTab canWrite={canWrite} {...handlers} />);
    return handlers;
  };

  it("prints the totals in INR and the receipt with its method, reference and allocation", () => {
    mocks.receipts.mockReturnValue(state(page([receipt()])));
    setup();
    expect(screen.getByText("₹50,000")).toBeTruthy();
    expect(screen.getByText("₹12,000")).toBeTruthy();
    expect(screen.getByText("Deepa Foods")).toBeTruthy();
    expect(screen.getByText("RCT-0008")).toBeTruthy();
    expect(screen.getByText("5 Oct 2026")).toBeTruthy();
    expect(screen.getByText("UPI")).toBeTruthy();
    expect(screen.getByText("UTR9")).toBeTruthy();
    expect(screen.getByText("₹10,000")).toBeTruthy();
    expect(screen.getByText("₹4,000 allocated")).toBeTruthy();
    expect(screen.getByText("₹6,000")).toBeTruthy();
  });

  it("allocates a receipt that has a balance, and does not offer Void once something is allocated", async () => {
    const user = userEvent.setup();
    mocks.receipts.mockReturnValue(state(page([receipt()])));
    const h = setup();
    await user.click(screen.getByRole("button", { name: "Allocate RCT-0008 from Deepa Foods" }));
    expect(h.onAllocate).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }));
    expect(screen.queryByRole("button", { name: /Void RCT-0008/ })).toBeNull();
  });

  it("offers Void on a receipt with nothing allocated, and no Allocate when the balance is zero", async () => {
    const user = userEvent.setup();
    mocks.receipts.mockReturnValue(state(page([receipt({ allocatedPaise: 0 }), receipt({ id: "r2", code: 9, allocatedPaise: 1000000, unallocatedPaise: 0 })])));
    const h = setup();
    await user.click(screen.getByRole("button", { name: "Void RCT-0008 from Deepa Foods" }));
    expect(h.onVoid).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }));
    expect(screen.queryByRole("button", { name: /Allocate RCT-0009/ })).toBeNull();
  });

  it("marks a voided receipt, shows a dash for its balance and offers no action", () => {
    mocks.receipts.mockReturnValue(state(page([receipt({ voided: true, reference: null })])));
    setup();
    expect(screen.getByText(/Voided/)).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Allocate|Void/ })).toBeNull();
  });

  it("is read only for a Manager: no action column", () => {
    mocks.receipts.mockReturnValue(state(page([receipt()])));
    setup(false);
    expect(screen.queryByRole("columnheader", { name: "Actions" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Allocate/ })).toBeNull();
  });

  it("passes the search and the balance filter to the query and labels the totals as matching", () => {
    mocks.q = new URLSearchParams("q=deepa&show=balance");
    mocks.receipts.mockReturnValue(state(page([receipt()])));
    setup();
    expect(mocks.receipts).toHaveBeenCalledWith({ q: "deepa", unallocated: true, page: 1, pageSize: 20 });
    expect(screen.getByText("Received (matching)")).toBeTruthy();
    expect(screen.getByText("Unallocated (matching)")).toBeTruthy();
  });

  it("writes search and the balance filter to the URL, and clears the filter", async () => {
    const user = userEvent.setup();
    mocks.receipts.mockReturnValue(state(page([receipt()])));
    const h = setup();
    await user.click(screen.getByRole("button", { name: "Search receipts" }));
    expect(h.setParams).toHaveBeenLastCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter receipts by balance" }));
    await user.click(await screen.findByRole("option", { name: "With a balance to allocate" }));
    expect(h.setParams).toHaveBeenLastCalledWith({ show: "balance", page: null });
  });

  it("clears the balance filter with All receipts", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("show=balance");
    mocks.receipts.mockReturnValue(state(page([receipt()])));
    const h = setup();
    await user.click(screen.getByRole("combobox", { name: "Filter receipts by balance" }));
    await user.click(await screen.findByRole("option", { name: "All receipts" }));
    expect(h.setParams).toHaveBeenLastCalledWith({ show: null, page: null });
  });

  it("shows loading, an error, and the empty states for each role and filter", () => {
    mocks.receipts.mockReturnValue(state(undefined, { isPending: true }));
    let view = render(<ReceiptsTab canWrite setParams={vi.fn()} onAllocate={vi.fn()} onVoid={vi.fn()} />);
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
    view.unmount();
    mocks.receipts.mockReturnValue(state(undefined, { error: new ApiError(500, ["Receipts failed."]) }));
    view = render(<ReceiptsTab canWrite setParams={vi.fn()} onAllocate={vi.fn()} onVoid={vi.fn()} />);
    expect(screen.getByText(/Receipts failed/)).toBeTruthy();
    view.unmount();
    mocks.receipts.mockReturnValue(state(page([])));
    view = render(<ReceiptsTab canWrite setParams={vi.fn()} onAllocate={vi.fn()} onVoid={vi.fn()} />);
    expect(screen.getByText("No receipts yet")).toBeTruthy();
    expect(screen.getByText(/Record the money a client paid/)).toBeTruthy();
    view.unmount();
    view = render(<ReceiptsTab canWrite={false} setParams={vi.fn()} onAllocate={vi.fn()} onVoid={vi.fn()} />);
    expect(screen.getByText(/once Accounts records them/)).toBeTruthy();
    view.unmount();
    mocks.q = new URLSearchParams("q=zzz");
    render(<ReceiptsTab canWrite setParams={vi.fn()} onAllocate={vi.fn()} onVoid={vi.fn()} />);
    expect(screen.getByText("No receipts match these filters")).toBeTruthy();
  });

  it("pages forward and back", async () => {
    const user = userEvent.setup();
    mocks.receipts.mockReturnValue(state(page([receipt()], { total: 45, page: 2 })));
    const h = setup();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(h.setParams).toHaveBeenLastCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(h.setParams).toHaveBeenLastCalledWith({ page: null });
  });

  it("back to page 1 drops the page key", async () => {
    const user = userEvent.setup();
    mocks.receipts.mockReturnValue(state(page([receipt()], { total: 45, page: 2 })));
    const h = setup();
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(h.setParams).toHaveBeenLastCalledWith({ page: null });
  });
});

describe("PayoutForecastTab", () => {
  const item = (over: Record<string, unknown> = {}) => ({
    id: "f1",
    vendor: { name: "Deepa Staffing" },
    candidate: { code: 3, name: "Deepa Candidate" },
    kind: "FLAT",
    basisPoints: null,
    flatPaise: 500000,
    joiningDate: "2026-11-01",
    expectedDueOn: "2026-12-01",
    expectedPaise: 500000,
    ...over,
  });
  const page = (items: unknown[], over: Record<string, unknown> = {}) => ({
    items,
    total: items.length,
    page: 1,
    pageSize: 20,
    totals: { count: 4, expectedPaise: 2000000, unpricedCount: 1, nextDueOn: "2026-12-01" },
    ...over,
  });
  const setup = () => {
    const setParams = vi.fn();
    render(<PayoutForecastTab setParams={setParams} />);
    return setParams;
  };

  it("shows the note, the three totals and each row with terms, dates and 'Not yet payable'", () => {
    mocks.forecast.mockReturnValue(state(page([item()])));
    setup();
    expect(screen.getByRole("note")).toBeTruthy();
    expect(screen.getByText("Expected (4)")).toBeTruthy();
    expect(screen.getByText("₹20,000")).toBeTruthy();
    expect(screen.getAllByText("1 Dec 2026").length).toBe(2);
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
    expect(screen.getByText("CAND-0003")).toBeTruthy();
    expect(screen.getByText("₹5,000 flat")).toBeTruthy();
    expect(screen.getByText("1 Nov 2026")).toBeTruthy();
    expect(screen.getByText("Not yet payable")).toBeTruthy();
  });

  it("words a percent payout, 'Needs CTC', 'Not scheduled' and a missing due day", () => {
    mocks.forecast.mockReturnValue(
      state(page([item({ kind: "PERCENT_OF_CTC", basisPoints: 833, flatPaise: null, expectedPaise: null, joiningDate: null, expectedDueOn: null })], { totals: { count: 1, expectedPaise: 0, unpricedCount: 1, nextDueOn: null } })),
    );
    setup();
    expect(screen.getByText("8.33% of CTC")).toBeTruthy();
    expect(screen.getAllByText("Needs CTC").length).toBeGreaterThan(0);
    expect(screen.getByText("Not scheduled")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBe(2);
  });

  it("searches through the URL and uses ?q in the query", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("q=pune");
    mocks.forecast.mockReturnValue(state(page([item()])));
    const setParams = setup();
    expect(mocks.forecast).toHaveBeenCalledWith({ q: "pune", page: 1, pageSize: 20 });
    await user.click(screen.getByRole("button", { name: "Search the payout forecast" }));
    expect(setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
  });

  it("pages forward and back", async () => {
    const user = userEvent.setup();
    mocks.forecast.mockReturnValue(state(page([item()], { total: 50, page: 2 })));
    const setParams = setup();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(setParams).toHaveBeenLastCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(setParams).toHaveBeenLastCalledWith({ page: null });
  });

  it("shows loading, error and both empty states", () => {
    mocks.forecast.mockReturnValue(state(undefined, { isPending: true }));
    let view = render(<PayoutForecastTab setParams={vi.fn()} />);
    expect(screen.getByText("Expected")).toBeTruthy();
    view.unmount();
    mocks.forecast.mockReturnValue(state(undefined, { error: new ApiError(403, ["Not for your role."]) }));
    view = render(<PayoutForecastTab setParams={vi.fn()} />);
    expect(screen.getAllByText(/Couldn.t load this number/)).toHaveLength(3);
    view.unmount();
    mocks.forecast.mockReturnValue(state(page([])));
    view = render(<PayoutForecastTab setParams={vi.fn()} />);
    expect(screen.getByText("Nothing to forecast yet")).toBeTruthy();
    view.unmount();
    mocks.q = new URLSearchParams("q=zz");
    render(<PayoutForecastTab setParams={vi.fn()} />);
    expect(screen.getByText("No placements match this search")).toBeTruthy();
  });
});

describe("PaymentOverviewStrip", () => {
  it("prints the three pending amounts and links the first two to their tabs", () => {
    mocks.overview.mockReturnValue({ data: { clientOutstandingPaise: 1250000, vendorPayoutsDuePaise: 340000, totalPendingPaise: 1590000 }, error: null });
    render(<PaymentOverviewStrip />);
    expect(screen.getByText("₹12,500")).toBeTruthy();
    expect(screen.getByText("₹3,400")).toBeTruthy();
    expect(screen.getByText("₹15,900")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Clients owe us/ }).getAttribute("href")).toBe("/payments?tab=outstanding");
    expect(screen.getByRole("link", { name: /We owe vendors/ }).getAttribute("href")).toBe("/payments?tab=vendors");
  });

  it("shows placeholders while loading and the error when it fails", () => {
    mocks.overview.mockReturnValue({ data: undefined, error: null });
    const view = render(<PaymentOverviewStrip />);
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBe(3);
    view.unmount();
    mocks.overview.mockReturnValue({ data: undefined, error: new ApiError(500, ["Overview failed."]) });
    render(<PaymentOverviewStrip />);
    expect(screen.getByText(/Overview failed/)).toBeTruthy();
  });
});
