// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CandidateField } from "@/lib/candidate-fields";
import { CustomFieldInputs } from "./custom-field-inputs";

afterEach(cleanup);

const field = (over: Partial<CandidateField> & Pick<CandidateField, "id" | "type">): CandidateField => ({
  label: over.id,
  options: [],
  hint: null,
  hiddenFromRoles: [],
  requiredAtSubmission: false,
  ...over,
});

function setup(fields: CandidateField[], texts: Record<string, string> = {}, errors: Record<string, string> = {}) {
  const onChange = vi.fn();
  render(<CustomFieldInputs fields={fields} texts={texts} errors={errors} onChange={onChange} />);
  return onChange;
}

describe("CustomFieldInputs", () => {
  it("renders nothing without live fields", () => {
    setup([]);
    expect(screen.queryByText("Additional details")).toBeNull();
  });

  it("shows a text input with a 500 character limit and reports typing", () => {
    const onChange = setup([field({ id: "t", type: "TEXT", label: "Languages" })], { t: "Hindi" });
    const input = screen.getByLabelText("Languages") as HTMLInputElement;
    expect(input.value).toBe("Hindi");
    expect(input.maxLength).toBe(500);
    expect(input.type).toBe("text");
    fireEvent.change(input, { target: { value: "Hindi, Marathi" } });
    expect(onChange).toHaveBeenCalledWith("t", "Hindi, Marathi");
  });

  it("shows a number field with a decimal keyboard and a date field as a date input", () => {
    setup([field({ id: "n", type: "NUMBER", label: "Vehicles" }), field({ id: "d", type: "DATE", label: "Available from" })]);
    const number = screen.getByLabelText("Vehicles") as HTMLInputElement;
    expect(number.inputMode).toBe("decimal");
    expect(number.maxLength).toBe(-1);
    expect((screen.getByLabelText("Available from") as HTMLInputElement).type).toBe("date");
  });

  it("offers Yes and No for a yes or no field", () => {
    const onChange = setup([field({ id: "b", type: "BOOLEAN", label: "Has laptop" })], { b: "yes" });
    const select = screen.getByLabelText("Has laptop") as HTMLSelectElement;
    expect([...select.options].map((o) => o.text)).toEqual(["Not set", "Yes", "No"]);
    expect(select.value).toBe("yes");
    fireEvent.change(select, { target: { value: "no" } });
    expect(onChange).toHaveBeenCalledWith("b", "no");
  });

  it("lists the options of a choice field, and keeps a stored value that is no longer an option", () => {
    setup([field({ id: "s", type: "SELECT", label: "Shift", options: ["Day", "Night"] })], { s: "Evening" });
    const select = screen.getByLabelText("Shift") as HTMLSelectElement;
    expect([...select.options].map((o) => o.text)).toEqual(["Not set", "Evening", "Day", "Night"]);
    expect(select.value).toBe("Evening");
  });

  it("does not add an extra option when the value is listed or empty", () => {
    setup([field({ id: "s", type: "SELECT", label: "Shift", options: ["Day", "Night"] })], { s: "Day" });
    expect([...(screen.getByLabelText("Shift") as HTMLSelectElement).options].map((o) => o.text)).toEqual(["Not set", "Day", "Night"]);
  });

  it("shows the hint and the needed-before-submission note", () => {
    setup([
      field({ id: "a", type: "TEXT", label: "Aadhaar city", hint: "As on the card.", requiredAtSubmission: true }),
      field({ id: "b", type: "TEXT", label: "Only needed", requiredAtSubmission: true }),
      field({ id: "c", type: "TEXT", label: "Only hint", hint: "Just a hint." }),
    ]);
    expect(screen.getByText("As on the card. Needed before this candidate can be submitted.")).toBeTruthy();
    expect(screen.getByText("Needed before this candidate can be submitted.")).toBeTruthy();
    expect(screen.getByText("Just a hint.")).toBeTruthy();
  });

  it("marks an input invalid and shows the browser's sentence by it", () => {
    setup([field({ id: "n", type: "NUMBER", label: "Vehicles" })], { n: "abc" }, { n: "Enter a number for Vehicles." });
    expect(screen.getByText("Enter a number for Vehicles.")).toBeTruthy();
    expect(screen.getByLabelText("Vehicles").getAttribute("aria-invalid")).toBe("true");
  });

  it("marks a choice field invalid too", () => {
    setup([field({ id: "b", type: "BOOLEAN", label: "Has laptop" })], {}, { b: "Pick one." });
    expect(screen.getByLabelText("Has laptop").getAttribute("aria-invalid")).toBe("true");
  });
});
