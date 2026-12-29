import { describe, expect, it } from "vitest";
import type { CandidateField } from "@/lib/candidate-fields";
import { askedFieldDef, changedCustomBody, customAnswersBody, customFieldsBody, customTexts, customValueLabel, listOf, missingRequired, textOf } from "./custom-fields";

const field = (id: string, type: CandidateField["type"], label = id): CandidateField => ({ id, label, type, options: [], hint: null, entity: "CANDIDATE", sortOrder: 0, required: false, hiddenFromRoles: [], requiredAtSubmission: false, askOnApplicationForms: false });
const fields = [field("t", "TEXT"), field("n", "NUMBER", "Vehicles"), field("d", "DATE"), field("b", "BOOLEAN"), field("s", "SELECT")];

describe("customTexts", () => {
  it("starts every live field with its stored value as text", () => {
    expect(customTexts(fields, { t: "Hindi", n: 2.5, b: false, gone: "x" })).toEqual({ t: "Hindi", n: "2.5", d: "", b: "no", s: "" });
    expect(customTexts(fields, { b: true }).b).toBe("yes");
    expect(customTexts(fields, undefined).t).toBe("");
  });
});

describe("missingRequired (T-2425a)", () => {
  const required = [...fields, field("m", "MULTISELECT")].map((f) => ({ ...f, required: true }));

  it("names every empty required field with the API's sentence", () => {
    expect(missingRequired(required, { t: "  ", n: "0", b: "no", d: "2026-12-01", m: [] })).toEqual({ t: "Fill in t.", s: "Fill in s.", m: "Fill in m." });
  });

  it("is empty when all are filled, none is required or there are no fields", () => {
    expect(missingRequired(required, { t: "x", n: "1", d: "2026-12-01", b: "yes", s: "A", m: ["A"] })).toEqual({});
    expect(missingRequired(fields, {})).toEqual({});
    expect(missingRequired([], {})).toEqual({});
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

const choice = (id: string, options: string[]): CandidateField => ({ ...field(id, "MULTISELECT"), options });

describe("T-2419: the new field types", () => {
  const all = [field("ta", "TEXTAREA"), field("u", "URL"), field("e", "EMAIL"), field("p", "PHONE"), choice("m", ["A", "B"])];

  it("starts a several-choices field with its list (a copy) and none with an empty list", () => {
    const stored = ["A", "B"];
    const texts = customTexts(all, { m: stored, u: "https://x.in" });
    expect(texts.m).toEqual(["A", "B"]);
    expect(texts.m).not.toBe(stored);
    expect(texts.u).toBe("https://x.in");
    expect(customTexts(all, undefined).m).toEqual([]);
    expect(customTexts(all, { m: [] }).m).toEqual([]);
  });

  it("sends the list of a several-choices field, and null for an empty or missing list", () => {
    expect(customFieldsBody(all, { m: ["A"], ta: " long ", u: " https://x.in ", e: "a@b.co", p: "98765 43210" })).toEqual({
      body: { m: ["A"], ta: "long", u: "https://x.in", e: "a@b.co", p: "98765 43210" },
    });
    expect(customFieldsBody(all, { m: [] }).body?.m).toBeNull();
    expect(customFieldsBody(all, {}).body?.m).toBeNull();
    expect(customFieldsBody(all, { m: "A" }).body?.m).toBeNull();
  });

  it("keeps a stale removed option in the list it sends (the API decides)", () => {
    expect(customFieldsBody([choice("m", ["A"])], { m: ["A", "Gone"] }).body?.m).toEqual(["A", "Gone"]);
  });

  it("reads a list in a text field as empty text", () => {
    expect(customFieldsBody([field("t", "TEXT")], { t: ["x"] }).body?.t).toBeNull();
  });

  it("prints a list joined by commas and nothing for an empty one", () => {
    expect(customValueLabel(choice("m", ["A", "B"]), ["A", "B"])).toBe("A, B");
    expect(customValueLabel(choice("m", ["A"]), [])).toBeNull();
    expect(customValueLabel(field("u", "URL"), "https://x.in")).toBe("https://x.in");
  });

  it("textOf and listOf read each kind and the other as empty", () => {
    expect(textOf("a")).toBe("a");
    expect(textOf(["a"])).toBe("");
    expect(textOf(undefined)).toBe("");
    expect(listOf(["a"])).toEqual(["a"]);
    expect(listOf("a")).toEqual([]);
    expect(listOf(undefined)).toEqual([]);
  });
});

describe("application form answers (T-2511)", () => {
  it("leaves blank ones out, and keeps a zero and a no", () => {
    expect(customAnswersBody(fields, { t: " Hindi ", n: "0", b: "no", s: "" })).toEqual({ body: { t: "Hindi", n: 0, b: false } });
    expect(customAnswersBody(fields, {})).toEqual({ body: {} });
    expect(customAnswersBody([], { t: "x" })).toEqual({ body: {} });
  });

  it("still refuses a number that is not one", () => {
    expect(customAnswersBody(fields, { n: "ten" })).toEqual({ errors: { n: "Enter a number for Vehicles." } });
  });

  it("gives an asked field no hint", () => {
    expect(askedFieldDef({ id: "p", label: "Product", type: "SELECT", options: ["A"] })).toEqual({ id: "p", label: "Product", type: "SELECT", options: ["A"], hint: null });
  });
});

describe("changedCustomBody (T-2425)", () => {
  it("keeps new, changed and cleared values and drops the unchanged", () => {
    expect(changedCustomBody({ t: "a", n: 0, b: false, s: null }, { t: "a", n: 1, s: "Gold" })).toEqual({ n: 0, b: false, s: null });
  });

  it("reads an empty field that was never set as unchanged, and compares a list by its options", () => {
    expect(changedCustomBody({ t: null, m: ["x", "y"], k: ["x"] }, { m: ["x", "y"], k: ["x", "y"] })).toEqual({ k: ["x"] });
    expect(changedCustomBody({ t: null }, undefined)).toEqual({});
  });
});
