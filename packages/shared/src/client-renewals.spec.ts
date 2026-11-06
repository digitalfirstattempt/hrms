import { describe, expect, it } from "vitest";
import type { CommercialTerms } from "./client-commercial.js";
import { escalateTerms, escalationError } from "./client-renewals.js";

const base: CommercialTerms = {
  model: "FLAT",
  feePaise: null,
  feeBasisPoints: null,
  minFeePaise: null,
  feeBase: null,
  slabs: [],
  milestones: [],
};

describe("escalateTerms", () => {
  it("raises a flat fee and its minimum by the share and rounds to the paise", () => {
    const next = escalateTerms({ ...base, feePaise: 833_333, minFeePaise: 100_001 }, 500);
    expect(next.feePaise).toBe(875_000);
    expect(next.minFeePaise).toBe(105_001);
  });

  it("raises a rate and slab fees, keeps CTC thresholds and null fields", () => {
    const terms: CommercialTerms = {
      ...base,
      model: "SLAB",
      slabs: [
        { upToCtcPaise: 100_000_000, flatPaise: 500_000, basisPoints: null },
        { upToCtcPaise: null, flatPaise: null, basisPoints: 800 },
      ],
    };
    const next = escalateTerms(terms, 1000);
    expect(next.slabs[0]).toEqual({ upToCtcPaise: 100_000_000, flatPaise: 550_000, basisPoints: null });
    expect(next.slabs[1]).toEqual({ upToCtcPaise: null, flatPaise: null, basisPoints: 880 });
    expect(next.feePaise).toBeNull();
  });

  it("does not touch milestone shares", () => {
    const terms: CommercialTerms = {
      ...base,
      model: "MILESTONE",
      feePaise: 1_000_000,
      milestones: [{ label: "On joining", afterDays: 0, shareBasisPoints: 10_000 }],
    };
    const next = escalateTerms(terms, 500);
    expect(next.feePaise).toBe(1_050_000);
    expect(next.milestones).toEqual(terms.milestones);
  });
});

describe("escalationError", () => {
  it("refuses a rise that changes nothing", () => {
    expect(escalationError({ ...base, feePaise: 10 }, 1)).toMatch(/does not change/);
  });
  it("accepts a rise that changes the fee", () => {
    expect(escalationError({ ...base, feePaise: 1_000_000 }, 500)).toBeNull();
  });
});
