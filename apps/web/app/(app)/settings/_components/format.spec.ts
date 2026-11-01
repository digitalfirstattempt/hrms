import type { SettingDefinition } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { displayValue, draftOf, missingValueMessage, valueOfDraft } from "./format";

const base = { label: "L", description: "D" };
const BOOL: SettingDefinition = { ...base, type: "boolean", default: false };
const INT: SettingDefinition = { ...base, type: "integer", default: 5, min: 1, max: 10 };
const TEXT: SettingDefinition = { ...base, type: "text", default: "Hello {{candidateName}}", maxLength: 50, multiline: true };
const CHOICE: SettingDefinition = {
  ...base,
  type: "choice",
  default: "own",
  options: [
    { value: "own", label: "Own records" },
    { value: "team", label: "Whole team" },
  ],
};

describe("draftOf and valueOfDraft", () => {
  it("round-trip every kind", () => {
    expect(valueOfDraft(BOOL, draftOf(BOOL, true))).toBe(true);
    expect(valueOfDraft(BOOL, draftOf(BOOL, false))).toBe(false);
    expect(valueOfDraft(INT, draftOf(INT, 7))).toBe(7);
    expect(valueOfDraft(CHOICE, draftOf(CHOICE, "team"))).toBe("team");
    expect(valueOfDraft(TEXT, draftOf(TEXT, "Hi\n\nthere "))).toBe("Hi\n\nthere ");
  });

  it("has no value for blank text, and sends other text as typed", () => {
    for (const text of ["", "  ", "\n \t"]) expect(valueOfDraft(TEXT, text), text).toBeNull();
    expect(valueOfDraft(TEXT, " {{unknown}} ")).toBe(" {{unknown}} ");
  });

  it("has no value for a number that is empty, fractional or not a number", () => {
    for (const text of ["", "  ", "2.5", "abc", "1e400"]) {
      expect(valueOfDraft(INT, text), text).toBeNull();
    }
  });

  it("passes a whole number outside the range on, for the API to refuse", () => {
    expect(valueOfDraft(INT, "99")).toBe(99);
    expect(valueOfDraft(INT, "-3")).toBe(-3);
  });
});

describe("displayValue", () => {
  it("says on and off, the number, and the option's label", () => {
    expect(displayValue(BOOL, true)).toBe("On");
    expect(displayValue(BOOL, false)).toBe("Off");
    expect(displayValue(INT, 7)).toBe("7");
    expect(displayValue(CHOICE, "team")).toBe("Whole team");
    expect(displayValue(TEXT, "Hi")).toBe("Hi");
  });

  it("names what is missing for a number and for text", () => {
    expect(missingValueMessage(INT)).toBe("Enter a whole number.");
    expect(missingValueMessage(TEXT)).toBe("Enter some text.");
  });

  it("falls back to the raw value for an option the registry no longer has", () => {
    expect(displayValue(CHOICE, "gone")).toBe("gone");
  });
});
