// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ReportsView } from "./reports-view";

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  report: vi.fn(),
  exporter: { mutate: vi.fn(), isPending: false },
  role: "BOSS",
  toast: { success: vi.fn(), error: vi.fn() },
  saveBlob: vi.fn(),
}));
vi.mock("./queries", () => ({ useReport: mocks.report, useExportReport: () => mocks.exporter }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/save-blob", () => ({ saveBlob: mocks.saveBlob }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("./recruiter-comparison", () => ({ RecruiterComparisonTab: () => <p>compare tab body</p> }));
vi.mock("./dropouts", () => ({ DropoutsTab: () => <p>dropouts tab body</p> }));
vi.mock("./recruiter-workload", () => ({ RecruiterWorkloadTab: () => <p>workload tab body</p> }));
vi.mock("./report-builder", () => ({ ReportBuilder: () => <p>builder body</p> }));
vi.mock("./schedules-tab", () => ({ SchedulesTab: () => <p>schedules body</p> }));
vi.mock("./team-report-dialog", () => ({ TeamReportButton: () => <button type="button">Team report</button> }));
vi.mock("@/components/patterns/search-box", () => ({
  SearchBox: ({ onSearch, label }: { onSearch: (v: string) => void; label: string }) => (
    <button type="button" onClick={() => onSearch("deepa")}>
      {label}
    </button>
  ),
}));
vi.mock("@/components/patterns/date-filter", () => ({
  DateRangeFilter: ({ from, to, onFrom, onTo }: { from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void }) => (
    <div>
      <p>
        window {from} to {to}
      </p>
      <button type="button" onClick={() => onFrom("2026-10-01")}>
        set from
      </button>
      <button type="button" onClick={() => onTo("2026-10-31")}>
        set to
      </button>
    </div>
  ),
}));

const report = (over: Record<string, unknown> = {}) => ({
  title: "Recruiter report",
  from: "2026-10-01",
  to: "2026-10-31",
  columns: [
    { key: "name", label: "Recruiter", format: "TEXT" },
    { key: "code", label: "Code", format: "CODE" },
    { key: "joinings", label: "Joinings", format: "COUNT" },
    { key: "rate", label: "Rate", format: "PERCENT" },
    { key: "revenue", label: "Revenue", format: "MONEY" },
  ],
  items: [
    { id: "r1", cells: ["Deepa", "REC-0001", 4, 12.5, 1234500] },
    { id: "r2", cells: ["Deepa Two", "REC-0002", 2, null, 100] },
  ],
  totals: ["Total", null, 6, 12.5, 1234600],
  page: 1,
  pageSize: 20,
  total: 2,
  ...over,
});
const ok = (data: unknown, extra: Record<string, unknown> = {}) => mocks.report.mockReturnValue({ data, isPending: false, isPlaceholderData: false, error: null, isFetching: false, ...extra });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.q = new URLSearchParams();
  mocks.role = "BOSS";
  mocks.exporter.isPending = false;
  ok(report());
});
afterEach(cleanup);

describe("ReportsView access", () => {
  it("shows No access to a Recruiter", () => {
    mocks.role = "RECRUITER";
    render(<ReportsView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("an Accounts user sees only the finance tabs and no compare tabs", () => {
    mocks.role = "ACCOUNTS";
    render(<ReportsView />);
    expect(screen.getByRole("tab", { name: /Client billing/i })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /Compare recruiters/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Custom report/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Schedules/ })).toBeNull();
    expect(mocks.report).toHaveBeenCalledWith("CLIENT_BILLING", expect.anything());
  });

  it("a Team Lead gets the recruiter tabs but not the builder or schedules", () => {
    mocks.role = "TL";
    render(<ReportsView />);
    expect(screen.getByRole("tab", { name: /Compare recruiters/ })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /Custom report/ })).toBeNull();
  });

  it("a Team Lead who types ?report=custom still gets the report, not the builder", () => {
    mocks.role = "TL";
    mocks.q = new URLSearchParams("report=custom");
    render(<ReportsView />);
    expect(screen.queryByText("builder body")).toBeNull();
    expect(screen.getByText("Export CSV")).toBeTruthy();
  });
});

describe("ReportsView report tab", () => {
  it("prints the columns, formatted cells, dash for null and a totals footer", () => {
    render(<ReportsView />);
    const table = screen.getByRole("table");
    expect(within(table).getByText("Recruiter")).toBeTruthy();
    expect(within(table).getByText("REC-0001")).toBeTruthy();
    expect(within(table).getAllByText("12.5%")).toHaveLength(2);
    expect(within(table).getByText("—")).toBeTruthy();
    expect(within(table).getByText("Total")).toBeTruthy();
    expect(within(table).getByText(/12,346\.00/)).toBeTruthy();
  });

  it("passes the URL filters to the query", () => {
    mocks.q = new URLSearchParams("report=CLIENT_BILLING&q=deepa&from=2026-09-01&to=2026-09-30&costCentre=CC-1");
    render(<ReportsView />);
    expect(mocks.report).toHaveBeenCalledWith("CLIENT_BILLING", expect.objectContaining({ q: "deepa", from: "2026-09-01", to: "2026-09-30", costCentre: "CC-1" }));
  });

  it("ignores a report or status that is not valid", () => {
    mocks.q = new URLSearchParams("report=NOPE&status=NOPE");
    render(<ReportsView />);
    expect(mocks.report).toHaveBeenCalledWith("RECRUITER", expect.objectContaining({ status: undefined }));
  });

  it("falls back to the API's window in the date filter", () => {
    render(<ReportsView />);
    expect(screen.getByText("window 2026-10-01 to 2026-10-31")).toBeTruthy();
  });

  it("writes search and dates to the URL, resetting the page", async () => {
    const user = userEvent.setup();
    render(<ReportsView />);
    await user.click(screen.getByRole("button", { name: "Search report" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("button", { name: "set from" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ from: "2026-10-01", page: null });
    await user.click(screen.getByRole("button", { name: "set to" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ to: "2026-10-31", page: null });
  });

  it("switches report with a tab and clears the filters", async () => {
    const user = userEvent.setup();
    render(<ReportsView />);
    await user.click(screen.getAllByRole("tab")[4]);
    expect(mocks.setParams).toHaveBeenCalledWith(expect.objectContaining({ report: "VENDOR", q: null, status: null, costCentre: null, page: null, dataset: null, cols: null, filter: null }));
  });

  it("has a status filter on a report that offers one", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("report=CLIENT");
    render(<ReportsView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    const options = await screen.findAllByRole("option");
    expect(options[0].textContent).toBe("All statuses");
    await user.click(options[1]);
    expect(mocks.setParams).toHaveBeenCalledWith({ status: expect.any(String), page: null });
  });

  it("clears the status filter with the All option, and calls expenses a category", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("report=EXPENSES&status=TRAVEL");
    render(<ReportsView />);
    await user.click(screen.getByRole("combobox", { name: "Filter by category" }));
    const all = await screen.findByRole("option", { name: "All categories" });
    await user.click(all);
    expect(mocks.setParams).toHaveBeenCalledWith({ status: null, page: null });
  });

  it("has a cost centre box on client billing only", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("report=CLIENT_BILLING");
    render(<ReportsView />);
    await user.click(screen.getByRole("button", { name: "Filter by cost centre" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ costCentre: "deepa", page: null });
    cleanup();
    mocks.q = new URLSearchParams("report=RECRUITER");
    render(<ReportsView />);
    expect(screen.queryByRole("button", { name: "Filter by cost centre" })).toBeNull();
  });

  it("shows a skeleton while loading and the API's error on failure", () => {
    ok(undefined, { isPending: true });
    const view = render(<ReportsView />);
    expect(screen.queryByRole("table")).toBeNull();
    expect((screen.getByRole("button", { name: /Export CSV/ }) as HTMLButtonElement).disabled).toBe(true);
    view.unmount();
    ok(undefined, { isPending: false, error: new ApiError(500, ["Report failed to build."]) });
    render(<ReportsView />);
    expect(screen.getByText("Report failed to build.")).toBeTruthy();
  });

  it("explains an empty report, and an empty filtered one with the filter noun", () => {
    ok(report({ items: [], total: 0 }));
    const view = render(<ReportsView />);
    expect(screen.getByText("Nothing to report yet")).toBeTruthy();
    expect((screen.getByRole("button", { name: /Export CSV/ }) as HTMLButtonElement).disabled).toBe(true);
    view.unmount();
    mocks.q = new URLSearchParams("report=CLIENT&q=zzz");
    render(<ReportsView />);
    expect(screen.getByText("Nothing matches these filters")).toBeTruthy();
    expect(screen.getByText("Try another search or status.")).toBeTruthy();
  });

  it("an empty filtered report with no status filter says only to search again", () => {
    ok(report({ items: [], total: 0 }));
    mocks.q = new URLSearchParams("report=RECRUITER&q=zzz");
    render(<ReportsView />);
    expect(screen.getByText("Try another search.")).toBeTruthy();
  });
});

describe("ReportsView export", () => {
  it("exports exactly what is on screen and saves the file", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("report=CLIENT&q=deepa&status=ACTIVE");
    render(<ReportsView />);
    await user.click(screen.getByRole("button", { name: /Export CSV/ }));
    const [arg, opts] = mocks.exporter.mutate.mock.calls[0];
    expect(arg).toEqual({ kind: "CLIENT", params: { q: "deepa", from: "2026-10-01", to: "2026-10-31", status: "ACTIVE", costCentre: undefined } });
    const blob = new Blob(["x"]);
    opts.onSuccess(blob);
    expect(mocks.saveBlob).toHaveBeenCalledWith(blob, "recruiter-report-2026-10-01-to-2026-10-31.csv");
    opts.onError(new ApiError(500, ["Export failed."]));
    expect(mocks.toast.error).toHaveBeenCalledWith("Export failed.");
  });

  it("is off while the data is a placeholder or an export is running", () => {
    ok(report(), { isPlaceholderData: true });
    const view = render(<ReportsView />);
    expect((screen.getByRole("button", { name: /Export CSV/ }) as HTMLButtonElement).disabled).toBe(true);
    view.unmount();
    mocks.exporter.isPending = true;
    ok(report());
    render(<ReportsView />);
    expect(screen.getByRole("button", { name: /Exporting…/ })).toBeTruthy();
  });

  it("is off over the row limit and says why", () => {
    ok(report({ total: 5000 }));
    render(<ReportsView />);
    expect((screen.getByRole("button", { name: /Export CSV/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/This report has 5000 rows\. An export holds at most 1000/)).toBeTruthy();
  });

  it("explains the CSV when it is allowed", () => {
    render(<ReportsView />);
    expect(screen.getByText(/The CSV holds every matching row, up to 1000/)).toBeTruthy();
  });
});

describe("ReportsView other tabs", () => {
  it.each([
    ["compare", "compare tab body"],
    ["workload", "workload tab body"],
    ["dropouts", "dropouts tab body"],
    ["custom", "builder body"],
    ["schedules", "schedules body"],
  ])("shows the %s tab and no report export", (name, body) => {
    mocks.q = new URLSearchParams(`report=${name}`);
    render(<ReportsView />);
    expect(screen.getByText(body)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Export CSV/ })).toBeNull();
    expect(mocks.report).toHaveBeenCalledWith(null, expect.anything());
  });

  it("the schedules tab has no team report button but the others do", () => {
    mocks.q = new URLSearchParams("report=schedules");
    const view = render(<ReportsView />);
    expect(screen.queryByRole("button", { name: "Team report" })).toBeNull();
    view.unmount();
    mocks.q = new URLSearchParams("report=compare");
    render(<ReportsView />);
    expect(screen.getByRole("button", { name: "Team report" })).toBeTruthy();
  });

  it("opens a non-report tab through the tab bar", async () => {
    const user = userEvent.setup();
    render(<ReportsView />);
    await user.click(screen.getByRole("tab", { name: /Custom report/ }));
    expect(mocks.setParams).toHaveBeenCalledWith(expect.objectContaining({ report: "custom" }));
  });
});
