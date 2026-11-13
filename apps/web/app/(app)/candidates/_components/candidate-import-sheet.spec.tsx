// @vitest-environment jsdom
import { CANDIDATE_IMPORT_FIELDS, CONSENT_SOURCE_LABEL } from "@fa/shared";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateImportSheet } from "./candidate-import-sheet";

type Call = { onSuccess?: (data: unknown) => void };
type Mutation = { mutate: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null });

const q = vi.hoisted(() => ({ usePreviewCandidateImport: vi.fn(), useImportCandidates: vi.fn(), useImportVendorOptions: vi.fn() }));
const fieldsHook = vi.hoisted(() => ({ useCandidateFields: vi.fn() }));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const saveBlob = vi.hoisted(() => ({ saveBlob: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("@/lib/candidate-fields", () => fieldsHook);
vi.mock("@/lib/session", () => session);
vi.mock("@/lib/save-blob", () => saveBlob);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/components/patterns/requirement-picker", () => ({
  RequirementPicker: ({ selected, onSelect }: { selected: { title: string } | null; onSelect: (o: { id: string; title: string; detail: string }) => void }) => (
    <div>
      <button type="button" onClick={() => onSelect({ id: "r1", title: "Deepa Warehouse Lead", detail: "REQ-0001" })}>
        Pick requirement
      </button>
      {selected && <p>Requirement: {selected.title}</p>}
    </div>
  ),
}));

let preview: Mutation;
// jsdom's FormData hands back a copy of an uploaded File with its content (size) lost, so the form's own File is returned instead.
let chosenFile: File | null = null;
const realGet = FormData.prototype.get;
let run: Mutation;

const READ = {
  format: "CSV",
  rowCount: 3,
  headers: ["Full Name", "Mobile", "Email", "Consent", "Shift", ""],
  sample: [
    ["Deepa A", "9876543210", "deepa@example.com", "yes", "Day", ""],
    ["Deepa B", "9876543211", "", "", "", ""],
  ],
  suggestedMapping: { name: "Full Name", phone: "Mobile" },
};

const onOpenChange = vi.fn();
const onImported = vi.fn();
const show = (open = true) => render(<CandidateImportSheet open={open} onOpenChange={onOpenChange} onImported={onImported} />);
const csv = (name = "candidates.csv", content = "Full Name,Mobile\nDeepa,9876543210\n") => new File([content], name, { type: "text/csv" });

async function chooseFile(user: ReturnType<typeof userEvent.setup>, file = csv(), read: unknown = READ) {
  preview.mutate.mockImplementation((_f: File, options: Call) => options.onSuccess?.(read));
  chosenFile = file;
  await user.upload(screen.getByLabelText(/^File/), file);
  await user.click(screen.getByRole("button", { name: "Read file" }));
}
const pick = async (user: ReturnType<typeof userEvent.setup>, field: string | RegExp, option: string | RegExp) => {
  await user.click(screen.getByRole("combobox", { name: field }));
  await user.click(screen.getByRole("option", { name: option }));
};
const succeed = (data: unknown) => act(() => (lastRun()[1] as Call).onSuccess?.(data));
const lastRun = () => run.mutate.mock.calls.at(-1) as [Record<string, unknown>, Call];

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  chosenFile = null;
  vi.spyOn(FormData.prototype, "get").mockImplementation(function (this: FormData, key: string) {
    return key === "file" && chosenFile ? chosenFile : realGet.call(this, key);
  });
  preview = mut();
  run = mut();
  q.usePreviewCandidateImport.mockReturnValue(preview);
  q.useImportCandidates.mockReturnValue(run);
  q.useImportVendorOptions.mockReturnValue({ data: { items: [{ id: "v1", name: "Deepa Staffing", code: 7 }] }, error: null, isPending: false });
  fieldsHook.useCandidateFields.mockReturnValue({ data: { items: [] } });
  session.useCurrentUser.mockReturnValue({ id: "me", role: "MANAGER" });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Import candidates: choosing the file", () => {
  it("renders nothing of the flow while closed", () => {
    show(false);
    expect(screen.queryByText("Import candidates")).toBeNull();
    expect(q.usePreviewCandidateImport).not.toHaveBeenCalled();
  });

  it("explains the limits and offers the template and Cancel", async () => {
    const user = userEvent.setup();
    show();
    expect(screen.getByRole("heading", { name: "Import candidates" })).toBeTruthy();
    expect(screen.getByText(/up to \d+ MB and \d+ candidates/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Download template" }));
    const [blob, name] = saveBlob.saveBlob.mock.calls[0] as [Blob, string];
    expect(name).toBe("candidates-template.csv");
    expect(blob.size).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("refuses Read file with no file chosen and clears the note when a file is picked", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Read file" }));
    expect(screen.getByText("Choose a CSV or Excel file.")).toBeTruthy();
    expect(preview.mutate).not.toHaveBeenCalled();
    await user.upload(screen.getByLabelText(/^File/), csv());
    expect(screen.queryByText("Choose a CSV or Excel file.")).toBeNull();
  });

  it("refuses an empty file", async () => {
    const user = userEvent.setup();
    show();
    chosenFile = csv("empty.csv", "");
    await user.upload(screen.getByLabelText(/^File/), chosenFile);
    await user.click(screen.getByRole("button", { name: "Read file" }));
    expect(screen.getByText("Choose a CSV or Excel file.")).toBeTruthy();
    expect(preview.mutate).not.toHaveBeenCalled();
  });

  it("sends the chosen file to be read and shows Reading while it runs", async () => {
    const user = userEvent.setup();
    const { rerender } = show();
    const file = csv();
    chosenFile = file;
    await user.upload(screen.getByLabelText(/^File/), file);
    await user.click(screen.getByRole("button", { name: "Read file" }));
    expect(preview.mutate.mock.calls[0]?.[0]).toBe(file);
    preview.isPending = true;
    rerender(<CandidateImportSheet open onOpenChange={onOpenChange} />);
    expect((screen.getByRole("button", { name: "Reading…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the API's sentence when it cannot read the file (400)", () => {
    preview.error = new ApiError(400, ["The file has more than 500 candidates."]);
    show();
    expect(screen.getByText("The file has more than 500 candidates.")).toBeTruthy();
  });

  it("shows a 403 sentence too", () => {
    preview.error = new ApiError(403, ["You can't import candidates."]);
    show();
    expect(screen.getByText("You can't import candidates.")).toBeTruthy();
  });
});

describe("Import candidates: mapping", () => {
  it("shows the file, the suggested mapping and a sample under each mapped field", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    expect(screen.getByText("candidates.csv")).toBeTruthy();
    expect(screen.getByText(/CSV · 3 candidates/)).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /^Full name/ }).textContent).toBe("Full Name");
    expect(screen.getByRole("combobox", { name: /^Phone/ }).textContent).toBe("Mobile");
    expect(screen.getByText("For example: Deepa A · Deepa B")).toBeTruthy();
    expect(screen.getByText("For example: 9876543210 · 9876543211")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /^Email/ }).textContent).toBe("Do not import");
  });

  it("calls an Excel file Excel and one row a candidate", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user, csv("c.xlsx"), { ...READ, format: "XLSX", rowCount: 1 });
    expect(screen.getByText(/Excel · 1 candidate$/)).toBeTruthy();
  });

  it("lists every file column except blanks and ones used by another field, and lets a field release its own", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    await user.click(screen.getByRole("combobox", { name: /^Email/ }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Do not import", "Email", "Consent", "Shift"]);
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("combobox", { name: /^Full name/ }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose a column", "Full Name", "Email", "Consent", "Shift"]);
  });

  it("refuses to run until both required columns are chosen and names what is missing", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user, csv(), { ...READ, suggestedMapping: { email: "Email" } });
    await user.click(screen.getByRole("button", { name: "Import candidates" }));
    expect(screen.getByRole("alert").textContent).toBe("Choose a column for: full name, phone.");
    expect(run.mutate).not.toHaveBeenCalled();
    await pick(user, /^Full name/, "Full Name");
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Check rows" }));
    expect(screen.getByRole("alert").textContent).toBe("Choose a column for: phone.");
  });

  it("clears a field with Choose a column", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    await pick(user, /^Phone/, "Choose a column");
    await user.click(screen.getByRole("button", { name: "Import candidates" }));
    expect(screen.getByRole("alert").textContent).toBe("Choose a column for: phone.");
  });

  it("needs the consent source once a consent column is mapped", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    expect(screen.queryByText("How was the consent given?")).toBeNull();
    await pick(user, /Consent to store/, "Consent");
    await user.click(screen.getByRole("button", { name: "Import candidates" }));
    expect(screen.getByRole("alert").textContent).toBe("Choose how the consent in your file was given.");
    expect(run.mutate).not.toHaveBeenCalled();
    await pick(user, /How was the consent given/, CONSENT_SOURCE_LABEL.WRITTEN);
    await user.click(screen.getByRole("button", { name: "Import candidates" }));
    expect(lastRun()[0]).toMatchObject({ consentSource: "WRITTEN", validateOnly: false });
  });

  it("goes back to choosing a file and clears the previous read", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    await user.click(screen.getByRole("button", { name: "Choose another file" }));
    expect(screen.getByRole("button", { name: "Read file" })).toBeTruthy();
    expect(preview.reset).toHaveBeenCalled();
    expect(run.reset).toHaveBeenCalled();
  });

  it("offers every standard field", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    expect(screen.getAllByRole("combobox").length).toBe(CANDIDATE_IMPORT_FIELDS.length);
  });
});

describe("Import candidates: custom fields", () => {
  const custom = { id: "f1", label: "Shift preference", type: "TEXT", options: [], hint: null, hiddenFromRoles: [], requiredAtSubmission: false };

  it("has no custom section without live fields", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    expect(screen.queryByText("Custom fields (optional)")).toBeNull();
  });

  it("maps a custom field to a column, shows a sample, sends it, and can clear it", async () => {
    fieldsHook.useCandidateFields.mockReturnValue({ data: { items: [custom] } });
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    expect(screen.getByText("Custom fields (optional)")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Shift preference" }).textContent).toBe("Do not import");
    await pick(user, "Shift preference", "Shift");
    expect(screen.getByText("For example: Day")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Check rows" }));
    expect(lastRun()[0]).toMatchObject({ validateOnly: true, customMapping: { f1: "Shift" } });
    await pick(user, "Shift preference", "Do not import");
    await user.click(screen.getByRole("button", { name: "Check rows" }));
    expect(lastRun()[0]).toMatchObject({ customMapping: {} });
  });

  it("does not offer a column a standard field already uses", async () => {
    fieldsHook.useCandidateFields.mockReturnValue({ data: { items: [custom] } });
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    await user.click(screen.getByRole("combobox", { name: "Shift preference" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Do not import", "Email", "Consent", "Shift"]);
  });
});

describe("Import candidates: running", () => {
  it("checks the rows without importing, then shows what is ready and the error report", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    await user.click(screen.getByRole("button", { name: "Check rows" }));
    const [input] = lastRun();
    expect(input).toMatchObject({ mapping: { name: "Full Name", phone: "Mobile" }, validateOnly: true, vendorId: undefined, requirementId: undefined, consentSource: undefined });
    expect((input.file as File).name).toBe("candidates.csv");
    const rejected = [{ row: 3, name: "", phone: "", reason: "Enter a 10-digit mobile number.", code: "INVALID", cells: ["Deepa B", ""] }];
    await succeed({ validateOnly: true, valid: 1, imported: 0, submitted: 0, consentRecorded: 0, rejected });
    expect(toast.success).toHaveBeenCalledWith("1 candidate ready to import, 1 not imported.");
    expect(onImported).not.toHaveBeenCalled();
    expect(screen.getAllByText("1 candidate ready to import, 1 not imported.").length).toBeGreaterThan(0);
    // The sheet stays editable after a check.
    expect(screen.getByRole("button", { name: "Import candidates" })).toBeTruthy();
    expect(screen.getByText("Enter a 10-digit mobile number.")).toBeTruthy();
  });

  it("imports, announces what was added, and tells the list", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    await user.click(screen.getByRole("button", { name: "Import candidates" }));
    expect(lastRun()[0]).toMatchObject({ validateOnly: false });
    await succeed({ validateOnly: false, valid: 3, imported: 3, submitted: 0, consentRecorded: 0, rejected: [] });
    expect(toast.success).toHaveBeenCalledWith("3 candidates added, 0 not imported.");
    expect(onImported).toHaveBeenCalledTimes(1);
  });

  it("shows Working while it runs and disables both buttons", async () => {
    const user = userEvent.setup();
    const { rerender } = show();
    await chooseFile(user);
    run.isPending = true;
    rerender(<CandidateImportSheet open onOpenChange={onOpenChange} />);
    expect((screen.getByRole("button", { name: "Working…" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Check rows" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the API's refusal (409) under the form", async () => {
    const user = userEvent.setup();
    const { rerender } = show();
    await chooseFile(user);
    run.error = new ApiError(409, ["That requirement is closed."]);
    rerender(<CandidateImportSheet open onOpenChange={onOpenChange} />);
    expect(screen.getByText("That requirement is closed.")).toBeTruthy();
  });

  it("after an import: locks the mapping, lists the extra counts, downloads the error report, and can restart or close", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    await user.click(screen.getByRole("button", { name: "Import candidates" }));
    const rejected = [
      { row: 2, name: "Deepa Dup", phone: "9876543210", reason: "That phone number is already a candidate.", code: "DUPLICATE", cells: ["Deepa Dup", "9876543210"] },
      { row: 4, name: "", phone: "", reason: "Name is missing.", code: "INVALID", cells: ["", ""] },
    ];
    await succeed({ validateOnly: false, valid: 1, imported: 1, submitted: 1, consentRecorded: 1, rejected });
    expect(screen.getByText("1 candidate put forward for the requirement.")).toBeTruthy();
    expect(screen.getByText("Consent recorded for 1 candidate.")).toBeTruthy();
    const table = screen.getByRole("table");
    expect(within(table).getByText("Deepa Dup")).toBeTruthy();
    expect(within(table).getByText("That phone number is already a candidate.")).toBeTruthy();
    expect(within(table).getAllByText("—").length).toBe(2);
    expect(screen.getByRole("combobox", { name: /^Full name/ }).matches(":disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: "Check rows" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Download error report" }));
    const [blob, name] = saveBlob.saveBlob.mock.calls.at(-1) as [Blob, string];
    expect(name).toBe("candidate-import-errors.csv");
    expect(blob.type).toBe("text/csv;charset=utf-8");

    await user.click(screen.getAllByRole("button", { name: "Close" }).find((b) => b.textContent === "Close") as HTMLElement);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await user.click(screen.getByRole("button", { name: "Import another file" }));
    expect(screen.getByRole("button", { name: "Read file" })).toBeTruthy();
  });

  it("hides the table and the extra counts when everything was imported", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    await user.click(screen.getByRole("button", { name: "Import candidates" }));
    await succeed({ validateOnly: false, valid: 2, imported: 2, submitted: 0, consentRecorded: 0, rejected: [] });
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(/put forward for the requirement\./)).toBeNull();
    expect(screen.queryByText(/Consent recorded/)).toBeNull();
  });

  it("clears an earlier result when the mapping changes", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    await user.click(screen.getByRole("button", { name: "Check rows" }));
    await succeed({ validateOnly: true, valid: 2, imported: 0, submitted: 0, consentRecorded: 0, rejected: [] });
    expect(screen.getAllByText("2 candidates ready to import, 0 not imported.").length).toBeGreaterThan(0);
    await pick(user, /^Email/, "Email");
    expect(screen.queryByText("2 candidates ready to import, 0 not imported.")).toBeNull();
  });
});

describe("Import candidates: vendor and requirement", () => {
  it("lets a Manager pick a source vendor, needs the representation confirmation, then sends the vendor", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    expect(q.useImportVendorOptions).toHaveBeenLastCalledWith(true, "");
    await user.click(screen.getByRole("button", { name: /Deepa Staffing/ }));
    await user.click(screen.getByRole("button", { name: "Import candidates" }));
    expect(screen.getByRole("alert").textContent).toBe("Confirm the candidates agreed to be represented by this vendor.");
    expect(run.mutate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("checkbox", { name: /agreed to be represented by Deepa Staffing/ }));
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Import candidates" }));
    expect(lastRun()[0]).toMatchObject({ vendorId: "v1" });
  });

  it("clearing the vendor drops the confirmation and the vendor from the request", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    await user.click(screen.getByRole("button", { name: /Deepa Staffing/ }));
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Clear vendor" }));
    expect(screen.queryByRole("checkbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Import candidates" }));
    expect(lastRun()[0]).toMatchObject({ vendorId: undefined });
  });

  it("picking another vendor asks for the confirmation again", async () => {
    q.useImportVendorOptions.mockReturnValue({
      data: {
        items: [
          { id: "v1", name: "Deepa Staffing", code: 7 },
          { id: "v2", name: "Deepa Hiring", code: 8 },
        ],
      },
      error: null,
      isPending: false,
    });
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    await user.click(screen.getByRole("button", { name: /Deepa Staffing/ }));
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: /Deepa Hiring/ }));
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  });

  it("types in the vendor search box", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    const box = screen.getByLabelText("Source vendor") as HTMLInputElement;
    await user.type(box, "Dee");
    expect(box.value).toBe("Dee");
  });

  it("never offers a vendor to a role that cannot open Vendors, and never asks for vendors", async () => {
    session.useCurrentUser.mockReturnValue({ id: "me", role: "RECRUITER" });
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    expect(screen.queryByLabelText("Source vendor")).toBeNull();
    expect(q.useImportVendorOptions).toHaveBeenLastCalledWith(false, "");
  });

  it("puts the candidates forward for a chosen requirement, and Clear requirement removes it", async () => {
    const user = userEvent.setup();
    show();
    await chooseFile(user);
    await user.click(screen.getByRole("button", { name: "Pick requirement" }));
    expect(screen.getByText("Requirement: Deepa Warehouse Lead")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Import candidates" }));
    expect(lastRun()[0]).toMatchObject({ requirementId: "r1" });
    await user.click(screen.getByRole("button", { name: "Clear requirement" }));
    expect(screen.queryByText("Requirement: Deepa Warehouse Lead")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Import candidates" }));
    expect(lastRun()[0]).toMatchObject({ requirementId: undefined });
  });
});
