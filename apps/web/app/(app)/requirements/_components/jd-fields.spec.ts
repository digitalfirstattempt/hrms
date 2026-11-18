import { describe, expect, it } from "vitest";
import { jdBodyOfText, percentText, rangeText, yearsRange, yearsText, type JdText } from "./jd-fields";

const empty: JdText = {
  experienceMinYears: "",
  experienceMaxYears: "",
  salaryMinPaise: "",
  salaryMaxPaise: "",
  qualification: "",
  ageMin: "",
  ageMax: "",
  industry: "",
  feePercentBp: "",
  replacementDays: "",
};

describe("JD fields", () => {
  it("sends null for every empty field and leaves the commercials out for other roles", () => {
    expect(jdBodyOfText(empty, false)).toEqual({
      body: {
        experienceMinYears: null,
        experienceMaxYears: null,
        salaryMinPaise: null,
        salaryMaxPaise: null,
        qualification: null,
        ageMin: null,
        ageMax: null,
        industry: null,
      },
    });
  });

  it("turns rupees into paise and a percent into basis points", () => {
    const out = jdBodyOfText(
      { ...empty, experienceMinYears: "2", salaryMinPaise: "15,000", salaryMaxPaise: "25000.50", qualification: " Graduate ", feePercentBp: "8.33", replacementDays: "90" },
      true,
    );
    expect(out).toEqual({
      body: expect.objectContaining({
        experienceMinYears: 2,
        salaryMinPaise: 1500000,
        salaryMaxPaise: 2500050,
        qualification: "Graduate",
        feePercentBp: 833,
        replacementDays: 90,
      }),
    });
  });

  it("names each wrong field", () => {
    const out = jdBodyOfText({ ...empty, experienceMinYears: "61", ageMin: "10", salaryMinPaise: "abc", feePercentBp: "120", replacementDays: "1.5" }, true);
    expect(out).toEqual({
      errors: {
        experienceMinYears: expect.any(String),
        ageMin: expect.any(String),
        salaryMinPaise: expect.any(String),
        feePercentBp: "The fee percent cannot pass 100.",
        replacementDays: expect.any(String),
      },
    });
  });

  it("refuses a maximum below the minimum", () => {
    expect(jdBodyOfText({ ...empty, experienceMinYears: "5", experienceMaxYears: "2", ageMin: "30", ageMax: "20" }, false)).toEqual({
      errors: { experienceMaxYears: "The maximum experience cannot be below the minimum.", ageMax: "The maximum age cannot be below the minimum." },
    });
  });

  it("words a range", () => {
    expect(rangeText(2, 5, yearsText)).toBe("2 years to 5 years");
    expect(rangeText(1, 1, yearsText)).toBe("1 year");
    expect(rangeText(2, null, yearsText)).toBe("From 2 years");
    expect(rangeText(null, 5, String)).toBe("Up to 5");
    expect(rangeText(null, null, String)).toBeNull();
    expect(percentText(833)).toBe("8.33%");
    expect(yearsRange(2, 5)).toBe("2 to 5 years");
    expect(yearsRange(1, null)).toBe("From 1 year");
    expect(yearsRange(null, null)).toBeNull();
  });
});
