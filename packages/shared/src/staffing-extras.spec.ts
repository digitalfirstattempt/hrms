import { describe, expect, it } from "vitest";
import { staffingExtraMarkup, staffingExtraTreatmentError } from "./staffing-extras.js";

describe("staffing extra treatment", () => {
  it("a pass-through takes no markup, a markup needs 0.01% to 100%", () => {
    expect(staffingExtraTreatmentError({ treatment: "PASS_THROUGH", markupBasisPoints: null })).toBeNull();
    expect(staffingExtraTreatmentError({ treatment: "PASS_THROUGH", markupBasisPoints: 100 })).toMatch(/no markup/);
    expect(staffingExtraTreatmentError({ treatment: "MARKUP", markupBasisPoints: 1 })).toBeNull();
    expect(staffingExtraTreatmentError({ treatment: "MARKUP", markupBasisPoints: 10_000 })).toBeNull();
    expect(staffingExtraTreatmentError({ treatment: "MARKUP", markupBasisPoints: 0 })).not.toBeNull();
    expect(staffingExtraTreatmentError({ treatment: "MARKUP", markupBasisPoints: 10_001 })).not.toBeNull();
    expect(staffingExtraTreatmentError({ treatment: "MARKUP", markupBasisPoints: null })).not.toBeNull();
  });

  it("the markup rounds to the nearest paisa and is 0 at cost", () => {
    expect(staffingExtraMarkup(100_001, { treatment: "MARKUP", markupBasisPoints: 1250 })).toBe(12_500);
    expect(staffingExtraMarkup(1, { treatment: "MARKUP", markupBasisPoints: 5000 })).toBe(1);
    expect(staffingExtraMarkup(3, { treatment: "MARKUP", markupBasisPoints: 5000 })).toBe(2);
    expect(staffingExtraMarkup(100_000, { treatment: "PASS_THROUGH", markupBasisPoints: null })).toBe(0);
  });
});
