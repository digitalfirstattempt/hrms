import { describe, expect, it } from "vitest";
import { describeIncentive, incentiveDueText } from "./incentive-text";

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

describe("incentiveDueText (T-2563)", () => {
  it.each([
    ["EXPECTED", "Once the client pays", "By terms: 3 Dec 2026"],
    ["HELD", "On hold", "By terms: 3 Dec 2026"],
    ["DUE", "3 Dec 2026", null],
    ["OVERDUE", "3 Dec 2026", null],
    ["RECEIVED", "3 Dec 2026", null],
    [null, "3 Dec 2026", null],
  ] as const)("%s reads %s", (payoutBucket, due, terms) => {
    expect(incentiveDueText({ payoutBucket, dueOn: "2026-12-03" })).toEqual({ due, terms });
  });
});
