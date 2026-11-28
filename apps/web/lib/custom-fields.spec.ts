import { describe, expect, it } from "vitest";
import type { CandidateField } from "@/lib/candidate-fields";
import { customFieldsBody, customTexts, customValueLabel } from "./custom-fields";

const field = (id: string, type: CandidateField["type"], label = id): CandidateField => ({ id, label, type, options: [], hint: null, entity: "CANDIDATE", sortOrder: 0, required: false, hiddenFromRoles: [], requiredAtSubmission: false });
const fields = [field("t", "TEXT"), field("n", "NUMBER", "Vehicles"), field("d", "DATE"), field("b", "BOOLEAN"), field("s", "SELECT")];

describe("customTexts", () => {
  it("starts every live field with its stored value as text", () => {
    expect(customTexts(fields, { t: "Hindi", n: 2.5, b: false, gone: "x" })).toEqual({ t: "Hindi", n: "2.5", d: "", b: "no", s: "" });
    expect(customTexts(fields, { b: true }).b).toBe("yes");
    expect(customTexts(fields, undefined).t).toBe("");
  });
});

describe("customFieldsBody", () => {
  it("turns each text into its request value and clears the empty ones", () => {
    expect(customFieldsBody(fields, { t: " Hindi ", n: "3", d: "2026-12-01", b: "no", s: "" })).toEqual({
      body: { t: "Hindi", n: 3, d: "2026-12-01", b: false, s: null },
    });
    expect(customFieldsBody(fields, { b: "yes" }).body?.b).toBe(true);
    expect(customFieldsBody(fields, {}).body?.t).toBeNull();
  });

  it("refuses a number that is not one and names the field", () => {
    expect(customFieldsBody(fields, { n: "abc" })).toEqual({ errors: { n: "Enter a number for Vehicles." } });
  });

  it("T-2406: over only the required subset, sends just those fields and ignores texts of the others", () => {
    const required = fields.filter((f) => f.id === "t" || f.id === "b").map((f) => ({ ...f, requiredAtSubmission: true }));
    expect(customFieldsBody(required, { t: "Hindi", b: "yes", n: "abc", s: "x" })).toEqual({ body: { t: "Hindi", b: true } });
    expect(customFieldsBody([], { t: "Hindi" })).toEqual({ body: {} });
  });

  it("T-2406: takes the vendor portal's shape (no hiddenFromRoles, no requiredAtSubmission)", () => {
    const portal = [{ id: "q", label: "Qualification", type: "SELECT" as const, options: ["BA"], hint: null }];
    expect(customFieldsBody(portal, { q: "BA" })).toEqual({ body: { q: "BA" } });
    expect(customFieldsBody(portal, { q: "  " })).toEqual({ body: { q: null } });
  });
});

describe("customValueLabel", () => {
  it("prints each type as a person reads it", () => {
    expect(customValueLabel(field("b", "BOOLEAN"), true)).toBe("Yes");
    expect(customValueLabel(field("b", "BOOLEAN"), false)).toBe("No");
    expect(customValueLabel(field("d", "DATE"), "2026-12-01")).toBe("1 Dec 2026");
    expect(customValueLabel(field("n", "NUMBER"), 2.5)).toBe("2.5");
    expect(customValueLabel(field("t", "TEXT"), "Hindi")).toBe("Hindi");
    expect(customValueLabel(field("t", "TEXT"), undefined)).toBeNull();
  });
});
