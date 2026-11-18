import { describe, expect, it } from "vitest";
import { salaryRangeText } from "./salary";

describe("salaryRangeText", () => {
  it("prints the range with its basis", () => {
    expect(salaryRangeText({ salaryMinPaise: 2500000, salaryMaxPaise: 3500000, salaryBasis: "MONTHLY_CTC" })).toBe("₹25,000 to ₹35,000 (Monthly CTC)");
    expect(salaryRangeText({ salaryMinPaise: 2500000, salaryMaxPaise: 2500000, salaryBasis: "MONTHLY_TAKE_HOME" })).toBe("₹25,000 (Monthly take-home)");
  });

  it("handles an open end and no range", () => {
    expect(salaryRangeText({ salaryMinPaise: 30000000, salaryMaxPaise: null, salaryBasis: "ANNUAL_CTC" })).toBe("From ₹3,00,000 (Annual CTC)");
    expect(salaryRangeText({ salaryMinPaise: null, salaryMaxPaise: 3500000, salaryBasis: "MONTHLY_CTC" })).toBe("Up to ₹35,000 (Monthly CTC)");
    expect(salaryRangeText({ salaryMinPaise: null, salaryMaxPaise: null, salaryBasis: "MONTHLY_CTC" })).toBeNull();
  });
});
