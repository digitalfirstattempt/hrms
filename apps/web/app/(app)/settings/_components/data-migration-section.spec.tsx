// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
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
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
vi.mock("./data-migration-queries", () => hooks);
vi.mock("@/lib/session", () => session);
const customFields = vi.hoisted(() => vi.fn());
vi.mock("@/lib/custom-field-list", () => ({ useCustomFields: customFields }));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("@/lib/save-blob", () => ({ saveBlob }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const preview = vi.fn();
const undo = vi.fn();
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
  hooks.useUndoMigrationRun.mockReturnValue({ mutate: undo, reset: vi.fn(), isPending: false, error: null });
  customFields.mockReturnValue({ data: { items: [] } });
  session.useCurrentUser.mockReturnValue({ id: "me", role: "BOSS" });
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

  describe("custom fields (T-2428)", () => {
    const region = { id: "f1", label: "Region", type: "TEXT", options: [], hint: null };
    const withRegion = { ...read, headers: ["Id", "Company", "Region", "Zone"], sample: [["A1", "Deepa Ltd", "West", "North"]] };
    const open = async (user: ReturnType<typeof userEvent.setup>) => {
      preview.mockImplementation((_input: unknown, options: { onSuccess: (data: unknown) => void }) => options.onSuccess(withRegion));
      render(<DataMigrationSection />);
      await user.upload(screen.getByLabelText(/^File/), new File(["x"], "clients.csv", { type: "text/csv" }));
      await user.click(screen.getByRole("button", { name: /read file/i }));
    };

    it("offers the live fields of the chosen kind, starts with the column of the same name and sends the choice", async () => {
      const user = userEvent.setup();
      customFields.mockReturnValue({ data: { items: [region] } });
      await open(user);
      expect(customFields).toHaveBeenCalledWith("CLIENT");
      expect(screen.getByText("Custom fields (optional)")).toBeTruthy();
      expect(screen.getByText("For example: West")).toBeTruthy();
      await user.click(screen.getByLabelText("Region"));
      expect(screen.queryByRole("option", { name: "Company" })).toBeNull();
      await user.click(screen.getByRole("option", { name: "Zone" }));
      await user.click(screen.getByRole("button", { name: /check rows/i }));
      expect(run.mock.calls[0][0]).toMatchObject({ customMapping: { f1: "Zone" } });
    });

    it("sends none after Do not import", async () => {
      const user = userEvent.setup();
      customFields.mockReturnValue({ data: { items: [region] } });
      await open(user);
      await user.click(screen.getByLabelText("Region"));
      await user.click(screen.getByRole("option", { name: "Do not import" }));
      await user.click(screen.getByRole("button", { name: /check rows/i }));
      expect(run.mock.calls[0][0].customMapping).toEqual({});
    });

    it("shows no custom part when the Owner defined none", async () => {
      await open(userEvent.setup());
      expect(screen.queryByText("Custom fields (optional)")).toBeNull();
    });

    it("puts them in the template", async () => {
      customFields.mockReturnValue({ data: { items: [region] } });
      render(<DataMigrationSection />);
      await userEvent.setup().click(screen.getByRole("button", { name: "Download template" }));
      const [blob, name] = saveBlob.mock.calls[0] as [Blob, string];
      expect(name).toBe("clients-template.csv");
      const text = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsText(blob);
      });
      expect(text).toContain("Id in the old system,Client name,Status,");
      expect(text.trimEnd().endsWith(",Region")).toBe(true);
    });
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

  describe("Undo run", () => {
    const run = (over: Record<string, unknown> = {}) => ({
      id: "r1",
      entity: "CLIENT",
      fileName: "clients.csv",
      sourceRows: 3,
      created: 2,
      skipped: 1,
      failed: 0,
      incomplete: false,
      byName: "Deepa",
      people: [],
      createdAt: "2026-11-06T10:00:00.000Z",
      detailsPurgedAt: null,
      undoneAt: null,
      undoneBy: null,
      undoneReason: null,
      undoneRows: null,
      ...over,
    });
    const history = (...items: unknown[]) => hooks.useMigrationRuns.mockReturnValue({ data: { items, total: items.length, page: 1, pageSize: 20 }, error: null, refetch: vi.fn() });

    it("shows the Owner Undo run on a standing import, named for the file", () => {
      history(run());
      render(<DataMigrationSection />);
      expect(screen.getByRole("button", { name: "Undo run… Clients: clients.csv" })).toBeTruthy();
    });

    it("says who the records went to in the history, Managers for clients and Owners for candidates, and nothing for a file with no owner column", () => {
      history(run({ people: ["Amy", "Zed"] }), run({ id: "r2", entity: "CANDIDATE", fileName: "people.csv", people: ["Deepa"] }), run({ id: "r3", fileName: "plain.csv" }));
      render(<DataMigrationSection />);
      expect(screen.getByText("Managers: Amy, Zed")).toBeTruthy();
      expect(screen.getByText("Owners: Deepa")).toBeTruthy();
      expect(screen.queryAllByText(/^(Managers|Owners):/)).toHaveLength(2);
    });

    it("says an import's details were purged and still offers Undo run and the report", () => {
      history(run({ detailsPurgedAt: "2026-11-08T09:00:00.000Z" }));
      render(<DataMigrationSection />);
      expect(screen.getByText("Details purged")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Undo run… Clients: clients.csv" })).toBeTruthy();
      expect(screen.getByRole("button", { name: /Report/ })).toBeTruthy();
    });

    it("shows no purge note while the details are kept", () => {
      history(run());
      render(<DataMigrationSection />);
      expect(screen.queryByText("Details purged")).toBeNull();
    });

    it("shows no button to anyone but the Owner", () => {
      session.useCurrentUser.mockReturnValue({ id: "me", role: "MANAGER" });
      history(run());
      render(<DataMigrationSection />);
      expect(screen.queryByRole("button", { name: /^Undo run…/ })).toBeNull();
    });

    it("shows an undone import with who, when, why and how many, and no button", () => {
      history(run({ undoneAt: "2026-11-06T11:00:00.000Z", undoneBy: "Deepa", undoneReason: "Wrong file.", undoneRows: 2 }));
      render(<DataMigrationSection />);
      expect(screen.getByText("Undone")).toBeTruthy();
      expect(screen.getByText("Wrong file.")).toBeTruthy();
      expect(screen.getByText(/2 records archived/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Undo run…/ })).toBeNull();
    });

    it("sends the reason with the run id, and does not send a blank one", async () => {
      const user = userEvent.setup();
      history(run());
      render(<DataMigrationSection />);
      await user.click(screen.getByRole("button", { name: /^Undo run…/ }));
      const submit = screen.getByRole("button", { name: "Undo run" });
      expect((submit as HTMLButtonElement).disabled).toBe(true);
      await user.type(screen.getByLabelText(/Reason/), "Wrong file.");
      await user.click(submit);
      expect(undo).toHaveBeenCalledOnce();
      expect(undo.mock.calls[0][0]).toEqual({ id: "r1", reason: "Wrong file." });
    });

    it("says a candidate undo erases, and keeps the API's refusal sentence in the dialog", async () => {
      const user = userEvent.setup();
      history(run({ entity: "CANDIDATE", fileName: "people.csv" }));
      const error = new ApiError(409, ['The candidate CAND-0001 (old id K-1) was changed after the import, so it cannot be undone.']);
      hooks.useUndoMigrationRun.mockReturnValue({ mutate: undo, reset: vi.fn(), isPending: false, error });
      render(<DataMigrationSection />);
      await user.click(screen.getByRole("button", { name: /^Undo run…/ }));
      expect(screen.getByText(/archived and erased/)).toBeTruthy();
      expect(screen.getByText(/was changed after the import/)).toBeTruthy();
    });
  });
});
