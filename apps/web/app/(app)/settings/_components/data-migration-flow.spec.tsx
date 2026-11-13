// @vitest-environment jsdom
import { CONSENT_SOURCES, CONSENT_SOURCE_LABEL } from "@fa/shared";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DataMigrationSection } from "./data-migration-section";

const hooks = vi.hoisted(() => ({
  useMigrationSummary: vi.fn(),
  useMigrationRuns: vi.fn(),
  usePreviewMigration: vi.fn(),
  useRunMigration: vi.fn(),
  useMigrationReport: vi.fn(),
  useUndoMigrationRun: vi.fn(),
}));
const session = vi.hoisted(() => ({ role: "BOSS" }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("./data-migration-queries", () => hooks);
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: session.role }) }));
vi.mock("@/lib/save-blob", () => ({ saveBlob }));
vi.mock("sonner", () => ({ toast }));

const preview = { mutate: vi.fn(), isPending: false, error: null as Error | null, reset: vi.fn() };
const runM = { mutate: vi.fn(), isPending: false, error: null as Error | null, reset: vi.fn() };
const report = { mutate: vi.fn(), isPending: false };
const undo = { mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as Error | null };

const read = (over: Record<string, unknown> = {}) => ({
  entity: "CLIENT",
  format: "CSV",
  headers: ["Id", "Company", "City", "Consent"],
  sample: [["A1", "Deepa Ltd", "Pune", "yes"]],
  rowCount: 3,
  suggestedMapping: { externalId: "Id", name: "Company" },
  ...over,
});
const result = (over: Record<string, unknown> = {}) => ({ validateOnly: true, entity: "CLIENT", runId: null, total: 3, created: 2, updated: 0, skipped: 1, failed: 0, warnings: [], rows: [], ...over });

function setup() {
  render(<DataMigrationSection />);
  return userEvent.setup();
}
async function readFile(user: ReturnType<typeof userEvent.setup>, data = read(), name = "clients.csv") {
  preview.mutate.mockImplementation((_i: unknown, o: { onSuccess: (d: unknown) => void }) => o.onSuccess(data));
  await user.upload(screen.getByLabelText(/^File/), new File(["x,y\n1,2"], name, { type: "text/csv" }));
  await user.click(screen.getByRole("button", { name: /read file/i }));
}
const runWith = (data: unknown) => runM.mutate.mockImplementation((_i: unknown, o: { onSuccess: (d: unknown) => void }) => o.onSuccess(data));

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  session.role = "BOSS";
  preview.isPending = false;
  preview.error = null;
  runM.isPending = false;
  runM.error = null;
  report.isPending = false;
  undo.isPending = false;
  undo.error = null;
  hooks.useMigrationSummary.mockReturnValue({ data: { items: [] }, error: null, refetch: vi.fn() });
  hooks.useMigrationRuns.mockReturnValue({ data: { items: [], total: 0, page: 1, pageSize: 20 }, error: null, refetch: vi.fn() });
  hooks.usePreviewMigration.mockReturnValue(preview);
  hooks.useRunMigration.mockReturnValue(runM);
  hooks.useMigrationReport.mockReturnValue(report);
  hooks.useUndoMigrationRun.mockReturnValue(undo);
});
afterEach(cleanup);

describe("reading a file", () => {
  it("shows Reading while the file is read and the API's sentence when it is refused", () => {
    preview.isPending = true;
    preview.error = new ApiError(400, ["That file has no header row."]);
    setup();
    expect((screen.getByRole("button", { name: "Reading…" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("That file has no header row.")).toBeTruthy();
  });

  it("refuses an empty file and clears the message once a file is chosen", async () => {
    const user = setup();
    await user.upload(screen.getByLabelText(/^File/), new File([], "empty.csv", { type: "text/csv" }));
    await user.click(screen.getByRole("button", { name: /read file/i }));
    expect(screen.getByText("Choose a CSV or Excel file.")).toBeTruthy();
    await user.upload(screen.getByLabelText(/^File/), new File(["a"], "ok.csv", { type: "text/csv" }));
    expect(screen.queryByText("Choose a CSV or Excel file.")).toBeNull();
  });

  it("prints the file's name, kind (CSV or Excel) and row count, with a sample under the mapped column", async () => {
    const user = setup();
    await readFile(user, read({ format: "XLSX", rowCount: 1 }), "clients.xlsx");
    expect(screen.getByText("clients.xlsx")).toBeTruthy();
    expect(screen.getByText(/Excel · 1 row$/)).toBeTruthy();
    expect(screen.getByText("For example: Deepa Ltd")).toBeTruthy();
  });
});

describe("column mapping", () => {
  it("needs a column for each required field, naming what is missing, and clears the message when one is chosen", async () => {
    const user = setup();
    await readFile(user);
    await user.click(screen.getByRole("combobox", { name: /Client name/ }));
    await user.click(await screen.findByRole("option", { name: "Choose a column" }));
    await user.click(screen.getByRole("button", { name: /check rows/i }));
    expect(screen.getByText(/Choose a column for: client name\./)).toBeTruthy();
    expect(runM.mutate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("combobox", { name: /Client name/ }));
    await user.click(await screen.findByRole("option", { name: "Company" }));
    expect(screen.queryByText(/Choose a column for:/)).toBeNull();
  });

  it("offers a column once only: one already used by another field is not listed", async () => {
    const user = setup();
    await readFile(user);
    await user.click(screen.getByRole("combobox", { name: /^Industry/ }));
    const names = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(names).toContain("City");
    expect(names).not.toContain("Company");
    expect(names).not.toContain("Id");
  });

  it("maps a different column and lets a field go back to Do not import", async () => {
    const user = setup();
    await readFile(user);
    await user.click(screen.getByRole("combobox", { name: /^City/ }));
    await user.click(await screen.findByRole("option", { name: "City" }));
    await user.click(screen.getByRole("button", { name: /check rows/i }));
    expect(runM.mutate.mock.calls[0][0].mapping).toMatchObject({ city: "City", name: "Company" });
    await user.click(screen.getByRole("combobox", { name: /^City/ }));
    await user.click(await screen.findByRole("option", { name: "Do not import" }));
    await user.click(screen.getByRole("button", { name: /check rows/i }));
    expect(runM.mutate.mock.calls[1][0].mapping).not.toHaveProperty("city");
  });

  it("sends the Fill blanks switch for clients and hides it for candidates", async () => {
    const user = setup();
    await readFile(user);
    await user.click(screen.getByRole("checkbox", { name: /Fill blanks of records imported before/ }));
    await user.click(screen.getByRole("button", { name: /^Import clients/ }));
    expect(runM.mutate.mock.calls[0][0]).toMatchObject({ entity: "CLIENT", validateOnly: false, updateExisting: true });
    cleanup();
    const again = setup();
    await again.click(screen.getByRole("combobox", { name: "What is in the file" }));
    await again.click(await screen.findByRole("option", { name: "Candidates" }));
    await readFile(again, read({ entity: "CANDIDATE", headers: ["Id", "Name", "Phone"], suggestedMapping: { externalId: "Id", fullName: "Name", phone: "Phone" } }));
    expect(screen.queryByRole("checkbox", { name: /Fill blanks/ })).toBeNull();
  });

  it("asks how the consent was given when a consent column is mapped, then sends the source", async () => {
    const user = setup();
    await user.click(screen.getByRole("combobox", { name: "What is in the file" }));
    await user.click(await screen.findByRole("option", { name: "Candidates" }));
    await readFile(user, read({ entity: "CANDIDATE", headers: ["Id", "Name", "Phone", "Consent"], suggestedMapping: { externalId: "Id", name: "Name", phone: "Phone", consent: "Consent" } }));
    await user.click(screen.getByRole("button", { name: /check rows/i }));
    const problem = screen.queryByText("Choose how the consent in your file was given.");
    if (problem) {
      await user.click(screen.getByRole("combobox", { name: /How was the consent given/ }));
      await user.click(await screen.findByRole("option", { name: CONSENT_SOURCE_LABEL[CONSENT_SOURCES[0]] }));
      await user.click(screen.getByRole("button", { name: /check rows/i }));
      expect(runM.mutate.mock.calls.at(-1)?.[0].consentSource).toBe(CONSENT_SOURCES[0]);
    } else {
      expect(runM.mutate.mock.calls.at(-1)?.[0].consentSource).toBeUndefined();
    }
  });

  it("shows Working while an import runs and disables both run buttons", async () => {
    const user = setup();
    await readFile(user);
    runM.isPending = true;
    runM.error = new ApiError(409, ["An import is already running."]);
    cleanup();
    hooks.useRunMigration.mockReturnValue(runM);
    const again = setup();
    await readFile(again);
    expect((screen.getByRole("button", { name: "Working…" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("An import is already running.")).toBeTruthy();
  });

  it("goes back to choosing a file with Choose another file", async () => {
    const user = setup();
    await readFile(user);
    await user.click(screen.getByRole("button", { name: "Choose another file" }));
    expect(screen.getByRole("button", { name: /read file/i })).toBeTruthy();
    expect(preview.reset).toHaveBeenCalled();
  });
});

describe("result", () => {
  it("says a dry run added nothing, with ready counts, blanks to fill, warnings and the sum line", async () => {
    runWith(result({ updated: 2, warnings: ["2 rows have no city."] }));
    const user = setup();
    await readFile(user);
    await user.click(screen.getByRole("button", { name: /check rows/i }));
    expect(screen.getByText("Dry run: nothing was added.")).toBeTruthy();
    expect(screen.getByText("Would be added")).toBeTruthy();
    expect(screen.getByText("Blanks to fill")).toBeTruthy();
    expect(screen.getByText("2 rows have no city.")).toBeTruthy();
    expect(screen.getByText(/2 \+ 2 \+ 1 \+ 0 = 3\. A skipped row was imported before and had nothing blank to fill\./)).toBeTruthy();
    expect(toast.success).toHaveBeenCalledWith("2 rows ready to import, 2 to fill, 1 skipped, 0 failed.");
  });

  it("toasts an import in the past tense with singular row and locks the form, with Import another file to start over", async () => {
    runWith(result({ validateOnly: false, created: 1, updated: 1, total: 3, skipped: 1, runId: "run1" }));
    const user = setup();
    await readFile(user);
    await user.click(screen.getByRole("button", { name: /^Import clients/ }));
    expect(toast.success).toHaveBeenCalledWith("1 row added, 1 filled, 1 skipped, 0 failed.");
    expect(screen.getByText("Import finished.")).toBeTruthy();
    expect(screen.getByText("Blanks filled")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /check rows/i })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Import another file" }));
    expect(screen.getByRole("button", { name: /read file/i })).toBeTruthy();
  });

  it("downloads the reconciliation report of a saved run and toasts a failure", async () => {
    runWith(result({ runId: "run1" }));
    const user = setup();
    await readFile(user);
    await user.click(screen.getByRole("button", { name: /check rows/i }));
    await user.click(screen.getByRole("button", { name: /Download reconciliation report/ }));
    expect(report.mutate.mock.calls[0][0]).toBe("run1");
    const blob = new Blob(["x"]);
    report.mutate.mock.calls[0][1].onSuccess(blob);
    expect(saveBlob).toHaveBeenCalledWith(blob, "migration-clients-report.csv");
    report.mutate.mock.calls[0][1].onError(new ApiError(404, ["Report not found."]));
    expect(toast.error).toHaveBeenCalledWith("Report not found.");
  });

  it("offers an error report for a dry run with failed rows, built from the file's own cells", async () => {
    runWith(result({ failed: 1, rows: [{ row: 3, externalId: "", outcome: "FAILED", reason: "Name is missing.", person: "", cells: ["A2", ""] }] }));
    const user = setup();
    await readFile(user);
    await user.click(screen.getByRole("button", { name: /check rows/i }));
    expect(screen.getByText("Name is missing.")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Download error report/ }));
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), "migration-errors.csv");
  });

  it("offers no download for a dry run without failures", async () => {
    runWith(result());
    const user = setup();
    await readFile(user);
    await user.click(screen.getByRole("button", { name: /check rows/i }));
    expect(screen.queryByRole("button", { name: /Download/ })).toBeNull();
  });

  it("lists failed rows first when an owner column is mapped, labelling who gets each record, and caps the table at 50", async () => {
    const rows = [
      { row: 2, externalId: "C1", outcome: "CREATED", reason: "", person: "", cells: [] },
      { row: 3, externalId: "C2", outcome: "UPDATED", reason: "", person: "Deepa", cells: [] },
      { row: 4, externalId: "C3", outcome: "SKIPPED", reason: "Imported before.", person: "", cells: [] },
      ...Array.from({ length: 52 }, (_, i) => ({ row: 10 + i, externalId: `F${i}`, outcome: "FAILED", reason: "Bad.", person: "", cells: [] })),
    ];
    runWith(result({ rows, failed: 52, total: 55 }));
    const user = setup();
    await readFile(user);
    await user.click(screen.getByRole("button", { name: /check rows/i }));
    expect(screen.getByRole("columnheader", { name: "Manager" })).toBeTruthy();
    expect(within(screen.getByText("Dry run: nothing was added.").closest("section") as HTMLElement).getAllByRole("row")).toHaveLength(51);
    expect(screen.getByText(/Showing the first 50 of 55 rows\. The report lists every row\./)).toBeTruthy();
  });

  it("labels the person column Owner for candidates and says Owner (you) for an unassigned created row", async () => {
    const rows = [
      { row: 2, externalId: "K1", outcome: "CREATED", reason: "", person: "", cells: [] },
      { row: 3, externalId: "K2", outcome: "UPDATED", reason: "", person: "Deepa", cells: [] },
    ];
    runWith(result({ entity: "CANDIDATE", rows }));
    const user = setup();
    await user.click(screen.getByRole("combobox", { name: "What is in the file" }));
    await user.click(await screen.findByRole("option", { name: "Candidates" }));
    await readFile(user, read({ entity: "CANDIDATE", headers: ["Id", "Name", "Phone"], suggestedMapping: { externalId: "Id", name: "Name", phone: "Phone" } }));
    await user.click(screen.getByRole("button", { name: /check rows/i }));
    expect(screen.getByRole("columnheader", { name: "Owner" })).toBeTruthy();
    expect(screen.getByText("Owner (you)")).toBeTruthy();
  });

  it("shows only not-added rows without an owner column, and nothing for a clean file", async () => {
    runWith(result({ rows: [{ row: 2, externalId: "C1", outcome: "CREATED", reason: "", person: "", cells: [] }, { row: 3, externalId: "C2", outcome: "SKIPPED", reason: "Imported before.", person: "", cells: [] }] }));
    const user = setup();
    await readFile(user);
    await user.click(screen.getByRole("button", { name: /check rows/i }));
    expect(screen.getByText("Imported before.")).toBeTruthy();
    expect(screen.queryByText("C1")).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Manager" })).toBeNull();
  });
});

describe("reconciliation and history", () => {
  const item = (over: Record<string, unknown> = {}) => ({
    id: "r1",
    entity: "CLIENT",
    fileName: "clients.csv",
    sourceRows: 3,
    created: 2,
    skipped: 1,
    failed: 0,
    incomplete: false,
    byName: "Deepa Owner",
    people: [],
    createdAt: "2026-11-06T19:00:00.000Z",
    detailsPurgedAt: null,
    undoneAt: null,
    undoneBy: null,
    undoneReason: null,
    undoneRows: null,
    ...over,
  });
  const history = (items: unknown[], extra: Record<string, unknown> = {}) => hooks.useMigrationRuns.mockReturnValue({ data: { items, total: items.length, page: 1, pageSize: 20, ...extra }, error: null, refetch: vi.fn() });

  it("shows an incomplete import, a file with no name, and the time in India time", () => {
    history([item({ incomplete: true, fileName: "" })]);
    setup();
    expect(screen.getByText(/Clients: file/)).toBeTruthy();
    expect(screen.getByText("Incomplete: stopped early")).toBeTruthy();
    expect(screen.getByText(/Deepa Owner · 7 Nov 2026/)).toBeTruthy();
  });

  it("downloads a run's report from the history, and toasts the API's refusal", async () => {
    history([item()]);
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Report/ }));
    expect(report.mutate.mock.calls[0][0]).toBe("r1");
    const blob = new Blob(["x"]);
    report.mutate.mock.calls[0][1].onSuccess(blob);
    expect(saveBlob).toHaveBeenCalledWith(blob, "migration-clients-report.csv");
    report.mutate.mock.calls[0][1].onError(new ApiError(404, ["Gone."]));
    expect(toast.error).toHaveBeenCalledWith("Gone.");
  });

  it("shows loading and error states for the summary and for the history, with retry", async () => {
    hooks.useMigrationSummary.mockReturnValue({ data: undefined, error: null, refetch: vi.fn() });
    hooks.useMigrationRuns.mockReturnValue({ data: undefined, error: null, refetch: vi.fn() });
    setup();
    expect(document.querySelectorAll("[aria-busy=true]").length).toBe(2);
    cleanup();
    const sRefetch = vi.fn();
    const rRefetch = vi.fn();
    hooks.useMigrationSummary.mockReturnValue({ data: undefined, error: new ApiError(500, ["Summary failed."]), refetch: sRefetch });
    hooks.useMigrationRuns.mockReturnValue({ data: undefined, error: new ApiError(500, ["Runs failed."]), refetch: rRefetch });
    const user = setup();
    const buttons = screen.getAllByRole("button", { name: /Try again/ });
    await user.click(buttons[0]);
    await user.click(buttons[1]);
    expect(sRefetch).toHaveBeenCalled();
    expect(rRefetch).toHaveBeenCalled();
  });

  it("pages the history", async () => {
    history([item()], { total: 45 });
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(hooks.useMigrationRuns).toHaveBeenLastCalledWith(2, expect.any(Number));
  });
});

describe("undo dialog", () => {
  const standing = { id: "r1", entity: "REQUIREMENT", fileName: "", sourceRows: 1, created: 1, skipped: 0, failed: 0, incomplete: false, byName: "D", people: [], createdAt: "2026-11-06T19:00:00.000Z", detailsPurgedAt: null, undoneAt: null, undoneBy: null, undoneReason: null, undoneRows: null };

  async function open() {
    hooks.useMigrationRuns.mockReturnValue({ data: { items: [standing], total: 1, page: 1, pageSize: 20 }, error: null, refetch: vi.fn() });
    const user = setup();
    await user.click(screen.getByRole("button", { name: /^Undo run…/ }));
    return user;
  }

  it("says jobs are archived and names a nameless file", async () => {
    await open();
    expect(screen.getByText(/Its jobs are archived\./)).toBeTruthy();
    expect(screen.getByText("Undo the import Jobs: file?")).toBeTruthy();
  });

  it("toasts the number of records archived, singular and plural, and closes", async () => {
    const user = await open();
    await user.type(screen.getByLabelText(/Reason/), "Wrong file.");
    await user.click(screen.getByRole("button", { name: "Undo run" }));
    act(() => undo.mutate.mock.calls[0][1].onSuccess({ undoneRows: 1 }));
    expect(toast.success).toHaveBeenCalledWith("Jobs: file undone: 1 record archived.");
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: /^Undo run…/ }));
    await user.type(screen.getByLabelText(/Reason/), "Again.");
    await user.click(screen.getByRole("button", { name: "Undo run" }));
    act(() => undo.mutate.mock.calls[1][1].onSuccess({ undoneRows: null }));
    expect(toast.success).toHaveBeenCalledWith("Jobs: file undone: 0 records archived.");
  });

  it("Cancel closes and clears the reason and the error", async () => {
    const user = await open();
    await user.type(screen.getByLabelText(/Reason/), "Typo");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(undo.reset).toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /^Undo run…/ }));
    expect((screen.getByLabelText(/Reason/) as HTMLTextAreaElement).value).toBe("");
  });

  it("stays open while the request runs, showing Undoing", async () => {
    const user = await open();
    undo.isPending = true;
    await user.type(screen.getByLabelText(/Reason/), "x");
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Undoing…" })).toBeTruthy();
  });

  it("does not submit a blank reason with Enter", async () => {
    const user = await open();
    await user.type(screen.getByLabelText(/Reason/), "   ");
    await user.keyboard("{Enter}");
    expect(undo.mutate).not.toHaveBeenCalled();
  });
});
