import { describe, expect, it } from "vitest";
import {
  clientFeeNote,
  fieldsOfTerm,
  marginNote,
  payoutTermChangeText,
  payoutTermSummary,
  payoutTermText,
  sameTermConfirmText,
  sameTermTargets,
  termBodyOfFields,
} from "./payout-term-form";

describe("payout term form", () => {
  it("turns a flat amount in rupees into paise", () => {
    expect(termBodyOfFields({ kind: "FLAT_PER_JOINING", amount: "5,000", percent: "", slabs: "" })).toEqual({
      body: { kind: "FLAT_PER_JOINING", amountPaise: 500000, basisPoints: null, slabs: null },
    });
  });
  it("turns a percent into basis points", () => {
    expect(termBodyOfFields({ kind: "PERCENT_OF_REVENUE", amount: "", percent: "8.33", slabs: "" })).toEqual({
      body: { kind: "PERCENT_OF_REVENUE", amountPaise: null, basisPoints: 833, slabs: null },
    });
  });
  it("reads slab lines and refuses a bad line", () => {
    const ok = termBodyOfFields({ kind: "CLOSURE_SLAB", amount: "", percent: "", slabs: "1 4000\n3 8000" });
    expect(ok).toMatchObject({ body: { slabs: [{ fromJoinings: 1, amountPaise: 400000 }, { fromJoinings: 3, amountPaise: 800000 }] } });
    expect(termBodyOfFields({ kind: "CLOSURE_SLAB", amount: "", percent: "", slabs: "three 8000" })).toHaveProperty("error");
  });
  it("refuses an empty amount or percent with the shared sentence", () => {
    expect(termBodyOfFields({ kind: "FLAT_PER_JOINING", amount: "", percent: "", slabs: "" })).toEqual({ error: "Enter the amount per joining." });
    expect(termBodyOfFields({ kind: "PERCENT_OF_REVENUE", amount: "", percent: "", slabs: "" })).toHaveProperty("error");
    expect(termBodyOfFields({ kind: "FLAT_PER_JOINING", amount: "12.345", percent: "", slabs: "" })).toHaveProperty("error");
  });
  it("round-trips a saved term and words it", () => {
    const t = { kind: "CLOSURE_SLAB" as const, amountPaise: null, basisPoints: null, slabs: [{ fromJoinings: 2, amountPaise: 600000 }] };
    expect(fieldsOfTerm(t).slabs).toBe("2 6000");
    expect(payoutTermSummary(t)).toContain("2+ joinings");
    expect(payoutTermSummary({ kind: "PERCENT_OF_REVENUE", amountPaise: null, basisPoints: 500, slabs: null })).toBe("5% of revenue received");
  });
});

describe("marginNote (T-2431, CH-04)", () => {
  it("prints the API's maximum payout and margin with no warning when the margin is positive", () => {
    expect(marginNote({ clientFeePaise: 4_998_000, maxPayoutPaise: 1_000_000, marginPaise: 3_998_000, negativeMargin: false })).toEqual({
      text: "Most it pays per joining: ₹10,000. Margin: ₹39,980.",
      warning: null,
    });
  });
  it("warns, with the amount over the fee, when the margin is negative", () => {
    expect(marginNote({ clientFeePaise: 4_998_000, maxPayoutPaise: 7_200_000, marginPaise: -2_202_000, negativeMargin: true })).toEqual({
      text: "Most it pays per joining: ₹72,000. Margin: -₹22,020.",
      warning: "This payout can be ₹22,020 more than the client fee for one joining.",
    });
  });
  it("a zero margin is no warning", () => {
    expect(marginNote({ clientFeePaise: 100, maxPayoutPaise: 100, marginPaise: 0, negativeMargin: false })?.warning).toBeNull();
  });
  it("shows nothing without a margin", () => {
    expect(marginNote(null)).toBeNull();
  });
});

describe("clientFeeNote (T-2431, CH-04)", () => {
  it("names the client fee for one joining", () => {
    expect(clientFeeNote({ clientFeePaise: 4_998_000, reason: null })).toBe("Client fee for one joining: ₹49,980.");
    expect(clientFeeNote({ clientFeePaise: 0, reason: null })).toBe("Client fee for one joining: ₹0.");
  });
  it("says why there is no warning when the fee cannot be worked out", () => {
    expect(clientFeeNote({ clientFeePaise: null, reason: "Add a salary maximum to this job." })).toBe("No margin is shown. Add a salary maximum to this job.");
    expect(clientFeeNote({ clientFeePaise: null, reason: null })).toBe("No margin is shown.");
  });
  it("shows nothing for a reader the API sent no fee to", () => {
    expect(clientFeeNote(null)).toBeNull();
  });
});

describe("payout term history and set for all", () => {
  const flat = { kind: "FLAT_PER_JOINING" as const, amountPaise: 500000, basisPoints: null, slabs: null };
  const percent = { kind: "PERCENT_OF_REVENUE" as const, amountPaise: null, basisPoints: 833, slabs: null };
  const slab = {
    kind: "CLOSURE_SLAB" as const,
    amountPaise: null,
    basisPoints: null,
    slabs: [
      { fromJoinings: 1, amountPaise: 400000 },
      { fromJoinings: 3, amountPaise: 800000 },
    ],
  };

  it("words a term with its kind in rupees, percent or tiers", () => {
    expect(payoutTermText(flat)).toMatch(/^Flat.*5,000.*per joining$/);
    expect(payoutTermText(percent)).toContain("8.33% of revenue received");
    expect(payoutTermText(slab)).toContain("1+ joinings");
    expect(payoutTermText(slab)).toContain("3+ joinings");
  });

  it("says a first set, a change and a clear", () => {
    expect(payoutTermChangeText({ from: null, to: flat })).toMatch(/^Set to Flat/);
    expect(payoutTermChangeText({ from: flat, to: percent })).toMatch(/5,000.* → .*8\.33%/);
    expect(payoutTermChangeText({ from: slab, to: null })).toMatch(/^Cleared \(was .*1\+ joinings/);
    expect(payoutTermChangeText({ from: null, to: null })).toBe("No term");
  });

  it("offers only the groups the job has people in", () => {
    expect(sameTermTargets(0, 0)).toEqual([]);
    expect(sameTermTargets(2, 0).map((t) => t.value)).toEqual(["RECRUITERS"]);
    expect(sameTermTargets(0, 1).map((t) => t.value)).toEqual(["VENDORS"]);
    expect(sameTermTargets(1, 2)).toEqual([
      { value: "RECRUITERS", label: "All recruiters (1)" },
      { value: "VENDORS", label: "All vendors (2)" },
      { value: "ALL", label: "All recruiters and vendors (3)" },
    ]);
  });

  it("the confirm sentence names who and says their terms are replaced", () => {
    expect(sameTermConfirmText("RECRUITERS", 1, 5, flat)).toMatch(/^1 recruiter will be paid Flat/);
    expect(sameTermConfirmText("VENDORS", 1, 2, percent)).toMatch(/^2 vendors will be paid .*8\.33%/);
    expect(sameTermConfirmText("ALL", 2, 1, flat)).toMatch(/^2 recruiters and 1 vendor will be paid/);
    expect(sameTermConfirmText("ALL", 2, 1, flat)).toContain("is replaced");
  });
});
