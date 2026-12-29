// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CustomFieldInputs } from "./custom-field-inputs";
import type { CustomFieldDef } from "@/lib/custom-fields";

afterEach(cleanup);

const def = (id: string, type: CustomFieldDef["type"], options: string[] = []): CustomFieldDef => ({ id, label: `L-${id}`, type, options, hint: null });

function show(fields: CustomFieldDef[], texts: Record<string, string | string[]> = {}) {
  const onChange = vi.fn();
  render(<CustomFieldInputs fields={fields} texts={texts} errors={{}} onChange={onChange} />);
  return onChange;
}

describe("CustomFieldInputs", () => {
  it("renders nothing without fields", () => {
    const { container } = render(<CustomFieldInputs fields={[]} texts={{}} errors={{}} onChange={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });

  it("marks a required field only where a save refuses it empty (T-2425a)", () => {
    const required = [{ ...def("r", "TEXT"), required: true }, def("o", "TEXT")];
    const { rerender } = render(<CustomFieldInputs fields={required} texts={{}} errors={{}} onChange={vi.fn()} markRequired />);
    expect(screen.getByLabelText(/^L-r/).getAttribute("aria-required")).toBe("true");
    expect(screen.getByText("L-r").textContent).toBe("L-r*");
    expect(screen.getByLabelText("L-o").getAttribute("aria-required")).toBeNull();
    rerender(<CustomFieldInputs fields={required} texts={{}} errors={{}} onChange={vi.fn()} />);
    expect(screen.getByText("L-r").textContent).toBe("L-r");
  });

  it.each([
    ["TEXT", "text"],
    ["URL", "url"],
    ["EMAIL", "email"],
    ["PHONE", "tel"],
    ["DATE", "date"],
  ] as const)("uses an input of type %s as %s", (type, html) => {
    const onChange = show([def("f", type)]);
    const input = screen.getByLabelText("L-f") as HTMLInputElement;
    expect(input.tagName).toBe("INPUT");
    expect(input.type).toBe(html);
    fireEvent.change(input, { target: { value: type === "DATE" ? "2026-12-01" : "x" } });
    expect(onChange).toHaveBeenCalledWith("f", type === "DATE" ? "2026-12-01" : "x");
  });

  it("uses a number input with a decimal keypad", () => {
    show([def("n", "NUMBER")]);
    expect((screen.getByLabelText("L-n") as HTMLInputElement).inputMode).toBe("decimal");
  });

  it("uses a textarea for long text", () => {
    const onChange = show([def("t", "TEXTAREA")], { t: "hello" });
    const area = screen.getByLabelText("L-t") as HTMLTextAreaElement;
    expect(area.tagName).toBe("TEXTAREA");
    expect(area.value).toBe("hello");
    fireEvent.change(area, { target: { value: "bye" } });
    expect(onChange).toHaveBeenCalledWith("t", "bye");
  });

  it("shows a checkbox per option and sends the list on tick and untick", () => {
    const onChange = show([def("m", "MULTISELECT", ["A", "B"])], { m: ["A"] });
    const a = screen.getByLabelText("A") as HTMLInputElement;
    const b = screen.getByLabelText("B") as HTMLInputElement;
    expect(a.checked).toBe(true);
    expect(b.checked).toBe(false);
    fireEvent.click(b);
    expect(onChange).toHaveBeenLastCalledWith("m", ["A", "B"]);
    fireEvent.click(a);
    expect(onChange).toHaveBeenLastCalledWith("m", []);
  });

  it("keeps a removed option the record still holds, ticked", () => {
    show([def("m", "MULTISELECT", ["A"])], { m: ["Gone"] });
    expect((screen.getByLabelText("Gone") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("A") as HTMLInputElement).checked).toBe(false);
  });

  it("starts a several-choices field with nothing ticked when there is no value", () => {
    show([def("m", "MULTISELECT", ["A"])]);
    expect((screen.getByLabelText("A") as HTMLInputElement).checked).toBe(false);
  });

  it("lists a removed choice first-class in a single select", () => {
    show([def("s", "SELECT", ["A"])], { s: "Old" });
    expect(screen.getByRole("option", { name: "Old" })).toBeTruthy();
  });

  it("sends yes or no from a yes or no field", () => {
    const onChange = show([def("b", "BOOLEAN")]);
    fireEvent.change(screen.getByLabelText("L-b"), { target: { value: "yes" } });
    expect(onChange).toHaveBeenCalledWith("b", "yes");
  });
});
