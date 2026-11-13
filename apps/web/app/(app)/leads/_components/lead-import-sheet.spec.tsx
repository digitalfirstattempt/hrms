// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LeadImportSheet } from "./lead-import-sheet";

const q = vi.hoisted(() => ({ useImportLeads: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const saver = vi.hoisted(() => ({ saveBlob: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/save-blob", () => saver);

let importLeads: { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const onOpenChange = vi.fn();
const show = (open = true) => render(<LeadImportSheet open={open} onOpenChange={onOpenChange} />);
const csv = (content = "name,phone,source\nDeepa,9876543210,Naukri") => new window.File([content], "leads.csv", { type: "text/csv" });

// user-event sets `files` on the input element only, so jsdom's own FormData never sees a chosen file; read it from the input instead.
class InputFormData {
  private readonly form: HTMLFormElement;
  constructor(form: HTMLFormElement) {
    this.form = form;
  }
  get(name: string) {
    const field = this.form.elements.namedItem(name);
    return field instanceof HTMLInputElement ? (field.files?.[0] ?? null) : null;
  }
}

beforeEach(() => {
  vi.stubGlobal("FormData", InputFormData);
  installDomPolyfills();
  vi.clearAllMocks();
  importLeads = { mutate: vi.fn(), isPending: false, error: null };
  q.useImportLeads.mockReturnValue(importLeads);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("LeadImportSheet", () => {
  it("renders nothing while closed", () => {
    show(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("states the file rules and downloads the CSV template", async () => {
    show();
    expect(screen.getByText(/UTF-8 CSV, up to 1 MB/)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: /Download template/ }));
    const [blob, name] = saver.saveBlob.mock.calls[0]! as [Blob, string];
    expect(name).toBe("leads-template.csv");
    expect(await blob.text()).toBe("name,phone,source,email,skills,experience_months,location,notes\n");
  });

  it("asks for a file before importing, and clears the message when one is chosen", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Import leads" }));
    expect(screen.getByText("Choose a CSV file.")).toBeTruthy();
    expect(importLeads.mutate).not.toHaveBeenCalled();
    await user.upload(screen.getByLabelText(/^CSV file/), csv());
    expect(screen.queryByText("Choose a CSV file.")).toBeNull();
  });

  it("sends the chosen file, toasts the summary and lists rejected rows with reasons", async () => {
    const user = userEvent.setup();
    show();
    const file = csv();
    await user.upload(screen.getByLabelText(/^CSV file/), file);
    await user.click(screen.getByRole("button", { name: "Import leads" }));
    expect(importLeads.mutate.mock.calls[0]![0]).toBe(file);
    const opts = importLeads.mutate.mock.calls[0]![1] as { onSuccess: (r: unknown) => void };
    opts.onSuccess({
      imported: 1,
      rejected: [
        { row: 3, name: "Deepa Bad", phone: "123", reason: "Phone is not valid." },
        { row: 4, name: "", phone: "", reason: "Name is missing." },
      ],
    });
    expect(toast.success).toHaveBeenCalledWith("1 lead added, 2 not imported.");
    const rows = await screen.findAllByRole("row");
    expect(within(rows[1]!).getByText("Phone is not valid.")).toBeTruthy();
    expect(within(rows[2]!).getAllByText("—")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Import another file" })).toBeTruthy();
    await user.click(within(document.querySelector("form")!).getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("a clean import shows no rejected table and pluralises", async () => {
    const user = userEvent.setup();
    show();
    await user.upload(screen.getByLabelText(/^CSV file/), csv());
    await user.click(screen.getByRole("button", { name: "Import leads" }));
    (importLeads.mutate.mock.calls[0]![1] as { onSuccess: (r: unknown) => void }).onSuccess({ imported: 3, rejected: [] });
    expect(toast.success).toHaveBeenCalledWith("3 leads added, 0 not imported.");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows the API error and an importing state; Cancel closes", async () => {
    importLeads.error = new ApiError(400, ["The file is not a CSV."]);
    importLeads.isPending = true;
    show();
    expect(screen.getByText("The file is not a CSV.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Importing…" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
