import { describe, expect, it, vi } from "vitest";
import { commercialFieldLabel, commercialValue } from "./client-commercial-edits";

vi.mock("./queries", () => ({ useClientCommercialEdits: vi.fn() }));

describe("commercial change log wording (T-2507)", () => {
  it.each([
    ["commercialModel", "PERCENT_OF_CTC", "Percentage of CTC"],
    ["agreement.commercialModel", "PER_HEAD", "Per head, per month"],
    ["feeCtcBasis", "MONTHLY_CTC", "Monthly CTC"],
    ["feeModel", "PER_JOINING", "Per joining"],
    ["minFeePaise", "500000", "₹5,000"],
    ["feeBasisPoints", "833", "8.33%"],
    ["feeBasisPoints", null, "not set"],
    ["feeRules", '[{"basisPoints":800,"flatPaise":null,"upToCtcPaise":null}]', "Above that: 8% of annual CTC"],
    ["feeRules", '[{"afterDays":0,"label":"First","shareBasisPoints":10000}]', "First: 100%, on joining"],
    ["feeRules", "old text", "old text"],
  ])("%s %s reads %s", (field, value, text) => {
    expect(commercialValue(field, value)).toBe(text);
  });

  it("uses one name for the fee model and one for when the fee is earned", () => {
    expect(commercialFieldLabel("commercialModel")).toBe("Fee model");
    expect(commercialFieldLabel("feeModel")).toBe("Fee earned");
    expect(commercialFieldLabel("agreement.feeRules")).toBe("Agreement: Slabs or instalments");
  });
});
