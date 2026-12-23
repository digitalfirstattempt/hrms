// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { CustomField } from "@/lib/custom-field-list";

const mocks = vi.hoisted(() => ({
  create: { mutate: vi.fn(), reset: vi.fn(), error: null as unknown, isPending: false },
  update: { mutate: vi.fn(), reset: vi.fn(), error: null as unknown, isPending: false },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("./custom-field-queries", () => ({ useCreateCustomField: () => mocks.create, useUpdateCustomField: () => mocks.update }));

import { CustomFieldDialog } from "./custom-field-dialog";

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.create.error = null;
});
afterEach(cleanup);

const existing = (type: CustomField["type"], options: string[] = []): CustomField => ({
  id: "f1",
  label: "Skills",
  type,
  options,
  hint: null,
  entity: "CANDIDATE",
  sortOrder: 0,
  required: false,
  hiddenFromRoles: [],
  requiredAtSubmission: false,
  askOnApplicationForms: false,
});

describe("CustomFieldDialog (T-2419)", () => {
  it("offers all ten types on create", () => {
    render(<CustomFieldDialog open entity="CANDIDATE" field={null} onOpenChange={vi.fn()} />);
    expect(screen.getAllByRole("option")).toHaveLength(10);
    for (const name of ["Web link", "Email address", "Phone number", "Long text", "Several choices from a list"]) expect(screen.getByRole("option", { name })).toBeTruthy();
  });

  it("shows the true type, disabled, when editing", () => {
    render(<CustomFieldDialog open entity="CANDIDATE" field={existing("MULTISELECT", ["A"])} onOpenChange={vi.fn()} />);
    const select = screen.getByLabelText("Type") as HTMLSelectElement;
    expect(select.value).toBe("MULTISELECT");
    expect(select.disabled).toBe(true);
    expect((screen.getByLabelText(/Options/) as HTMLTextAreaElement).value).toBe("A");
  });

  it("shows the options box for a choice type only", () => {
    render(<CustomFieldDialog open entity="CANDIDATE" field={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByLabelText(/Options/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "MULTISELECT" } });
    expect(screen.getByLabelText(/Options/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "URL" } });
    expect(screen.queryByLabelText(/Options/)).toBeNull();
  });

  it("asks for an option on a several-choices field and sends the list", () => {
    render(<CustomFieldDialog open entity="CANDIDATE" field={null} onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Skills" } });
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "MULTISELECT" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Give at least one option.")).toBeTruthy();
    expect(mocks.create.mutate).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Options/), { target: { value: "A\n\nB" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.create.mutate.mock.calls[0][0]).toMatchObject({ label: "Skills", type: "MULTISELECT", options: ["A", "B"] });
  });

  it("does not send options for a type without a list", () => {
    render(<CustomFieldDialog open entity="CANDIDATE" field={null} onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Site" } });
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "URL" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.create.mutate.mock.calls[0][0]).not.toHaveProperty("options");
  });

  it("clears the last error when the name changes", () => {
    mocks.create.error = new Error("A field with this name already exists.");
    render(<CustomFieldDialog open entity="CANDIDATE" field={null} onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Other" } });
    expect(mocks.create.reset).toHaveBeenCalledTimes(1);
  });

  it("does not reset when there is no error", () => {
    render(<CustomFieldDialog open entity="CANDIDATE" field={null} onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Other" } });
    expect(mocks.create.reset).not.toHaveBeenCalled();
  });

  it("sends the entity and no requiredAtSubmission for a client field", () => {
    render(<CustomFieldDialog open entity="CLIENT" field={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByLabelText(/Required before a candidate is submitted/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Region" } });
    fireEvent.click(screen.getByLabelText(/Required when saving/));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const body = mocks.create.mutate.mock.calls[0][0];
    expect(body).toMatchObject({ entity: "CLIENT", label: "Region", type: "TEXT", required: true });
    expect(body).not.toHaveProperty("requiredAtSubmission");
  });

  it("offers required at submission for a candidate field and sends it", () => {
    render(<CustomFieldDialog open entity="CANDIDATE" field={null} onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "PAN" } });
    fireEvent.click(screen.getByLabelText(/Required before a candidate is submitted/));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.create.mutate.mock.calls[0][0]).toMatchObject({ entity: "CANDIDATE", requiredAtSubmission: true, required: false });
  });

  it("refuses a required field that is hidden from a role", () => {
    render(<CustomFieldDialog open entity="VENDOR" field={null} onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "GST" } });
    fireEvent.click(screen.getByLabelText(/Required when saving/));
    fireEvent.click(screen.getByLabelText("Recruiter"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("A required field cannot be hidden from anyone.")).toBeTruthy();
    expect(mocks.create.mutate).not.toHaveBeenCalled();
  });

  it("refuses an empty name", () => {
    render(<CustomFieldDialog open entity="REQUIREMENT" field={null} onOpenChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Enter a name for the field.")).toBeTruthy();
    expect(mocks.create.mutate).not.toHaveBeenCalled();
  });

  it("updates an existing field with its id and no entity or type", () => {
    render(<CustomFieldDialog open entity="CLIENT" field={{ ...existing("TEXT"), entity: "CLIENT" }} onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Skills 2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const call = mocks.update.mutate.mock.calls[0][0];
    expect(call).toMatchObject({ id: "f1", body: { label: "Skills 2" } });
    expect(call.body).not.toHaveProperty("entity");
    expect(call.body).not.toHaveProperty("type");
  });

  it("previews the field live with its name, hint and options", () => {
    render(<CustomFieldDialog open entity="CLIENT" field={null} onOpenChange={vi.fn()} />);
    const preview = screen.getByTestId("field-preview");
    expect(preview.textContent).toContain("Field name");
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Region" } });
    fireEvent.change(screen.getByLabelText("Hint"), { target: { value: "Pick one" } });
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "SELECT" } });
    fireEvent.change(screen.getByLabelText(/Options/), { target: { value: "North\nSouth" } });
    expect(preview.textContent).toContain("Region");
    expect(preview.textContent).toContain("Pick one");
    expect(preview.textContent).toContain("North");
    expect(preview.textContent).toContain("South");
  });
});

describe("Ask on application forms (T-2511)", () => {
  const box = () => screen.getByLabelText(/Ask on application forms/) as HTMLInputElement;

  it("is off on a new candidate field, says who sees it, and is sent when ticked", () => {
    render(<CustomFieldDialog open entity="CANDIDATE" field={null} onOpenChange={vi.fn()} />);
    expect(box().checked).toBe(false);
    expect(screen.getByText(/They may leave it blank, even when it is required here/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Product" } });
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.create.mutate.mock.calls[0][0]).toMatchObject({ label: "Product", askOnApplicationForms: true });
  });

  it("starts from the saved setting and can be turned off", () => {
    render(<CustomFieldDialog open entity="CANDIDATE" field={{ ...existing("TEXT"), askOnApplicationForms: true }} onOpenChange={vi.fn()} />);
    expect(box().checked).toBe(true);
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(JSON.stringify(mocks.update.mutate.mock.calls[0][0])).toContain('"askOnApplicationForms":false');
  });

  it("is not offered or sent for a client field", () => {
    render(<CustomFieldDialog open entity="CLIENT" field={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByLabelText(/Ask on application forms/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Region" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.create.mutate.mock.calls[0][0]).not.toHaveProperty("askOnApplicationForms");
  });
});
