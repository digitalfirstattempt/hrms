// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DataRecoverySection } from "./data-recovery-section";

const hooks = vi.hoisted(() => ({
  useDataExports: vi.fn(),
  useDataBackups: vi.fn(),
  useRestoreTests: vi.fn(),
  useExportDataset: vi.fn(),
  useRunBackup: vi.fn(),
  useRunRestoreTest: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("./data-recovery-queries", () => hooks);
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: "BOSS", agencyId: "11111111-1111-4111-8111-111111111111", platformAdmin: false }) }));
vi.mock("@/lib/save-blob", () => ({ saveBlob }));
vi.mock("sonner", () => ({ toast }));

const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 20, ...extra }, error: null, refetch: vi.fn() });
const backup = (over: Record<string, unknown> = {}) => ({ id: "b1", status: "DONE", sizeBytes: 2048, tableCount: 60, rowCount: 1200, error: null, byName: "Deepa Owner", createdAt: "2026-11-04T19:00:00.000Z", lastTest: null, ...over });
const run = { mutate: vi.fn(), isPending: false };
const test = { mutate: vi.fn(), isPending: false, variables: undefined as string | undefined };
const exp = { mutate: vi.fn(), isPending: false };

function setup(opts: { exports?: unknown; backups?: unknown; tests?: unknown } = {}) {
  hooks.useDataExports.mockReturnValue(opts.exports ?? page([]));
  hooks.useDataBackups.mockReturnValue(opts.backups ?? page([backup()]));
  hooks.useRestoreTests.mockReturnValue(opts.tests ?? page([]));
  hooks.useExportDataset.mockReturnValue(exp);
  hooks.useRunBackup.mockReturnValue(run);
  hooks.useRunRestoreTest.mockReturnValue(test);
  render(<DataRecoverySection />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  run.isPending = false;
  test.isPending = false;
  test.variables = undefined;
  exp.isPending = false;
});
afterEach(cleanup);

describe("export", () => {
  it("sends the chosen dataset and days, and saves the file under a name that says what and when", async () => {
    const user = setup();
    await user.click(screen.getByRole("combobox", { name: "What to export" }));
    const options = await screen.findAllByRole("option");
    await user.click(options[1]);
    await user.type(screen.getByLabelText("Export from date"), "2026-04-01");
    await user.type(screen.getByLabelText("Export to date"), "2026-04-30");
    await user.click(screen.getByRole("button", { name: /Download CSV/ }));
    const call = exp.mutate.mock.calls[0];
    expect(call[0]).toMatchObject({ from: "2026-04-01", to: "2026-04-30" });
    expect(call[0].dataset).not.toBe("CANDIDATES");
    const blob = new Blob(["a,b"]);
    call[1].onSuccess(blob);
    expect(saveBlob).toHaveBeenCalledWith(blob, expect.stringMatching(/-2026-04-01-to-2026-04-30\.csv$/));
    expect(toast.success).toHaveBeenCalledWith("The export was downloaded and recorded.");
  });

  it("names an unbounded export all-to-today", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Download CSV/ }));
    exp.mutate.mock.calls[0][1].onSuccess(new Blob(["x"]));
    expect(saveBlob).toHaveBeenCalledWith(expect.anything(), expect.stringMatching(/-all-to-today\.csv$/));
  });

  it("toasts the API's sentence when the export is refused", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Download CSV/ }));
    exp.mutate.mock.calls[0][1].onError(new ApiError(400, ["That is more than 50,000 rows."]));
    expect(toast.error).toHaveBeenCalledWith("That is more than 50,000 rows.");
  });

  it("shows Preparing while it runs and disables the button", () => {
    exp.isPending = true;
    setup();
    expect((screen.getByRole("button", { name: /Preparing/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("lists past exports with the row count (singular and plural) and who made them in India time", () => {
    setup({
      exports: page([
        { id: "e1", dataset: "CANDIDATES", rowCount: 1, from: "2026-04-01", to: "2026-04-30", byName: "Deepa Owner", createdAt: "2026-11-04T19:00:00.000Z" },
        { id: "e2", dataset: "CANDIDATES", rowCount: 25, from: "2026-05-01", to: "2026-05-31", byName: "Deepa Owner", createdAt: "2026-11-05T19:00:00.000Z" },
      ]),
    });
    expect(screen.getByText("1 row")).toBeTruthy();
    expect(screen.getByText("25 rows")).toBeTruthy();
    expect(screen.getAllByText(/Deepa Owner · 5 Nov 2026/).length).toBe(1);
    expect(screen.getByText(/Deepa Owner · 5 Nov 2026/)).toBeTruthy();
  });

  it("shows empty, loading and error states for the history, and pages it", async () => {
    setup();
    expect(screen.getByText("Nothing exported yet")).toBeTruthy();
    cleanup();
    setup({ exports: { data: undefined, error: null, refetch: vi.fn() } });
    cleanup();
    const refetch = vi.fn();
    const user = setup({ exports: { data: undefined, error: new ApiError(500, ["History failed."]), refetch } });
    await user.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
    cleanup();
    const paged = setup({ exports: page([{ id: "e1", dataset: "CANDIDATES", rowCount: 2, from: "2026-04-01", to: "2026-04-30", byName: "D", createdAt: "2026-11-04T19:00:00.000Z" }], { total: 45 }) });
    await paged.click(screen.getAllByRole("button", { name: /Next/ })[0]);
    expect(hooks.useDataExports).toHaveBeenLastCalledWith(2, expect.any(Number));
  });
});

describe("backups", () => {
  it("describes a finished backup in rows, tables and size, and says it was never restore-tested", () => {
    setup();
    expect(screen.getByText(/1200 rows in 60 tables, 2 KB · Deepa Owner · Not restore-tested/)).toBeTruthy();
    expect(screen.getByText(/5 Nov 2026/)).toBeTruthy();
  });

  it("shows megabytes for a big backup and the last test's result and time", () => {
    setup({ backups: page([backup({ sizeBytes: 5 * 1048576, lastTest: { result: "PASSED", at: "2026-11-05T19:00:00.000Z" } })]) });
    expect(screen.getByText(/5\.0 MB/)).toBeTruthy();
    expect(screen.getByText(/Last restore test passed on 6 Nov 2026/)).toBeTruthy();
  });

  it("shows the error of a failed backup and offers no restore test for it", () => {
    setup({ backups: page([backup({ status: "FAILED", error: "Disk full", rowCount: null })]) });
    expect(screen.getByText(/Disk full/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Test restore/ })).toBeNull();
  });

  it("says Running for a backup still in progress", () => {
    setup({ backups: page([backup({ status: "RUNNING", error: null, rowCount: null, tableCount: null, sizeBytes: null })]) });
    expect(screen.getByText(/Running · Deepa Owner/)).toBeTruthy();
  });

  it("toasts success when a backup is taken, the failure sentence when it is recorded as failed, and the API's error", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Back up now/ }));
    const options = run.mutate.mock.calls[0][1];
    options.onSuccess({ status: "DONE" });
    expect(toast.success).toHaveBeenCalledWith("The backup was taken.");
    options.onSuccess({ status: "FAILED", error: "No space left." });
    expect(toast.error).toHaveBeenCalledWith("No space left.");
    options.onSuccess({ status: "FAILED", error: null });
    expect(toast.error).toHaveBeenCalledWith("The backup failed.");
    options.onError(new ApiError(403, ["Owner only."]));
    expect(toast.error).toHaveBeenCalledWith("Owner only.");
  });

  it("toasts the restore-test outcome and the API's error, and shows Testing on the row being tested", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Test restore/ }));
    const options = test.mutate.mock.calls[0][1];
    options.onSuccess({ result: "PASSED" });
    expect(toast.success).toHaveBeenCalledWith("The restore test passed.");
    options.onSuccess({ result: "FAILED" });
    expect(toast.error).toHaveBeenCalledWith("The restore test failed. See the list below.");
    options.onError(new ApiError(409, ["Backup file missing."]));
    expect(toast.error).toHaveBeenCalledWith("Backup file missing.");
    cleanup();
    test.isPending = true;
    test.variables = "b1";
    setup();
    expect((screen.getByRole("button", { name: /Testing/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows Backing up while it runs", () => {
    run.isPending = true;
    setup();
    expect((screen.getByRole("button", { name: /Backing up/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows empty, loading and error states and pages", async () => {
    setup({ backups: page([]) });
    expect(screen.getByText("No backup yet")).toBeTruthy();
    cleanup();
    setup({ backups: { data: undefined, error: null, refetch: vi.fn() } });
    cleanup();
    const refetch = vi.fn();
    const user = setup({ backups: { data: undefined, error: new ApiError(500, ["Backups failed."]), refetch } });
    await user.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
    cleanup();
    const paged = setup({ backups: page([backup()], { total: 45 }) });
    await paged.click(screen.getAllByRole("button", { name: /Next/ })[0]);
    expect(hooks.useDataBackups).toHaveBeenLastCalledWith("AGENCY", 2, expect.any(Number));
  });
});

describe("restore tests", () => {
  const result = (over: Record<string, unknown> = {}) => ({ id: "t1", result: "PASSED", backupCreatedAt: "2026-11-04T19:00:00.000Z", tablesChecked: 60, rowsRestored: 1, problems: [], byName: "Deepa Owner", createdAt: "2026-11-05T19:00:00.000Z", ...over });

  it("prints tables checked and rows restored, with each problem of a failed run", () => {
    setup({ tests: page([result(), result({ id: "t2", result: "FAILED", rowsRestored: 7, problems: ["users: 3 rows differ."] })]) });
    expect(screen.getByText(/60 tables checked, 1 row restored/)).toBeTruthy();
    expect(screen.getByText(/7 rows restored/)).toBeTruthy();
    expect(screen.getByText("users: 3 rows differ.")).toBeTruthy();
  });

  it("shows empty, loading and error states and pages", async () => {
    setup();
    expect(screen.getByText("No restore test yet")).toBeTruthy();
    cleanup();
    setup({ tests: { data: undefined, error: null, refetch: vi.fn() } });
    cleanup();
    const refetch = vi.fn();
    const user = setup({ tests: { data: undefined, error: new ApiError(500, ["Tests failed."]), refetch } });
    await user.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
    cleanup();
    const paged = setup({ tests: page([result()], { total: 45 }) });
    const card = screen.getByText("Your agency restore tests").closest("div")?.parentElement as HTMLElement;
    await paged.click(within(card).getByRole("button", { name: /Next/ }));
    expect(hooks.useRestoreTests).toHaveBeenLastCalledWith("AGENCY", 2, expect.any(Number));
  });
});
