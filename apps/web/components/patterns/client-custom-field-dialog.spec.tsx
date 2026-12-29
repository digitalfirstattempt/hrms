// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientCustomFieldDialog, fieldFormErrors, parseOptions } from "./client-custom-field-dialog";

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));
vi.mock("@/components/patterns/client-custom-field-queries", () => ({
  useCreateClientCustomField: () => ({ mutate: mocks.create, isPending: false, error: null }),
  useUpdateClientCustomField: () => ({ mutate: mocks.update, isPending: false, error: null }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const shift = { id: "f1", label: "Shift", type: "CHOICE", options: ["Day", "Night"], required: true, position: 0 };

beforeEach(() => {
  installDomPolyfills();
  mocks.create.mockReset();
  mocks.update.mockReset();
});
afterEach(cleanup);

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
