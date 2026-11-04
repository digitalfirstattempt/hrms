import { describe, expect, it } from "vitest";
import { commercialTermsError, quoteFee, type CommercialTerms } from "./client-commercial.js";

const base: CommercialTerms = {
  model: "FLAT",
  feePaise: null,
  feeBasisPoints: null,
  minFeePaise: null,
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

  it("needs milestones to total 100%", () => {
    const t = { ...base, model: "MILESTONE" as const, feePaise: 1 };
    const m = (bp: number) => ({ label: "x", afterDays: 0, shareBasisPoints: bp });
    expect(commercialTermsError({ ...t, milestones: [m(5000), m(5000)] })).toBeNull();
    expect(commercialTermsError({ ...t, milestones: [m(5000)] })).toMatch(/100%/);
  });
});
