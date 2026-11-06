// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DataMigrationSection } from "./data-migration-section";

const hooks = vi.hoisted(() => ({
  useMigrationSummary: vi.fn(),
  useMigrationRuns: vi.fn(),
  usePreviewMigration: vi.fn(),
  useRunMigration: vi.fn(),
  useMigrationReport: vi.fn(),
}));
vi.mock("./data-migration-queries", () => hooks);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const preview = vi.fn();
const run = vi.fn();
const read = { entity: "CLIENT", format: "CSV", headers: ["Id", "Company"], sample: [["A1", "Deepa Ltd"]], rowCount: 3, suggestedMapping: { externalId: "Id", name: "Company" } };

beforeEach(() => {
  installDomPolyfills();
  hooks.useMigrationSummary.mockReturnValue({
    data: { items: [{ entity: "CLIENT", runs: 2, sourceRows: 10, created: 6, skipped: 3, failed: 1, linked: 6 }] },
    error: null,
    refetch: vi.fn(),
  });
  hooks.useMigrationRuns.mockReturnValue({ data: { items: [], total: 0, page: 1, pageSize: 20 }, error: null, refetch: vi.fn() });
  hooks.usePreviewMigration.mockReturnValue({ mutate: preview, isPending: false, error: null, reset: vi.fn() });
  hooks.useRunMigration.mockReturnValue({ mutate: run, isPending: false, error: null, reset: vi.fn() });
  hooks.useMigrationReport.mockReturnValue({ mutate: vi.fn(), isPending: false });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("DataMigrationSection", () => {
  it("shows the reconciliation counts and an empty history", () => {
    render(<DataMigrationSection />);
    expect(screen.getByText("Nothing imported yet")).toBeTruthy();
    const row = screen.getByRole("row", { name: /clients/i });
    expect(row.textContent).toContain("10");
    expect(row.textContent).toContain("6");
  });

  it("asks for a file before reading", async () => {
    const user = userEvent.setup();
    render(<DataMigrationSection />);
    await user.click(screen.getByRole("button", { name: /read file/i }));
    expect(screen.getByText("Choose a CSV or Excel file.")).toBeTruthy();
    expect(preview).not.toHaveBeenCalled();
  });

  it("reads the file, then runs the dry run with the suggested mapping", async () => {
    const user = userEvent.setup();
    preview.mockImplementation((_input: unknown, options: { onSuccess: (data: unknown) => void }) => options.onSuccess(read));
    render(<DataMigrationSection />);
    await user.upload(screen.getByLabelText(/^File/), new File(["Id,Company\nA1,Deepa Ltd"], "clients.csv", { type: "text/csv" }));
    await user.click(screen.getByRole("button", { name: /read file/i }));
    await user.click(await screen.findByRole("button", { name: /check rows/i }));
    expect(run).toHaveBeenCalledOnce();
    expect(run.mock.calls[0][0]).toMatchObject({ entity: "CLIENT", mapping: { externalId: "Id", name: "Company" }, validateOnly: true });
  });

  it("lists every row with the resolved Manager when an owner column is mapped", async () => {
    const user = userEvent.setup();
    preview.mockImplementation((_input: unknown, options: { onSuccess: (data: unknown) => void }) => options.onSuccess(read));
    run.mockImplementation((_input: unknown, options: { onSuccess: (data: unknown) => void }) =>
      options.onSuccess({
        validateOnly: true,
        entity: "CLIENT",
        runId: null,
        total: 2,
        created: 1,
        skipped: 0,
        failed: 1,
        warnings: [],
        rows: [
          { row: 2, externalId: "A1", outcome: "CREATED", reason: "", person: "Deepa", cells: [] },
          { row: 3, externalId: "A2", outcome: "FAILED", reason: "No active Manager or Owner has this email.", person: "", cells: ["A2", "x"] },
        ],
      }),
    );
    render(<DataMigrationSection />);
    await user.upload(screen.getByLabelText(/^File/), new File(["Id,Company\nA1,Deepa Ltd"], "clients.csv", { type: "text/csv" }));
    await user.click(screen.getByRole("button", { name: /read file/i }));
    await user.click(await screen.findByRole("button", { name: /check rows/i }));
    expect(screen.getByRole("columnheader", { name: "Manager" })).toBeTruthy();
    expect(screen.getByText("Deepa")).toBeTruthy();
    expect(screen.getByText(/No active Manager or Owner/)).toBeTruthy();
  });
});
