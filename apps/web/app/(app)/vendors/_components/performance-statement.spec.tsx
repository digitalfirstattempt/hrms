// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PerformanceView } from "./performance-view";
import { StatementView } from "./statement-view";

const mocks = vi.hoisted(() => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  q: new URLSearchParams(),
  setParams: vi.fn(),
  role: "BOSS",
  toast: { success: vi.fn(), error: vi.fn() },
  saveBlob: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/save-blob", () => ({ saveBlob: mocks.saveBlob }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: Number(mocks.q.get("page") ?? 1), get: (k: string) => mocks.q.get(k) ?? "", setParams: mocks.setParams }) }));
vi.mock("./visibility-ranking-sheet", () => ({ VisibilityRankingSheet: () => <button type="button">Priority ranking</button> }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });

function renderUi(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
function get(routes: Record<string, unknown>) {
  mocks.api.GET.mockImplementation((path: string) => Promise.resolve((routes[path] ?? ok({ items: [], total: 0, page: 1, pageSize: 20 })) as never));
}
async function choose(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement, option: string | RegExp) {
  await user.click(trigger);
  await user.click(await screen.findByRole("option", { name: option }));
}

beforeEach(() => {
  installDomPolyfills();
  vi.resetAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "BOSS";
  get({});
});
afterEach(cleanup);

describe("PerformanceView", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: "v1",
    code: 4,
    name: "Deepa Staffing",
    status: "ACTIVE",
    owner: { id: "m1", name: "Deepa Manager" },
    supplied: 20,
    submitted: 15,
    shortlisted: 8,
    placed: 4,
    successPercent: 20,
    averageDaysToSubmit: 1,
    ...over,
  });
  const totals = { supplied: 30, submitted: 20, shortlisted: 10, placed: 5, successPercent: null, averageDaysToSubmit: 2.5 };
  const perf = (items: unknown[], total = items.length) => ok({ items, total, page: 1, pageSize: 20, totals });

  it("shows No access to a Recruiter without calling the API", () => {
    mocks.role = "RECRUITER";
    renderUi(<PerformanceView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.api.GET).not.toHaveBeenCalled();
  });

  it("prints each vendor's counts, rate and days, a dash for no data, and the totals over every page", async () => {
    get({
      "/vendors/performance": perf([row(), row({ id: "v2", code: 5, name: "Deepa Two", owner: { id: "me", name: "Deepa Owner" }, successPercent: null, averageDaysToSubmit: null, status: "ON_HOLD" })], 31),
    });
    renderUi(<PerformanceView />);
    expect(await screen.findByText("Deepa Staffing")).toBeTruthy();
    expect(screen.getByText("20%")).toBeTruthy();
    expect(screen.getByText("1 day")).toBeTruthy();
    expect(screen.getByText("Deepa Owner (you)")).toBeTruthy();
    expect(screen.getByText("31 vendors, every page")).toBeTruthy();
    expect(screen.getByText("2.5 days")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(3);
  });

  it("says vendor in the singular for one row", async () => {
    get({ "/vendors/performance": perf([row()]) });
    renderUi(<PerformanceView />);
    expect(await screen.findByText("1 vendor, every page")).toBeTruthy();
  });

  it("explains the definitions behind the numbers", async () => {
    get({ "/vendors/performance": perf([row()]) });
    renderUi(<PerformanceView />);
    await screen.findByText("Deepa Staffing");
    expect(screen.getByText("How these numbers are counted")).toBeTruthy();
    expect(screen.getByText("Placed divided by supplied.")).toBeTruthy();
  });

  it("shows empty, filtered-empty and error states", async () => {
    renderUi(<PerformanceView />);
    expect(await screen.findByText("No vendors yet")).toBeTruthy();
    cleanup();
    mocks.q = new URLSearchParams("q=zzz&status=ACTIVE&manager=m1");
    renderUi(<PerformanceView />);
    expect(await screen.findByText("No vendors match these filters")).toBeTruthy();
    cleanup();
    get({ "/vendors/performance": fail(500, "Performance is down.") });
    renderUi(<PerformanceView />);
    expect(await screen.findByText("Performance is down.")).toBeTruthy();
  });

  it("sends the filters, sort and supply dates to the API", async () => {
    mocks.q = new URLSearchParams("q=deepa&status=ACTIVE&manager=m1&sort=-placed&from=2026-11-01&to=2026-11-30&page=2");
    get({ "/vendors/performance": perf([row()], 45) });
    renderUi(<PerformanceView />);
    await screen.findByText("Deepa Staffing");
    expect(mocks.api.GET).toHaveBeenCalledWith("/vendors/performance", {
      params: { query: { q: "deepa", status: "ACTIVE", ownerId: "m1", sort: "-placed", from: "2026-11-01", to: "2026-11-30", page: 2, pageSize: 20 } },
    });
    expect(screen.getByRole("columnheader", { name: /Placed/ }).getAttribute("aria-sort")).toBe("descending");
    expect(screen.getByRole("columnheader", { name: /Vendor/ }).getAttribute("aria-sort")).toBe("none");
  });

  it("flips and starts sorts on a header click, and leaves the URL clean for the default sort", async () => {
    mocks.q = new URLSearchParams("sort=placed");
    get({ "/vendors/performance": perf([row()]) });
    renderUi(<PerformanceView />);
    const user = userEvent.setup();
    await screen.findByText("Deepa Staffing");
    expect(screen.getByRole("columnheader", { name: /Placed/ }).getAttribute("aria-sort")).toBe("ascending");
    await user.click(within(screen.getByRole("columnheader", { name: /Placed/ })).getByRole("button"));
    expect(mocks.setParams).toHaveBeenCalledWith({ sort: "-placed", page: null });
    await user.click(within(screen.getByRole("columnheader", { name: /Supplied/ })).getByRole("button"));
    expect(mocks.setParams).toHaveBeenCalledWith({ sort: "-supplied", page: null });
    await user.click(within(screen.getByRole("columnheader", { name: /Vendor/ })).getByRole("button"));
    expect(mocks.setParams).toHaveBeenCalledWith({ sort: null, page: null });
  });

  it("changes filters, dates, search and page through the URL", async () => {
    get({ "/vendors/performance": perf([row()], 45), "/employees": ok({ items: [{ id: "m1", name: "Deepa Manager" }], total: 1, page: 1, pageSize: 100 }) });
    renderUi(<PerformanceView />);
    const user = userEvent.setup();
    await screen.findByText("Deepa Staffing");
    await choose(user, screen.getByRole("combobox", { name: "Filter by status" }), "On hold");
    expect(mocks.setParams).toHaveBeenCalledWith({ status: "ON_HOLD", page: null });
    await choose(user, screen.getByRole("combobox", { name: "Filter by manager" }), "Deepa Manager");
    expect(mocks.setParams).toHaveBeenCalledWith({ manager: "m1", page: null });
    await choose(user, screen.getByRole("combobox", { name: "Filter by manager" }), /^Me \(/);
    expect(mocks.setParams).toHaveBeenCalledWith({ manager: "me", page: null });
    fireEvent.change(screen.getByLabelText("Supplied from"), { target: { value: "2026-11-01" } });
    expect(mocks.setParams).toHaveBeenCalledWith({ from: "2026-11-01", page: null });
    fireEvent.change(screen.getByLabelText("Supplied to"), { target: { value: "2026-11-30" } });
    expect(mocks.setParams).toHaveBeenCalledWith({ to: "2026-11-30", page: null });
    await user.type(screen.getByLabelText("Search vendors"), "pune{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "pune", page: null });
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
  });

  it("clears status and manager back to all", async () => {
    mocks.q = new URLSearchParams("status=ACTIVE&manager=m1");
    get({ "/vendors/performance": perf([row()]) });
    renderUi(<PerformanceView />);
    const user = userEvent.setup();
    await screen.findByText("Deepa Staffing");
    await choose(user, screen.getByRole("combobox", { name: "Filter by status" }), "All statuses");
    expect(mocks.setParams).toHaveBeenCalledWith({ status: null, page: null });
    await choose(user, screen.getByRole("combobox", { name: "Filter by manager" }), "All managers");
    expect(mocks.setParams).toHaveBeenCalledWith({ manager: null, page: null });
  });

  it("gives a Manager no manager filter, never sends ownerId and no managers lookup, but keeps the priority ranking", async () => {
    mocks.role = "MANAGER";
    mocks.q = new URLSearchParams("manager=m1");
    get({ "/vendors/performance": perf([row()]) });
    renderUi(<PerformanceView />);
    await screen.findByText("Deepa Staffing");
    expect(screen.queryByRole("combobox", { name: "Filter by manager" })).toBeNull();
    expect(mocks.api.GET).not.toHaveBeenCalledWith("/employees", expect.anything());
    expect(mocks.api.GET).toHaveBeenCalledWith("/vendors/performance", { params: { query: expect.objectContaining({ ownerId: undefined }) } });
    expect(screen.getByRole("button", { name: "Priority ranking" })).toBeTruthy();
  });

  it("hides the priority ranking from Accounts", async () => {
    mocks.role = "ACCOUNTS";
    get({ "/vendors/performance": perf([row()]) });
    renderUi(<PerformanceView />);
    await screen.findByText("Deepa Staffing");
    expect(screen.queryByRole("button", { name: "Priority ranking" })).toBeNull();
  });
});

describe("StatementView", () => {
  const vendors = ok({ items: [{ id: "v1", code: 4, name: "Deepa Staffing" }], total: 1, page: 1, pageSize: 100 });
  const totals = { submissionsCount: 3, joiningsCount: 1, ticketsCount: 1, openingPaise: 0, earningsPaise: 500000, deductionsPaise: 5000, paidPaise: 100000, closingPaise: 395000 };
  const line = (over: Record<string, unknown> = {}) => ({ key: "l1", date: "2026-11-02", kind: "EARNING", code: 3, detail: "Joined 1 Nov", candidate: { name: "Deepa Candidate" }, amountPaise: 500000, balancePaise: 500000, ...over });
  const statement = (over: Record<string, unknown> = {}) =>
    ok({
      vendor: { name: "Deepa Staffing", code: 4 },
      from: "2026-11-01",
      to: "2026-11-30",
      totals,
      forecast: { count: 0, expectedPaise: 0, unpricedCount: 0 },
      items: [line()],
      total: 1,
      page: 1,
      pageSize: 20,
      ...over,
    });

  it("shows No access to a Recruiter", () => {
    mocks.role = "RECRUITER";
    renderUi(<StatementView />);
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("asks to choose a vendor first, and sends nothing for the statement", async () => {
    get({ "/vendors": vendors });
    renderUi(<StatementView />);
    expect(await screen.findByText("Choose a vendor", { selector: "h2, p, div" })).toBeTruthy();
    expect(mocks.api.GET).not.toHaveBeenCalledWith("/vendors/{id}/statement", expect.anything());
    expect((screen.getByRole("button", { name: /Print/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Export CSV/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("puts the chosen vendor into the URL", async () => {
    get({ "/vendors": vendors });
    renderUi(<StatementView />);
    await choose(userEvent.setup(), await screen.findByRole("combobox", { name: "Choose a vendor" }), "Deepa Staffing");
    expect(mocks.setParams).toHaveBeenCalledWith({ vendor: "v1", page: null });
  });

  it("prints totals, lines with references, negative amounts and the forecast note", async () => {
    mocks.q = new URLSearchParams("vendor=v1&from=2026-11-01&to=2026-11-30");
    get({
      "/vendors": vendors,
      "/vendors/{id}/statement": statement({
        forecast: { count: 2, expectedPaise: 1000000, unpricedCount: 1 },
        items: [
          line(),
          line({ key: "l2", kind: "TICKET", code: 9, detail: null, candidate: null, amountPaise: null, balancePaise: 500000 }),
          line({ key: "l3", kind: "CANCELLATION", code: null, detail: null, amountPaise: -5000, balancePaise: 495000 }),
          line({ key: "l4", kind: "SUBMISSION", code: null, detail: "Submitted 2 Nov", amountPaise: null }),
        ],
      }),
    });
    renderUi(<StatementView />);
    expect(await screen.findByText(/3 submitted/)).toBeTruthy();
    expect(screen.getByText("VPY-0003")).toBeTruthy();
    expect(screen.getByText("VTK-0009")).toBeTruthy();
    expect(screen.getByText(/Not yet payable: 2 selected placements could earn about/)).toBeTruthy();
    expect(screen.getByText(/1 still need a CTC/)).toBeTruthy();
    expect(screen.getByText("Cancelled payout")).toBeTruthy();
    expect(screen.getByText("Earned")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(3);
  });

  it("words one placement and one ticket in the singular and the open-ended range", async () => {
    mocks.q = new URLSearchParams("vendor=v1");
    get({
      "/vendors": vendors,
      "/vendors/{id}/statement": statement({ from: null, to: null, forecast: { count: 1, expectedPaise: 100000, unpricedCount: 0 } }),
    });
    renderUi(<StatementView />);
    expect(await screen.findByText(/Since the start to today/)).toBeTruthy();
    expect(screen.getByText(/1 ticket$/)).toBeTruthy();
    expect(screen.getByText(/1 selected placement could earn/)).toBeTruthy();
  });

  it("shows an empty-range message, an inverted-range message and the API's error", async () => {
    mocks.q = new URLSearchParams("vendor=v1");
    get({ "/vendors": vendors, "/vendors/{id}/statement": statement({ items: [], total: 0 }) });
    renderUi(<StatementView />);
    expect(await screen.findByText("Nothing in these dates")).toBeTruthy();
    cleanup();
    mocks.q = new URLSearchParams("vendor=v1&from=2026-12-01&to=2026-11-01");
    renderUi(<StatementView />);
    expect(await screen.findByText("The to date is before the from date")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Export CSV/ }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    mocks.q = new URLSearchParams("vendor=v1");
    get({ "/vendors": vendors, "/vendors/{id}/statement": fail(403, "Not your vendor.") });
    renderUi(<StatementView />);
    expect(await screen.findByText(/No access|Not your vendor\./)).toBeTruthy();
  });

  it("sends only valid dates and page to the API, and changes dates and page through the URL", async () => {
    mocks.q = new URLSearchParams("vendor=v1&from=2026-11-01&page=2");
    get({ "/vendors": vendors, "/vendors/{id}/statement": statement({ total: 45 }) });
    renderUi(<StatementView />);
    const user = userEvent.setup();
    await screen.findByText(/3 submitted/);
    expect(mocks.api.GET).toHaveBeenCalledWith("/vendors/{id}/statement", { params: { path: { id: "v1" }, query: { from: "2026-11-01", to: undefined, page: 2, pageSize: 20 } } });
    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2026-10-01" } });
    expect(mocks.setParams).toHaveBeenCalledWith({ from: "2026-10-01", page: null });
    fireEvent.change(screen.getByLabelText("To date"), { target: { value: "2026-12-01" } });
    expect(mocks.setParams).toHaveBeenCalledWith({ to: "2026-12-01", page: null });
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
  });

  it("prints through the browser's print dialog", async () => {
    mocks.q = new URLSearchParams("vendor=v1");
    get({ "/vendors": vendors, "/vendors/{id}/statement": statement() });
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    renderUi(<StatementView />);
    await screen.findByText(/3 submitted/);
    await userEvent.setup().click(screen.getByRole("button", { name: /Print/ }));
    expect(print).toHaveBeenCalled();
    print.mockRestore();
  });

  it("exports the CSV for the range under a name with the vendor code and dates", async () => {
    mocks.q = new URLSearchParams("vendor=v1&from=2026-11-01&to=2026-11-30");
    mocks.api.GET.mockImplementation((path: string) => Promise.resolve(path === "/vendors" ? vendors : path === "/vendors/{id}/statement" ? statement() : ok(new Blob(["csv"]))));
    renderUi(<StatementView />);
    await screen.findByText(/3 submitted/);
    await userEvent.setup().click(screen.getByRole("button", { name: /Export CSV/ }));
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(expect.any(Blob), "vendor-statement-VEN-0004-2026-11-01-to-2026-11-30.csv"));
    expect(mocks.api.GET).toHaveBeenCalledWith("/vendors/{id}/statement/export", { params: { path: { id: "v1" }, query: { from: "2026-11-01", to: "2026-11-30" } }, parseAs: "blob" });
  });

  it("names an open-ended export with start and today, and toasts the API's sentence when it fails", async () => {
    mocks.q = new URLSearchParams("vendor=v1");
    mocks.api.GET.mockImplementation((path: string) => Promise.resolve(path === "/vendors" ? vendors : path === "/vendors/{id}/statement" ? statement() : ok(new Blob(["csv"]))));
    renderUi(<StatementView />);
    await screen.findByText(/3 submitted/);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Export CSV/ }));
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(expect.any(Blob), "vendor-statement-VEN-0004-start-to-today.csv"));
    mocks.api.GET.mockImplementation((path: string) => Promise.resolve(path === "/vendors" ? vendors : path === "/vendors/{id}/statement" ? statement() : fail(500, "Export failed.")));
    await user.click(screen.getByRole("button", { name: /Export CSV/ }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("Export failed."));
  });
});
