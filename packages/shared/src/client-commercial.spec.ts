import { describe, expect, it } from "vitest";
import { commercialTermsError, monthlyCtcPaise, quoteFee, quoteFeeOnBasis, staffingFee, type CommercialTerms } from "./client-commercial.js";

const base: CommercialTerms = {
  model: "FLAT",
  feePaise: null,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  slabs: [],
  milestones: [],
};

describe("quoteFee", () => {
  it("charges the flat amount whatever the CTC", () => {
    expect(quoteFee({ ...base, feePaise: 500000 }, 90000000)?.feePaise).toBe(500000);
    expect(quoteFee(base, 1)).toBeNull();
  });

  it("takes a share of CTC and lifts it to the minimum", () => {
    const t = { ...base, model: "PERCENT_OF_CTC" as const, feeBasisPoints: 833, minFeePaise: 4000000 };
    expect(quoteFee(t, 100000000)?.feePaise).toBe(8330000);
    expect(quoteFee(t, 30000000)?.feePaise).toBe(4000000);
  });

  it("picks the band the CTC falls in", () => {
    const t = {
      ...base,
      model: "SLAB" as const,
      slabs: [
        { upToCtcPaise: 50000000, flatPaise: 3000000, basisPoints: null },
        { upToCtcPaise: null, flatPaise: null, basisPoints: 1000 },
      ],
    };
    expect(quoteFee(t, 50000000)?.feePaise).toBe(3000000);
    expect(quoteFee(t, 60000000)?.feePaise).toBe(6000000);
  });

  it("splits milestones so they add up to the fee", () => {
    const t = {
      ...base,
      model: "MILESTONE" as const,
      feePaise: 100001,
      milestones: [
        { label: "On joining", afterDays: 0, shareBasisPoints: 3333 },
        { label: "After 90 days", afterDays: 90, shareBasisPoints: 6667 },
      ],
    };
    const q = quoteFee(t, 1);
    expect(q?.instalments.reduce((s, i) => s + i.amountPaise, 0)).toBe(100001);
    expect(q?.instalments[0]?.amountPaise).toBe(33330);
  });
});

describe("commercialTermsError", () => {
  it("accepts a flat fee, with or without an amount, and rejects zero", () => {
    expect(commercialTermsError({ ...base, feePaise: 1 })).toBeNull();
    expect(commercialTermsError(base)).toBeNull();
    expect(commercialTermsError({ ...base, feePaise: 0 })).toMatch(/fee amount/);
  });

  it("checks slab order and the open last slab", () => {
    const s = (u: number | null) => ({ upToCtcPaise: u, flatPaise: 1, basisPoints: null });
    const t = { ...base, model: "SLAB" as const };
    expect(commercialTermsError({ ...t, slabs: [s(5), s(null)] })).toBeNull();
    expect(commercialTermsError({ ...t, slabs: [s(5), s(5)] })).toMatch(/last slab/);
    expect(commercialTermsError({ ...t, slabs: [s(5), s(4), s(null)] })).toMatch(/go up/);
  });

  describe("a slab's fee (T-2410)", () => {
    const t = { ...base, model: "SLAB" as const };
    type Slab = CommercialTerms["slabs"][number];

    it("accepts a slab with only an amount or only a percentage", () => {
      expect(commercialTermsError({ ...t, slabs: [{ upToCtcPaise: null, flatPaise: 1, basisPoints: null }] })).toBeNull();
      expect(commercialTermsError({ ...t, slabs: [{ upToCtcPaise: null, flatPaise: null, basisPoints: 1 }] })).toBeNull();
    });

    it("a percentage slab that leaves out flatPaise is not read as having both", () => {
      const slab = { upToCtcPaise: null, basisPoints: 1000 } as unknown as Slab;
      expect(commercialTermsError({ ...t, slabs: [slab] })).toBeNull();
    });

    it("an amount slab that leaves out basisPoints is accepted", () => {
      const slab = { upToCtcPaise: null, flatPaise: 500 } as unknown as Slab;
      expect(commercialTermsError({ ...t, slabs: [slab] })).toBeNull();
    });

    it("a slab with neither says it needs one", () => {
      expect(commercialTermsError({ ...t, slabs: [{ upToCtcPaise: null, flatPaise: null, basisPoints: null }] })).toBe(
        "Each slab needs a fee amount or a percentage.",
      );
      const empty = { upToCtcPaise: null } as unknown as Slab;
      expect(commercialTermsError({ ...t, slabs: [empty] })).toBe("Each slab needs a fee amount or a percentage.");
    });

    it("a slab with both says not both", () => {
      expect(commercialTermsError({ ...t, slabs: [{ upToCtcPaise: null, flatPaise: 1, basisPoints: 1 }] })).toBe(
        "A slab takes a fee amount or a percentage, not both.",
      );
    });

    it("no slabs at all asks for one", () => {
      expect(commercialTermsError({ ...t, slabs: [] })).toBe("Add at least one slab.");
    });
  });

  it("needs milestones to total 100%", () => {
    const t = { ...base, model: "MILESTONE" as const, feePaise: 1 };
    const m = (bp: number) => ({ label: "x", afterDays: 0, shareBasisPoints: bp });
    expect(commercialTermsError({ ...t, milestones: [m(5000), m(5000)] })).toBeNull();
    expect(commercialTermsError({ ...t, milestones: [m(5000)] })).toMatch(/100%/);
  });
});

describe("staffingFee", () => {
  const costs = { grossPaise: 100000000, employerContributionsPaise: 13000000 };

  it("charges the rate per head, and the retainer whatever the head count", () => {
    const perHead = { ...base, model: "PER_HEAD" as const, feePaise: 150000 };
    expect(staffingFee(perHead, 12, costs)).toEqual({ basePaise: 0, feePaise: 1800000, passThroughPaise: 0, totalPaise: 1800000 });
    expect(staffingFee(perHead, 0, costs)?.feePaise).toBe(0);
    const retainer = { ...base, model: "RETAINER" as const, feePaise: 5000000 };
    expect(staffingFee(retainer, 3, costs)?.feePaise).toBe(5000000);
    expect(staffingFee(retainer, 300, costs)?.feePaise).toBe(5000000);
    expect(staffingFee({ ...retainer, feePaise: null }, 3, costs)).toBeNull();
  });

  it("takes the markup of the chosen base and leaves the costs out", () => {
    const markup = { ...base, model: "MARKUP" as const, feeBasisPoints: 800, feeBase: "GROSS_PAY" as const };
    expect(staffingFee(markup, 5, costs)).toEqual({ basePaise: 100000000, feePaise: 8000000, passThroughPaise: 0, totalPaise: 8000000 });
    const onCost = { ...markup, feeBase: "EMPLOYER_COST" as const };
    expect(staffingFee(onCost, 5, costs)).toEqual({ basePaise: 113000000, feePaise: 9040000, passThroughPaise: 0, totalPaise: 9040000 });
  });

  it("passes the employer cost through and adds the margin on cost-plus", () => {
    const t = { ...base, model: "COST_PLUS" as const, feeBasisPoints: 1000, feeBase: "GROSS_PAY" as const };
    expect(staffingFee(t, 5, costs)).toEqual({ basePaise: 100000000, feePaise: 10000000, passThroughPaise: 113000000, totalPaise: 123000000 });
  });

  it("rounds a share to the nearest paisa and handles no cost", () => {
    const t = { ...base, model: "MARKUP" as const, feeBasisPoints: 833, feeBase: "GROSS_PAY" as const };
    expect(staffingFee(t, 1, { grossPaise: 1001, employerContributionsPaise: 0 })?.feePaise).toBe(83);
    expect(staffingFee(t, 0, { grossPaise: 0, employerContributionsPaise: 0 })?.totalPaise).toBe(0);
  });

  it("prices no head as zero and refuses a bad head count, negative costs or an unsafe product", () => {
    const perHead = { ...base, model: "PER_HEAD" as const, feePaise: 150000 };
    expect(staffingFee(perHead, 0, costs)?.totalPaise).toBe(0);
    expect(staffingFee(perHead, -1, costs)).toBeNull();
    expect(staffingFee(perHead, 1.5, costs)).toBeNull();
    expect(staffingFee(perHead, Number.NaN, costs)).toBeNull();
    expect(staffingFee(perHead, 2 ** 53, costs)).toBeNull();
    const markup = { ...base, model: "MARKUP" as const, feeBasisPoints: 800, feeBase: "GROSS_PAY" as const };
    expect(staffingFee(markup, 1, { grossPaise: -1, employerContributionsPaise: 0 })).toBeNull();
    expect(staffingFee(markup, 1, { grossPaise: 0, employerContributionsPaise: -1 })).toBeNull();
    expect(staffingFee(markup, 1, { grossPaise: 2 ** 52, employerContributionsPaise: 0 })).toBeNull();
  });

  it("takes zero and the whole base at the edges of the percentage", () => {
    for (const model of ["MARKUP", "COST_PLUS"] as const) {
      const t = { ...base, model, feeBase: "EMPLOYER_COST" as const };
      expect(staffingFee({ ...t, feeBasisPoints: 0 }, 2, costs)?.feePaise).toBe(0);
      expect(staffingFee({ ...t, feeBasisPoints: 10000 }, 2, costs)?.feePaise).toBe(113000000);
      expect(commercialTermsError({ ...t, feeBasisPoints: 0 })).toMatch(/percentage/);
      expect(commercialTermsError({ ...t, feeBasisPoints: 1 })).toBeNull();
      expect(commercialTermsError({ ...t, feeBasisPoints: 10000 })).toBeNull();
      expect(commercialTermsError({ ...t, feeBasisPoints: 10001 })).toMatch(/percentage/);
    }
  });

  it("cannot price a placement model, and a placement quote ignores a staffing model", () => {
    expect(staffingFee({ ...base, feePaise: 1 }, 1, costs)).toBeNull();
    expect(staffingFee({ ...base, model: "MARKUP", feeBasisPoints: 800 }, 1, costs)).toBeNull();
    expect(quoteFee({ ...base, model: "PER_HEAD", feePaise: 150000 }, 90000000)).toBeNull();
  });
});

describe("commercialTermsError for staffing models", () => {
  it("needs a rate above zero for per head and retainer", () => {
    expect(commercialTermsError({ ...base, model: "PER_HEAD" })).toMatch(/per head/);
    expect(commercialTermsError({ ...base, model: "RETAINER", feePaise: 0 })).toMatch(/retainer/);
    expect(commercialTermsError({ ...base, model: "RETAINER", feePaise: 100 })).toBeNull();
  });

  it("needs a percentage and a base for markup and cost-plus", () => {
    const t = { ...base, model: "MARKUP" as const };
    expect(commercialTermsError(t)).toMatch(/percentage/);
    expect(commercialTermsError({ ...t, feeBasisPoints: 10001, feeBase: "GROSS_PAY" })).toMatch(/percentage/);
    expect(commercialTermsError({ ...t, feeBasisPoints: 500 })).toMatch(/taken of/);
    expect(commercialTermsError({ ...t, model: "COST_PLUS", feeBasisPoints: 500, feeBase: "EMPLOYER_COST" })).toBeNull();
  });

  it("rejects a base or a minimum on a model that ignores it", () => {
    expect(commercialTermsError({ ...base, feePaise: 100, feeBase: "GROSS_PAY" })).toMatch(/base/);
    expect(commercialTermsError({ ...base, model: "PER_HEAD", feePaise: 100, minFeePaise: 5 })).toMatch(/minimum/);
  });
});

describe("quoteFeeOnBasis (T-2507)", () => {
  const percent = { ...base, model: "PERCENT_OF_CTC" as const, feeBasisPoints: 1000 };

  it("takes a percentage of the monthly CTC, to the nearest paisa", () => {
    expect(quoteFeeOnBasis(percent, "MONTHLY_CTC", 120000000)?.feePaise).toBe(1000000);
    expect(monthlyCtcPaise(100)).toBe(8);
  });

  it("takes the amount as it is for the annual CTC and the take-home", () => {
    expect(quoteFeeOnBasis(percent, null, 120000000)?.feePaise).toBe(12000000);
    expect(quoteFeeOnBasis(percent, "TAKE_HOME", 6000000)?.feePaise).toBe(600000);
  });

  it("reads slabs by the annual CTC whatever the basis", () => {
    const slab = { ...base, model: "SLAB" as const, slabs: [{ upToCtcPaise: null, flatPaise: null, basisPoints: 1000 }] };
    expect(quoteFeeOnBasis(slab, "MONTHLY_CTC", 120000000)?.feePaise).toBe(12000000);
  });
});
