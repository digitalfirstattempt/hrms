// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientCustomFieldDialog, fieldFormErrors, parseOptions } from "./client-custom-field-dialog";
import { ClientCustomFields } from "./client-custom-fields";

const mocks = vi.hoisted(() => ({
  items: [] as unknown[],
  create: vi.fn(),
  update: vi.fn(),
  archive: vi.fn(),
  pending: false,
  error: null as Error | null,
}));
vi.mock("./client-custom-field-queries", () => ({
  useClientCustomFields: () => ({ data: mocks.pending ? undefined : { items: mocks.items }, error: mocks.error, isPending: mocks.pending, refetch: vi.fn() }),
  useCreateClientCustomField: () => ({ mutate: mocks.create, isPending: false, error: null }),
  useUpdateClientCustomField: () => ({ mutate: mocks.update, isPending: false, error: null }),
  useArchiveClientCustomField: () => ({ mutate: mocks.archive, isPending: false, error: null }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const shift = { id: "f1", label: "Shift", type: "CHOICE", options: ["Day", "Night"], required: true, position: 0 };
const years = { id: "f2", label: "Years in sales", type: "NUMBER", options: [], required: false, position: 1 };

beforeEach(() => {
  installDomPolyfills();
  mocks.items = [shift, years];
  mocks.pending = false;
  mocks.error = null;
  mocks.create.mockReset();
  mocks.update.mockReset();
  mocks.archive.mockReset();
});
afterEach(cleanup);

describe("ClientCustomFields (T-2457)", () => {
  it("lists the fields with type, options and a required mark", () => {
    render(<ClientCustomFields clientId="c1" canEdit />);
    expect(screen.getByText("Shift")).toBeTruthy();
    expect(screen.getByText(/Choice: Day, Night · Required/)).toBeTruthy();
    expect(screen.getByText(/Number · Optional/)).toBeTruthy();
    expect(screen.getAllByLabelText("required")).toHaveLength(1);
  });

  it("shows the empty line when the client has none", () => {
    mocks.items = [];
    render(<ClientCustomFields clientId="c1" canEdit />);
    expect(screen.getByText("No submission fields.")).toBeTruthy();
  });

  it("is read-only (no add, edit or remove) when it cannot be edited", () => {
    render(<ClientCustomFields clientId="c1" canEdit={false} />);
    expect(screen.queryByRole("button", { name: /Add field/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit Shift" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove Shift" })).toBeNull();
  });

  it("turns Add off at the cap of 20", () => {
    mocks.items = Array.from({ length: 20 }, (_, i) => ({ ...years, id: `f${i}`, label: `Field ${i}` }));
    render(<ClientCustomFields clientId="c1" canEdit />);
    expect((screen.getByRole("button", { name: /Add field/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("adds a text field with the typed name and required tick", async () => {
    const user = userEvent.setup();
    render(<ClientCustomFields clientId="c1" canEdit />);
    await user.click(screen.getByRole("button", { name: /Add field/ }));
    await user.type(screen.getByLabelText(/Name/), "  Notice served ");
    await user.click(screen.getByRole("checkbox", { name: /Required/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.create.mock.calls[0]?.[0]).toEqual({ label: "Notice served", type: "TEXT", options: [], required: true });
  });

  it("refuses an empty name before sending", async () => {
    const user = userEvent.setup();
    render(<ClientCustomFields clientId="c1" canEdit />);
    await user.click(screen.getByRole("button", { name: /Add field/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Enter a name for the field.")).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("edits a choice field, keeping its options one per line", async () => {
    const user = userEvent.setup();
    render(<ClientCustomFields clientId="c1" canEdit />);
    await user.click(screen.getByRole("button", { name: "Edit Shift" }));
    const options = screen.getByLabelText(/Options/) as HTMLTextAreaElement;
    expect(options.value).toBe("Day\nNight");
    await user.type(options, "\nEvening");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.update.mock.calls[0]?.[0]).toEqual({ id: "f1", body: { label: "Shift", type: "CHOICE", options: ["Day", "Night", "Evening"], required: true } });
  });

  it("removes a field after the confirm", async () => {
    const user = userEvent.setup();
    render(<ClientCustomFields clientId="c1" canEdit />);
    await user.click(screen.getByRole("button", { name: "Remove Shift" }));
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(mocks.archive.mock.calls[0]?.[0]).toBe("f1");
  });
});

describe("ClientCustomFieldDialog callbacks (T-2460)", () => {
  const saved = { id: "f9", label: "Night shifts", type: "TEXT", options: [], required: false, position: 2 };

  it("hands the created field to onSaved, then closes", async () => {
    mocks.create.mockImplementation((_body: unknown, opts: { onSuccess: (f: unknown) => void }) => opts.onSuccess(saved));
    const onSaved = vi.fn();
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    render(<ClientCustomFieldDialog clientId="c1" open field={null} onOpenChange={onOpenChange} onSaved={onSaved} />);
    await user.type(screen.getByLabelText(/Name/), "Night shifts");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSaved).toHaveBeenCalledWith(saved);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("hands an edited field to onSaved too", async () => {
    mocks.update.mockImplementation((_args: unknown, opts: { onSuccess: (f: unknown) => void }) => opts.onSuccess({ ...shift, label: "Shift pattern" }));
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(<ClientCustomFieldDialog clientId="c1" open field={shift as never} onOpenChange={vi.fn()} onSaved={onSaved} />);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSaved).toHaveBeenCalledWith({ ...shift, label: "Shift pattern" });
  });

  it("toasts the API's refusal and stays open, without onSaved", async () => {
    vi.mocked(toast.error).mockReset();
    mocks.create.mockImplementation((_body: unknown, opts: { onError: (e: Error) => void }) => opts.onError(new ApiError(404, ["Client not found."])));
    const onSaved = vi.fn();
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    render(<ClientCustomFieldDialog clientId="c1" open field={null} onOpenChange={onOpenChange} onSaved={onSaved} />);
    await user.type(screen.getByLabelText(/Name/), "Night shifts");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(toast.error).toHaveBeenCalledWith("Client not found.");
    expect(onSaved).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe("client field dialog helpers", () => {
  it("parses options one per line, trimmed, without blanks or repeats", () => {
    expect(parseOptions(" Day \n\nNight\nDay\n ")).toEqual(["Day", "Night"]);
    expect(parseOptions("")).toEqual([]);
  });

  it("needs a name, and options for a choice field within the limits", () => {
    expect(fieldFormErrors(" ", "TEXT", [])).toEqual({ label: "Enter a name for the field." });
    expect(fieldFormErrors("Shift", "CHOICE", [])).toEqual({ options: "Give a choice field at least one option." });
    expect(fieldFormErrors("Shift", "CHOICE", Array.from({ length: 21 }, (_, i) => `o${i}`))).toEqual({ options: "Give at most 20 options." });
    expect(fieldFormErrors("Shift", "CHOICE", ["x".repeat(81)])).toEqual({ options: "Keep each option to 80 characters." });
    expect(fieldFormErrors("Shift", "CHOICE", ["Day"])).toEqual({});
    expect(fieldFormErrors("Years", "NUMBER", [])).toEqual({});
  });
});
