import { PHONE_MESSAGE, VENDOR_STATUS_LABEL, VENDOR_TYPE_LABEL } from "@fa/shared";
import { describe, expect, it } from "vitest";
import {
  draftDataFrom,
  firstFailingStep,
  firstStepWithFieldError,
  stepOfField,
  stepProblems,
  VENDOR_STEP_SUBTITLE,
  VENDOR_WIZARD_STEPS,
  vendorNewHref,
  vendorReturnHref,
  vendorReviewMissing,
  vendorReviewSections,
  vendorStepValue,
  type VendorReviewFields,
} from "./vendor-wizard";

/** A vendor with only the required fields, as the review reads it. */
function reviewFields(over: Partial<VendorReviewFields> = {}): VendorReviewFields {
  return {
    vendorType: "AGENCY",
    status: "ACTIVE",
    name: "Deepa Staffing",
    city: "Pune",
    contactName: "Deepa",
    contactPhone: "+919876543210",
    contactEmail: null,
    gstin: null,
    alternatePhone: null,
    registeredAddress: null,
    baseState: null,
    basePin: null,
    specialties: [],
    preferredCities: [],
    sourcingCapacity: null,
    workingLocations: [],
    maxActiveJobs: null,
    maxOpenPerJob: null,
    payout: null,
    payoutTerms: null,
    replacementDays: null,
    ...over,
  };
}
const rowsOf = (f: VendorReviewFields, step: number) => Object.fromEntries((vendorReviewSections(f)[step]?.rows ?? []).map((r) => [r.label, r.value]));

describe("VENDOR_STEP_SUBTITLE", () => {
  it("has a subtitle for each of the four steps", () => {
    expect(VENDOR_WIZARD_STEPS.map((s) => VENDOR_STEP_SUBTITLE[s.key])).toEqual([
      "Who the vendor is",
      "What and where it hires",
      "Caps and how it is paid",
      "Check everything, then add",
    ]);
  });
});

describe("vendorReviewSections", () => {
  it("gives one card per field step, each editing its own step", () => {
    const sections = vendorReviewSections(reviewFields());
    expect(sections.map((s) => [s.key, s.title, s.step])).toEqual([
      ["agency", "Agency details", 0],
      ["sourcing", "Specialization and geography", 1],
      ["terms", "Limits and payout", 2],
    ]);
  });

  it("reads the required agency fields and leaves the optional ones empty", () => {
    const agency = rowsOf(reviewFields(), 0);
    expect(agency["Vendor type"]).toBe(VENDOR_TYPE_LABEL.AGENCY);
    expect(agency["Agency name"]).toBe("Deepa Staffing");
    expect(agency.Status).toBe(VENDOR_STATUS_LABEL.ACTIVE);
    expect(agency.Contact).toBe("Deepa, +919876543210");
    expect(agency.Email).toBeNull();
    expect(agency["Base state"]).toBeNull();
  });

  it("calls the name Name for a freelancer and keeps a missing name or contact empty", () => {
    const agency = rowsOf(reviewFields({ vendorType: "FREELANCER", name: "", contactName: "", contactPhone: "" }), 0);
    expect(agency["Vendor type"]).toBe(VENDOR_TYPE_LABEL.FREELANCER);
    expect(agency.Name).toBeNull();
    expect(agency["Agency name"]).toBeUndefined();
    expect(agency.Contact).toBeNull();
  });

  it("joins only the half of the contact that is typed", () => {
    expect(rowsOf(reviewFields({ contactName: "" }), 0).Contact).toBe("+919876543210");
  });

  it("reads specialties, cities, capacity and working locations in words", () => {
    const sourcing = rowsOf(
      reviewFields({
        specialties: ["IT", "BPO"],
        preferredCities: ["Pune", "Mumbai"],
        sourcingCapacity: 40,
        workingLocations: [
          { city: "Pune", state: "Maharashtra" },
          { city: "", state: "Goa" },
        ],
      }),
      1,
    );
    expect(sourcing.Specialties).toBe("IT, BPO");
    expect(sourcing["Hiring cities"]).toBe("Pune, Mumbai");
    expect(sourcing["Sourcing capacity"]).toBe("40 a month");
    expect(sourcing["Working locations"]).toBe("Pune, Maharashtra; Goa");
  });

  it("leaves empty sourcing rows empty, a zero capacity included as 0", () => {
    const empty = rowsOf(reviewFields(), 1);
    expect(empty).toEqual({ Specialties: null, "Hiring cities": null, "Sourcing capacity": null, "Working locations": null });
    expect(rowsOf(reviewFields({ sourcingCapacity: 0 }), 1)["Sourcing capacity"]).toBe("0 a month");
  });

  it("reads no caps as No limit and no payout as No payout terms", () => {
    const terms = rowsOf(reviewFields(), 2);
    expect(terms["Most active jobs"]).toBe("No limit");
    expect(terms["Most open per job"]).toBe("No limit");
    expect(terms.Payout).toBe("No payout terms");
    expect(terms["Replacement period"]).toBeNull();
  });

  it("reads set caps, the payout sentence and the replacement days", () => {
    const terms = rowsOf(reviewFields({ maxActiveJobs: 5, maxOpenPerJob: 0, payout: "8.33% of CTC, due 30 days after joining", payoutTerms: "Monthly", replacementDays: 90 }), 2);
    expect(terms["Most active jobs"]).toBe("5");
    expect(terms["Most open per job"]).toBe("0");
    expect(terms.Payout).toBe("8.33% of CTC, due 30 days after joining");
    expect(terms["Payout note"]).toBe("Monthly");
    expect(terms["Replacement period"]).toBe("90 days after joining");
  });
});

describe("vendorReviewMissing", () => {
  it("is empty for a filled vendor with no payout terms", () => {
    expect(vendorReviewMissing(values({ name: "Deepa Staffing", city: "Pune", contactName: "Deepa", contactPhone: "9876543210" }))).toEqual([]);
  });

  it("names each problem with its step, agency first then terms", () => {
    expect(vendorReviewMissing(values({ name: "Deepa Staffing", city: "Pune", contactName: "Deepa", contactPhone: "123" }, "FLAT"))).toEqual([
      `Agency: ${PHONE_MESSAGE}`,
      "Terms: Enter the flat amount.",
      "Terms: Enter the days after joining.",
    ]);
  });

  it("lists every required agency field when nothing is typed", () => {
    expect(vendorReviewMissing(values({}))).toHaveLength(4);
  });
});

describe("vendorStepValue", () => {
  it("shows the name, the specialties and the payout on the done tabs", () => {
    const f = { name: " Deepa Staffing ", specialties: ["IT" as const], payout: "₹50,000 flat" };
    expect(vendorStepValue(0, f)).toBe("Deepa Staffing");
    expect(vendorStepValue(1, f)).toBe("IT");
    expect(vendorStepValue(2, f)).toBe("₹50,000 flat");
    expect(vendorStepValue(3, f)).toBeNull();
  });

  it("is empty for no name or specialties and says no payout terms", () => {
    const f = { name: "  ", specialties: [], payout: null };
    expect(vendorStepValue(0, f)).toBeNull();
    expect(vendorStepValue(1, f)).toBeNull();
    expect(vendorStepValue(2, f)).toBe("No payout terms");
  });
});

describe("vendorNewHref and vendorReturnHref", () => {
  it("opens the add page plain, on a draft, and from onboarding", () => {
    expect(vendorNewHref()).toBe("/vendors/new");
    expect(vendorNewHref(null)).toBe("/vendors/new");
    expect(vendorNewHref("d-1")).toBe("/vendors/new?draft=d-1");
    expect(vendorNewHref("d 1", "onboarding")).toBe("/vendors/new?draft=d+1&from=onboarding");
  });

  it("goes back to the list or the onboarding tracker, with the saved vendor open", () => {
    expect(vendorReturnHref(null)).toBe("/vendors");
    expect(vendorReturnHref(null, "v-1")).toBe("/vendors?open=v-1");
    expect(vendorReturnHref("onboarding")).toBe("/vendors/onboarding");
    expect(vendorReturnHref("onboarding", "v/1")).toBe("/vendors/onboarding?open=v%2F1");
  });

  it("treats an unknown from as the list", () => {
    expect(vendorReturnHref("https://evil.example", "v-1")).toBe("/vendors?open=v-1");
  });
});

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

describe("firstFailingStep", () => {
  const filled = { name: "Deepa Staffing", city: "Pune", contactName: "Deepa", contactPhone: "9876543210" };

  it("is null when every field step passes, with or without payout terms", () => {
    expect(firstFailingStep(values(filled))).toBeNull();
    expect(firstFailingStep(values({ ...filled, payoutPercent: "8.33", payoutDays: "45" }, "PERCENT_OF_CTC"))).toBeNull();
  });

  it("names the agency step and its problems when a required agency field is empty", () => {
    expect(firstFailingStep(values({ ...filled, city: "" }))).toEqual({ step: 0, problems: { city: "Enter the city." } });
  });

  it("names the payout step when only the payout terms are incomplete", () => {
    expect(firstFailingStep(values(filled, "FLAT"))).toEqual({
      step: 2,
      problems: { payoutFlat: "Enter the flat amount.", payoutDays: "Enter the days after joining." },
    });
  });

  it("picks the earliest failing step when several fail", () => {
    expect(firstFailingStep(values({}, "FLAT"))?.step).toBe(0);
  });
});
