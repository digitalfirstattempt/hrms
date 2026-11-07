// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLATFORM_AGENCY_ID } from "@fa/shared";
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
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
vi.mock("./data-recovery-queries", () => hooks);
vi.mock("@/lib/session", () => session);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const page = (items: unknown[]) => ({ data: { items, total: items.length, page: 1, pageSize: 20 }, error: null, refetch: vi.fn() });
const backup = { id: "b1", status: "DONE", fileName: "f.gz", sizeBytes: 2048, tableCount: 60, rowCount: 1200, error: null, byName: "Deepa", createdAt: "2026-11-04T08:00:00.000Z", finishedAt: null, lastTest: null };
const runBackup = vi.fn();
const runTest = vi.fn();
const exportMutate = vi.fn();

beforeEach(() => {
  installDomPolyfills();
  // The platform operator: a flagged Owner of the platform agency (D-770).
  session.useCurrentUser.mockReturnValue({ role: "BOSS", agencyId: PLATFORM_AGENCY_ID, platformAdmin: true });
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
  it("starts a backup and a restore test for the agency and for the platform, and lists a failed test's problems", async () => {
    const user = userEvent.setup();
    render(<DataRecoverySection />);
    expect(screen.getAllByText("users: the rows came back with different values.").length).toBe(2);
    expect(hooks.useDataBackups).toHaveBeenCalledWith("AGENCY", 1, expect.any(Number));
    expect(hooks.useDataBackups).toHaveBeenCalledWith("PLATFORM", 1, expect.any(Number));
    const [agencyBackup, platformBackup] = screen.getAllByRole("button", { name: /back up now/i });
    await user.click(agencyBackup);
    await user.click(platformBackup);
    expect(runBackup).toHaveBeenCalledTimes(2);
    expect(hooks.useRunBackup).toHaveBeenCalledWith("AGENCY");
    await user.click(screen.getAllByRole("button", { name: /test restore/i })[0]);
    expect(runTest.mock.calls[0][0]).toBe("b1");
  });

  it("exports with no days when none are chosen", async () => {
    const user = userEvent.setup();
    render(<DataRecoverySection />);
    await user.click(screen.getByRole("button", { name: /download csv/i }));
    expect(exportMutate.mock.calls[0][0]).toEqual({ dataset: "CANDIDATES", from: undefined, to: undefined });
  });

  it("gives an Owner of another agency their own agency's backups only, not the platform's", () => {
    session.useCurrentUser.mockReturnValue({ role: "BOSS", agencyId: "11111111-1111-4111-8111-111111111111" });
    render(<DataRecoverySection />);
    expect(screen.getAllByRole("button", { name: /back up now/i })).toHaveLength(1);
    expect(screen.getByText("Your agency backups")).toBeTruthy();
    expect(screen.queryByText("Platform backups")).toBeNull();
    expect(screen.queryByText("Platform restore tests")).toBeNull();
    expect(hooks.useDataBackups).not.toHaveBeenCalledWith("PLATFORM", expect.anything(), expect.anything());
    expect(screen.getByRole("button", { name: /download csv/i })).toBeTruthy();
  });
});
