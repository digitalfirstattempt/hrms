import { describe, expect, it } from "vitest";
import { describeIncentive, describeRule } from "./format";

describe("describeRule", () => {
  it("names a flat amount, a share and the slab tiers", () => {
    expect(describeRule({ kind: "PER_JOINING", amountPaise: 500_000, basisPoints: null, slabs: [] })).toBe("₹5,000 per joining");
    expect(describeRule({ kind: "PERCENT_OF_FEE", amountPaise: null, basisPoints: 1250, slabs: [] })).toBe("12.5% of the fee");
    expect(describeRule({ kind: "PERCENT_OF_FEE", amountPaise: null, basisPoints: 1250, slabs: [], onReceipts: true })).toBe("12.5% of the fee received");
    expect(
      describeRule({
        kind: "SLAB",
        amountPaise: null,
        basisPoints: null,
        slabs: [
          { fromJoinings: 3, amountPaise: 150_000 },
          { fromJoinings: 5, amountPaise: 200_000 },
        ],
      }),
    ).toBe("3+ joinings a month: ₹1,500 each · 5+: ₹2,000 each");
  });
});

describe("describeIncentive", () => {
  it("shows how each kind was worked out", () => {
    expect(describeIncentive({ kind: "PER_JOINING", basisPoints: null, ratePaise: 500_000, feePaise: null, joiningCount: null })).toBe("₹5,000 per joining");
    expect(describeIncentive({ kind: "SLAB", basisPoints: null, ratePaise: 200_000, feePaise: null, joiningCount: 4, topUpSeq: 0 })).toBe("4 joinings × ₹2,000");
    expect(describeIncentive({ kind: "SLAB", basisPoints: null, ratePaise: 200_000, feePaise: null, joiningCount: 4, topUpSeq: 1 })).toBe("Top-up to 4 joinings × ₹2,000");
    expect(describeIncentive({ kind: "PER_JOINING", basisPoints: null, ratePaise: 200_000, feePaise: null, joiningCount: null, topUpSeq: 2 })).toBe("Top-up to ₹2,000 per joining");
    expect(describeIncentive({ kind: "PERCENT_OF_FEE", basisPoints: 1000, ratePaise: null, feePaise: 5_000_000, joiningCount: null })).toBe("10% of ₹50,000");
    expect(describeIncentive({ kind: "PERCENT_OF_FEE", basisPoints: 1000, ratePaise: null, feePaise: null, joiningCount: null })).toBe("10% of the fee");
    expect(describeIncentive({ kind: "SLAB", basisPoints: null, ratePaise: 150_000, feePaise: null, joiningCount: 3 })).toBe("3 joinings × ₹1,500");
  });
});
