// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { CandidateField } from "@/lib/candidate-fields";

const mocks = vi.hoisted(() => ({
  create: { mutate: vi.fn(), reset: vi.fn(), error: null as unknown, isPending: false },
  update: { mutate: vi.fn(), reset: vi.fn(), error: null as unknown, isPending: false },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("./candidate-field-queries", () => ({ useCreateCandidateField: () => mocks.create, useUpdateCandidateField: () => mocks.update }));

import { CandidateFieldDialog } from "./candidate-field-dialog";

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.create.error = null;
});
afterEach(cleanup);

const existing = (type: CandidateField["type"], options: string[] = []): CandidateField => ({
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
});

describe("CandidateFieldDialog (T-2419)", () => {
  it("offers all ten types on create", () => {
    render(<CandidateFieldDialog open field={null} onOpenChange={vi.fn()} />);
    expect(screen.getAllByRole("option")).toHaveLength(10);
    for (const name of ["Web link", "Email address", "Phone number", "Long text", "Several choices from a list"]) expect(screen.getByRole("option", { name })).toBeTruthy();
  });

  it("shows the true type, disabled, when editing", () => {
    render(<CandidateFieldDialog open field={existing("MULTISELECT", ["A"])} onOpenChange={vi.fn()} />);
    const select = screen.getByLabelText("Type") as HTMLSelectElement;
    expect(select.value).toBe("MULTISELECT");
    expect(select.disabled).toBe(true);
    expect((screen.getByLabelText(/Options/) as HTMLTextAreaElement).value).toBe("A");
  });

  it("shows the options box for a choice type only", () => {
    render(<CandidateFieldDialog open field={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByLabelText(/Options/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "MULTISELECT" } });
    expect(screen.getByLabelText(/Options/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "URL" } });
    expect(screen.queryByLabelText(/Options/)).toBeNull();
  });

  it("asks for an option on a several-choices field and sends the list", () => {
    render(<CandidateFieldDialog open field={null} onOpenChange={vi.fn()} />);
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
    render(<CandidateFieldDialog open field={null} onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Site" } });
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "URL" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.create.mutate.mock.calls[0][0]).not.toHaveProperty("options");
  });

  it("clears the last error when the name changes", () => {
    mocks.create.error = new Error("A field with this name already exists.");
    render(<CandidateFieldDialog open field={null} onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Other" } });
    expect(mocks.create.reset).toHaveBeenCalledTimes(1);
  });

  it("does not reset when there is no error", () => {
    render(<CandidateFieldDialog open field={null} onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: "Other" } });
    expect(mocks.create.reset).not.toHaveBeenCalled();
  });
});
