import { PHONE_MESSAGE } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { draftDataFrom, firstStepWithFieldError, stepOfField, stepProblems } from "./vendor-wizard";

const values = (text: Record<string, string>, payoutKind: string | null = null) => ({ text: (name: string) => text[name] ?? "", payoutKind });

describe("stepProblems", () => {
  it("asks for the four required agency fields", () => {
    expect(Object.keys(stepProblems(0, values({})))).toEqual(["name", "city", "contactName", "contactPhone"]);
  });

  it("passes a filled agency step and leaves the email format to the API", () => {
    const filled = { name: "Deepa Staffing", city: "Pune", contactName: "Deepa", contactPhone: "9876543210" };
    expect(stepProblems(0, values(filled))).toEqual({});
    expect(stepProblems(0, values({ ...filled, contactPhone: "+91 98765 43210" }))).toEqual({});
    expect(stepProblems(0, values({ ...filled, contactEmail: "nope" }))).toEqual({});
  });

  it("refuses a malformed phone with the shared sentence (T-1130)", () => {
    const filled = { name: "Deepa Staffing", city: "Pune", contactName: "Deepa" };
    for (const contactPhone of ["12345", "5876543210", "+1 415 555 0100", "98765 4321O"]) {
      expect(stepProblems(0, values({ ...filled, contactPhone }))).toEqual({ contactPhone: PHONE_MESSAGE });
    }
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
    expect(stepOfField("basePin")).toBe(0);
    expect(stepOfField("workingLocations.2.state")).toBe(1);
    expect(stepOfField("unknown")).toBeNull();
  });

  it("picks the earliest step among the refused fields", () => {
    expect(firstStepWithFieldError({ payoutDays: ["x"], contactPhone: ["y"] })).toBe(0);
    expect(firstStepWithFieldError({ unknown: ["x"] })).toBeNull();
    expect(firstStepWithFieldError({})).toBeNull();
  });
});

describe("draftDataFrom", () => {
  const choices = { vendorType: "AGENCY", status: "ACTIVE", payoutKind: null, specialties: ["IT"] } as const;

  it("keeps typed text as typed, leaves empty inputs out and carries the choices", () => {
    const typed: Record<string, string> = { name: "Deepa Staffing", contactPhone: "not a phone yet", city: "" };
    const data = draftDataFrom((name) => typed[name] ?? "", { ...choices, specialties: [...choices.specialties] });
    expect(data).toEqual({ name: "Deepa Staffing", contactPhone: "not a phone yet", vendorType: "AGENCY", status: "ACTIVE", payoutKind: null, specialties: ["IT"] });
  });
});
