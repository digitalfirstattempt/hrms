// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
vi.mock("./data-recovery-queries", () => hooks);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const page = (items: unknown[]) => ({ data: { items, total: items.length, page: 1, pageSize: 20 }, error: null, refetch: vi.fn() });
const backup = { id: "b1", status: "DONE", fileName: "f.gz", sizeBytes: 2048, tableCount: 60, rowCount: 1200, error: null, byName: "Deepa", createdAt: "2026-11-04T08:00:00.000Z", finishedAt: null, lastTest: null };
const runBackup = vi.fn();
const runTest = vi.fn();
const exportMutate = vi.fn();

beforeEach(() => {
  installDomPolyfills();
  hooks.useDataExports.mockReturnValue(page([]));
  hooks.useDataBackups.mockReturnValue(page([backup]));
  hooks.useRestoreTests.mockReturnValue(page([{ id: "t1", backupId: "b1", backupCreatedAt: backup.createdAt, result: "FAILED", tablesChecked: 60, rowsRestored: 10, problems: ["users: the rows came back with different values."], byName: "Deepa", createdAt: backup.createdAt }]));
  hooks.useExportDataset.mockReturnValue({ mutate: exportMutate, isPending: false });
  hooks.useRunBackup.mockReturnValue({ mutate: runBackup, isPending: false });
  hooks.useRunRestoreTest.mockReturnValue({ mutate: runTest, isPending: false, variables: undefined });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("DataRecoverySection", () => {
  it("starts a backup and a restore test, and lists a failed test's problems", async () => {
    const user = userEvent.setup();
    render(<DataRecoverySection />);
    expect(screen.getByText("users: the rows came back with different values.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /back up now/i }));
    expect(runBackup).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: /test restore/i }));
    expect(runTest.mock.calls[0][0]).toBe("b1");
  });

  it("exports with no days when none are chosen", async () => {
    const user = userEvent.setup();
    render(<DataRecoverySection />);
    await user.click(screen.getByRole("button", { name: /download csv/i }));
    expect(exportMutate.mock.calls[0][0]).toEqual({ dataset: "CANDIDATES", from: undefined, to: undefined });
  });
});
