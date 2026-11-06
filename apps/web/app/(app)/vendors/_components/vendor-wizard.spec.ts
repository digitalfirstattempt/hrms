import { describe, expect, it } from "vitest";
import { firstStepWithFieldError, stepOfField, stepProblems } from "./vendor-wizard";

const values = (text: Record<string, string>, payoutKind: string | null = null) => ({ text: (name: string) => text[name] ?? "", payoutKind });

describe("stepProblems", () => {
  it("asks for the four required agency fields", () => {
    expect(Object.keys(stepProblems(0, values({})))).toEqual(["name", "city", "contactName", "contactPhone"]);
  });

  it("passes a filled agency step and flags a malformed email", () => {
    const filled = { name: "Deepa Staffing", city: "Pune", contactName: "Deepa", contactPhone: "9876543210" };
    expect(stepProblems(0, values(filled))).toEqual({});
    expect(stepProblems(0, values({ ...filled, contactEmail: "nope" }))).toEqual({ contactEmail: "Enter a valid email address." });
  });

  it("needs nothing on the sourcing step", () => {
    expect(stepProblems(1, values({}))).toEqual({});
  });

  it("needs the chosen payout kind's amount and the days, and nothing when there are no terms", () => {
    expect(stepProblems(2, values({}))).toEqual({});
    expect(Object.keys(stepProblems(2, values({}, "PERCENT_OF_CTC")))).toEqual(["payoutPercent", "payoutDays"]);
    expect(Object.keys(stepProblems(2, values({ payoutDays: "30" }, "FLAT")))).toEqual(["payoutFlat"]);
    expect(stepProblems(2, values({ payoutFlat: "50000", payoutDays: "30" }, "FLAT"))).toEqual({});
  });
});

describe("stepOfField", () => {
  it("finds the step that shows an API property", () => {
    expect(stepOfField("contactPhone")).toBe(0);
    expect(stepOfField("preferredCities")).toBe(1);
    expect(stepOfField("payoutDays")).toBe(2);
    expect(stepOfField("ownerId")).toBe(3);
    expect(stepOfField("unknown")).toBeNull();
  });

  it("picks the earliest step among the refused fields", () => {
    expect(firstStepWithFieldError({ payoutDays: ["x"], contactPhone: ["y"] })).toBe(0);
    expect(firstStepWithFieldError({ unknown: ["x"] })).toBeNull();
    expect(firstStepWithFieldError({})).toBeNull();
  });
});
