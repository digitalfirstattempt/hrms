// @vitest-environment jsdom
import { BUILDER_DATASETS, BUILDER_PDF_MAX_COLUMNS, builderColumnsFor } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ReportBuilder } from "./report-builder";

const mocks = vi.hoisted(() => ({
  q: new URLSearchParams(),
  setParams: vi.fn(),
  builder: vi.fn(),
  download: { mutate: vi.fn(), isPending: false, variables: undefined as { params: { format: string } } | undefined },
  fields: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  saveBlob: vi.fn(),
}));
vi.mock("./queries", () => ({ useBuilder: mocks.builder, useBuilderDownload: () => mocks.download }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "BOSS" }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.q, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/lib/save-blob", () => ({ saveBlob: mocks.saveBlob }));
vi.mock("@/lib/candidate-fields", () => ({ useCandidateFields: mocks.fields }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => `Stage ${s}` }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/components/patterns/search-box", () => ({
  SearchBox: ({ onSearch }: { onSearch: (v: string) => void }) => (
    <button type="button" onClick={() => onSearch("deepa")}>
      run search
    </button>
  ),
}));
vi.mock("@/components/patterns/date-filter", () => ({
  DateRangeFilter: ({ from, to, onFrom, onTo }: { from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void }) => (
    <div>
      <p>
        window {from} to {to}
      </p>
      <button type="button" onClick={() => onFrom("2026-10-02")}>
        set from
      </button>
      <button type="button" onClick={() => onTo("2026-10-30")}>
        set to
      </button>
    </div>
  ),
}));

const data = (over: Record<string, unknown> = {}) => ({
  title: "Candidates",
  from: "2026-10-01",
  to: "2026-10-31",
  columns: [
    { key: "code", label: "Code", format: "CODE" },
    { key: "name", label: "Name", format: "TEXT" },
    { key: "count", label: "Count", format: "COUNT" },
  ],
  items: [{ id: "a", cells: ["CAND-0001", "Deepa", 3] }],
  page: 1,
  pageSize: 20,
  total: 1,
  ...over,
});
const ok = (d: unknown, extra: Record<string, unknown> = {}) => mocks.builder.mockReturnValue({ data: d, isPending: false, isPlaceholderData: false, error: null, isFetching: false, ...extra });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.q = new URLSearchParams();
  mocks.download.isPending = false;
  mocks.download.variables = undefined;
  mocks.fields.mockReturnValue({ data: { items: [] } });
  ok(data());
});
afterEach(cleanup);

const checkboxes = () => screen.getAllByRole("checkbox") as HTMLInputElement[];
const ticked = () => checkboxes().filter((c) => c.checked).length;

describe("ReportBuilder setup", () => {
  it("starts on the first dataset with its preset columns ticked and queries them", () => {
    render(<ReportBuilder />);
    const preset = builderColumnsFor("BOSS", "CANDIDATES").filter((c) => c.preset);
    expect(ticked()).toBe(preset.length);
    expect(mocks.builder).toHaveBeenCalledWith("CANDIDATES", expect.objectContaining({ columns: preset.map((c) => c.key), q: undefined, filter: undefined }));
    expect(screen.getByText("1 row")).toBeTruthy();
  });

  it("uses the columns from the URL, in the dataset's own order", () => {
    mocks.q = new URLSearchParams("cols=name,code");
    render(<ReportBuilder />);
    expect(ticked()).toBe(2);
    expect(mocks.builder).toHaveBeenCalledWith("CANDIDATES", expect.objectContaining({ columns: ["code", "name"] }));
  });

  it("falls back to the presets when the URL's columns are not offered", () => {
    mocks.q = new URLSearchParams("cols=bogus&dataset=NOPE");
    render(<ReportBuilder />);
    expect(mocks.builder).toHaveBeenCalledWith(BUILDER_DATASETS[0], expect.anything());
  });

  it("adds a column per live custom field for candidates", () => {
    mocks.fields.mockReturnValue({ data: { items: [{ id: "f1", name: "Notice period", type: "TEXT", archivedAt: null }] } });
    render(<ReportBuilder />);
    expect(checkboxes().length).toBe(builderColumnsFor("BOSS", "CANDIDATES").length + 1);
  });

  it("works while the custom fields are still loading", () => {
    mocks.fields.mockReturnValue({ data: undefined });
    render(<ReportBuilder />);
    expect(checkboxes().length).toBe(builderColumnsFor("BOSS", "CANDIDATES").length);
  });

  it("unticks a column and writes the rest to the URL", async () => {
    const user = userEvent.setup();
    render(<ReportBuilder />);
    const before = builderColumnsFor("BOSS", "CANDIDATES").filter((c) => c.preset).map((c) => c.key);
    await user.click(checkboxes().find((c) => c.checked) as HTMLInputElement);
    expect(mocks.setParams).toHaveBeenCalledWith({ cols: before.slice(1).join(","), page: null });
  });

  it("ticks another column", async () => {
    const user = userEvent.setup();
    render(<ReportBuilder />);
    await user.click(checkboxes().find((c) => !c.checked) as HTMLInputElement);
    const call = mocks.setParams.mock.calls[0][0];
    expect(call.cols.split(",").length).toBe(ticked() + 1);
  });

  it("will not untick the last column", () => {
    mocks.q = new URLSearchParams("cols=name");
    render(<ReportBuilder />);
    const only = checkboxes().find((c) => c.checked) as HTMLInputElement;
    expect(only.disabled).toBe(true);
  });

  it("changes the dataset, clearing the columns, search and filter", async () => {
    const user = userEvent.setup();
    render(<ReportBuilder />);
    await user.click(screen.getByRole("combobox", { name: "What to report on" }));
    const options = await screen.findAllByRole("option");
    await user.click(options[1]);
    expect(mocks.setParams).toHaveBeenCalledWith({ dataset: BUILDER_DATASETS[1], cols: null, q: null, filter: null, page: null });
  });

  it("choosing the first dataset again clears ?dataset", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("dataset=SUBMISSIONS");
    render(<ReportBuilder />);
    await user.click(screen.getByRole("combobox", { name: "What to report on" }));
    const options = await screen.findAllByRole("option");
    await user.click(options[0]);
    expect(mocks.setParams).toHaveBeenCalledWith({ dataset: null, cols: null, q: null, filter: null, page: null });
  });

  it("writes search and dates to the URL", async () => {
    const user = userEvent.setup();
    render(<ReportBuilder />);
    await user.click(screen.getByRole("button", { name: "run search" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("button", { name: "set from" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ from: "2026-10-02", page: null });
    await user.click(screen.getByRole("button", { name: "set to" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ to: "2026-10-30", page: null });
    expect(screen.getByText("window 2026-10-01 to 2026-10-31")).toBeTruthy();
  });

  it("has no filter for a dataset without one", () => {
    render(<ReportBuilder />);
    expect(screen.queryByRole("combobox", { name: /^Filter by/ })).toBeNull();
  });
});

describe("ReportBuilder filters", () => {
  it("a submissions report filters by stage with the agency's stage names", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("dataset=SUBMISSIONS");
    render(<ReportBuilder />);
    await user.click(screen.getByRole("combobox", { name: "Filter by stage" }));
    const options = await screen.findAllByRole("option");
    expect(options[0].textContent).toBe("All stages");
    expect(options[1].textContent).toMatch(/^Stage /);
    await user.click(options[1]);
    expect(mocks.setParams).toHaveBeenCalledWith({ filter: expect.any(String), page: null });
  });

  it("clears a chosen stage with All stages and sends the chosen one to the query", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("dataset=SUBMISSIONS&filter=JOINED");
    render(<ReportBuilder />);
    expect(mocks.builder).toHaveBeenLastCalledWith("SUBMISSIONS", expect.objectContaining({ filter: "JOINED" }));
    await user.click(screen.getByRole("combobox", { name: "Filter by stage" }));
    await user.click(await screen.findByRole("option", { name: "All stages" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ filter: null, page: null });
  });

  it("an invoices report filters by standing", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("dataset=INVOICES");
    render(<ReportBuilder />);
    await user.click(screen.getByRole("combobox", { name: "Filter by standing" }));
    const options = await screen.findAllByRole("option");
    expect(options[0].textContent).toBe("All standings");
    expect(options[1].textContent).not.toMatch(/^Stage /);
  });
});

describe("ReportBuilder rows", () => {
  it("prints the preview table with formatted cells", () => {
    render(<ReportBuilder />);
    expect(screen.getByText("CAND-0001")).toBeTruthy();
    expect(screen.getByText("Deepa")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Count" })).toBeTruthy();
  });

  it("shows Counting rows and a skeleton while loading", () => {
    ok(undefined, { isPending: true });
    render(<ReportBuilder />);
    expect(screen.getByText("Counting rows…")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    for (const button of screen.getAllByRole("button", { name: /^Download/ })) expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the API's error", () => {
    ok(undefined, { isPending: false, error: new ApiError(400, ["Pick a valid column."]) });
    render(<ReportBuilder />);
    expect(screen.getByText("Pick a valid column.")).toBeTruthy();
  });

  it("explains an empty report, with and without filters", () => {
    ok(data({ items: [], total: 0 }));
    const view = render(<ReportBuilder />);
    expect(screen.getByText("Nothing to report yet")).toBeTruthy();
    expect(screen.getByText("0 rows")).toBeTruthy();
    view.unmount();
    mocks.q = new URLSearchParams("dataset=SUBMISSIONS&q=zzz");
    render(<ReportBuilder />);
    expect(screen.getByText("Nothing matches these filters")).toBeTruthy();
    expect(screen.getByText("Try another search or stage, or wider dates.")).toBeTruthy();
  });

  it("an empty filtered report for a dataset with no filter drops the filter name", () => {
    ok(data({ items: [], total: 0 }));
    mocks.q = new URLSearchParams("q=zzz");
    render(<ReportBuilder />);
    expect(screen.getByText("Try another search, or wider dates.")).toBeTruthy();
  });
});

describe("ReportBuilder downloads", () => {
  it("downloads Excel with the on-screen window, then saves the file", async () => {
    const user = userEvent.setup();
    mocks.q = new URLSearchParams("dataset=SUBMISSIONS&filter=JOINED&q=deepa");
    render(<ReportBuilder />);
    await user.click(screen.getByRole("button", { name: "Download Excel" }));
    const [arg, opts] = mocks.download.mutate.mock.calls[0];
    expect(arg.dataset).toBe("SUBMISSIONS");
    expect(arg.params).toMatchObject({ q: "deepa", from: "2026-10-01", to: "2026-10-31", filter: "JOINED", format: "XLSX" });
    const blob = new Blob(["x"]);
    opts.onSuccess(blob);
    expect(mocks.saveBlob).toHaveBeenCalledWith(blob, expect.stringMatching(/^candidates-2026-10-01-to-2026-10-31\.xlsx$/));
    opts.onError(new ApiError(500, ["Download failed."]));
    expect(mocks.toast.error).toHaveBeenCalledWith("Download failed.");
  });

  it("downloads a PDF", async () => {
    const user = userEvent.setup();
    render(<ReportBuilder />);
    await user.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(mocks.download.mutate.mock.calls[0][0].params.format).toBe("PDF");
  });

  it("does nothing while a download or a placeholder is in flight", async () => {
    const user = userEvent.setup();
    ok(data(), { isPlaceholderData: true });
    render(<ReportBuilder />);
    await user.click(screen.getByRole("button", { name: "Download Excel" }));
    expect(mocks.download.mutate).not.toHaveBeenCalled();
  });

  it("labels the running download", () => {
    mocks.download.isPending = true;
    mocks.download.variables = { params: { format: "PDF" } };
    render(<ReportBuilder />);
    expect(screen.getByRole("button", { name: /Preparing…/ })).toBeTruthy();
  });

  it("disables both downloads with no rows", () => {
    ok(data({ items: [], total: 0 }));
    render(<ReportBuilder />);
    for (const button of screen.getAllByRole("button", { name: /^Download/ })) expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("disables both downloads over the row limit and says why", () => {
    ok(data({ total: 9000 }));
    render(<ReportBuilder />);
    for (const button of screen.getAllByRole("button", { name: /^Download/ })) expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/This report has 9000 rows\. A download holds at most 5000/)).toBeTruthy();
  });

  it("disables only the PDF when too many columns are chosen", () => {
    const keys = builderColumnsFor("BOSS", "SUBMISSIONS").map((c) => c.key);
    expect(keys.length).toBeGreaterThan(BUILDER_PDF_MAX_COLUMNS);
    mocks.q = new URLSearchParams(`dataset=SUBMISSIONS&cols=${keys.join(",")}`);
    render(<ReportBuilder />);
    expect((screen.getByRole("button", { name: "Download PDF" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Download Excel" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText(/A PDF holds at most/)).toBeTruthy();
  });

  it("says a download holds every matching row when all is well", () => {
    render(<ReportBuilder />);
    expect(screen.getByText(/A download holds every matching row, up to 5000/)).toBeTruthy();
  });
});
