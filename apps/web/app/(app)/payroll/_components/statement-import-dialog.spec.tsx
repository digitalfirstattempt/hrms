// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { StatementImportDialog } from "./statement-import-dialog";

type Import = { mutate: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; isPending: boolean; isSuccess: boolean; data: unknown; error: Error | null };
const q = vi.hoisted(() => ({ useStatementImport: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./disbursement-queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));

let check: Import;
let record: Import;
const onOpenChange = vi.fn();
const line = (over: Record<string, unknown> = {}) => ({
  line: 2,
  reference: "UTR-1",
  payslipCode: 7,
  employee: "Deepa",
  amountPaise: 4500050,
  outcome: "MATCHED",
  kind: "PAID",
  reason: null,
  message: null,
  ...over,
});
const summary = (over: Record<string, unknown> = {}) => ({
  matchedCount: 1,
  matchedPaise: 4500050,
  failedCount: 0,
  returnedCount: 0,
  alreadyRecordedCount: 0,
  errorCount: 0,
  lines: [line()],
  ...over,
});
const mutation = (): Import => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, isSuccess: false, data: undefined, error: null });
const show = (open = true) => render(<StatementImportDialog open={open} onOpenChange={onOpenChange} />);
const file = new File(["a"], "statement.csv", { type: "text/csv" });
const choose = () => fireEvent.change(screen.getByLabelText("Bank statement file"), { target: { files: [file] } });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  check = mutation();
  record = mutation();
  // The first call is the dry run, the second the real import.
  q.useStatementImport.mockImplementation((dryRun: boolean) => (dryRun ? check : record));
});
afterEach(cleanup);

describe("StatementImportDialog", () => {
  it("renders nothing while closed and shows the rules when open", () => {
    show(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();
    show();
    expect(screen.getByText("Import bank statement")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Choose file/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Record 0 lines" })).toHaveProperty("disabled", true);
  });

  it("choosing a file checks it with a dry run first", () => {
    show();
    choose();
    expect(check.reset).toHaveBeenCalled();
    expect(record.reset).toHaveBeenCalled();
    expect(check.mutate).toHaveBeenCalledWith(file);
    expect(screen.getByText("statement.csv")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Choose another file/ })).toBeTruthy();
  });

  it("clearing the file chooser checks nothing", () => {
    show();
    fireEvent.change(screen.getByLabelText("Bank statement file"), { target: { files: [] } });
    expect(check.mutate).not.toHaveBeenCalled();
  });

  it("the visible button opens the file picker", async () => {
    const user = userEvent.setup();
    show();
    const click = vi.spyOn(screen.getByLabelText("Bank statement file") as HTMLInputElement, "click");
    await user.click(screen.getByRole("button", { name: /Choose file/ }));
    expect(click).toHaveBeenCalled();
  });

  it("shows Checking the file… while the dry run runs", () => {
    check.isPending = true;
    show();
    expect(screen.getByText("Checking the file…")).toBeTruthy();
  });

  it("previews what would be recorded, with INR from paise and each line's outcome", () => {
    check.data = summary({
      failedCount: 1,
      returnedCount: 2,
      alreadyRecordedCount: 3,
      errorCount: 1,
      lines: [
        line(),
        line({ line: 3, reference: "", payslipCode: null, employee: null, amountPaise: null, outcome: "ERROR", message: "No payslip code in the narration." }),
        line({ line: 4, outcome: "ALREADY_RECORDED" }),
        line({ line: 5, kind: "FAILED", outcome: "RECORDED", reason: "Closed account" }),
        line({ line: 6, kind: "RETURNED", outcome: "MATCHED", reason: null }),
      ],
    });
    show();
    expect(screen.getByRole("status").textContent).toBe("Would record 1 lines (₹45,000.50 paid, 1 failed, 2 returned). 3 already recorded. 1 lines not matched.");
    expect(screen.getAllByText("PAY-0007").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Will record").length).toBe(2);
    expect(screen.getByText("Not matched")).toBeTruthy();
    expect(screen.getByText("No payslip code in the narration.")).toBeTruthy();
    expect(screen.getByText("Already recorded")).toBeTruthy();
    expect(screen.getByText("Failed payment: Closed account")).toBeTruthy();
    expect(screen.getByText("Returned payment")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(3);
  });

  it("keeps Record off when the dry run matched nothing", () => {
    check.data = summary({ matchedCount: 0, matchedPaise: 0, lines: [] });
    show();
    choose();
    expect(screen.getByRole("button", { name: "Record 0 lines" })).toHaveProperty("disabled", true);
  });

  it("records the matched lines and toasts the count", async () => {
    const user = userEvent.setup();
    check.data = summary({ matchedCount: 3 });
    show();
    choose();
    await user.click(screen.getByRole("button", { name: "Record 3 lines" }));
    const [sent, opts] = record.mutate.mock.calls[0];
    expect(sent).toBe(file);
    opts.onSuccess({ matchedCount: 3 });
    expect(toast.success).toHaveBeenCalledWith("Recorded 3 lines.");
  });

  it("after recording, says Recorded, hides the Record button and Close closes", async () => {
    const user = userEvent.setup();
    check.data = summary();
    record.data = summary({ matchedCount: 2 });
    record.isSuccess = true;
    show();
    expect(screen.getByRole("status").textContent).toContain("Recorded 2 lines");
    expect(screen.queryByRole("button", { name: /^Record/ })).toBeNull();
    await user.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows Recording… while the import runs", () => {
    check.data = summary();
    record.isPending = true;
    show();
    choose();
    expect(screen.getByRole("button", { name: "Recording…" })).toHaveProperty("disabled", true);
  });

  // BUG (not asserted): the dialog's Form has no FormErrorNote, so the API's 400/422 sentence for a bad statement never shows.
  // statement-import-dialog.tsx:47
  it("keeps Record off after a refused dry run", () => {
    check.error = new ApiError(422, ["The file has no Amount column."]);
    show();
    expect(screen.getByRole("button", { name: "Record 0 lines" })).toHaveProperty("disabled", true);
  });

  it("Cancel closes the dialog before anything is recorded", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
