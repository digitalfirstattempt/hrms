import { describe, expect, it } from "vitest";
import { kpiCards } from "./vendor-dashboard";

const counts = { total: 12, selected: 4, joined: 3 };
const totals = { dueCount: 2, duePaise: 5_000_050, paidCount: 1, paidPaise: 2_500_000, nextDueOn: "2026-12-03" };
const byKey = (cards: ReturnType<typeof kpiCards>) => Object.fromEntries(cards.map((card) => [card.key, card]));

describe("kpiCards (T-2375, spec PT-15)", () => {
  it("gives the main login five cards in order, with the API's numbers", () => {
    const cards = kpiCards(counts, totals, true);
    expect(cards.map((card) => card.label)).toEqual(["Submissions", "Selected", "Joined", "Payouts due", "Payouts paid"]);
    expect(cards.map((card) => card.value)).toEqual(["12", "4", "3", "₹50,000.50", "₹25,000"]);
    expect(cards.map((card) => card.hint)).toEqual([undefined, undefined, undefined, "2 payouts", "1 payout"]);
  });

  it("links each card to the page that lists what it counts", () => {
    const cards = byKey(kpiCards(counts, totals, true));
    expect(cards.submissions?.href).toBe("/vendor/submissions");
    expect(cards.selected?.href).toBe("/vendor/submissions");
    expect(cards.joined?.href).toBe("/vendor/submissions");
    expect(cards["payouts-due"]?.href).toBe("/vendor/payouts");
    expect(cards["payouts-paid"]?.href).toBe("/vendor/payouts");
  });

  it("gives a recruiter seat no payout card, whatever totals are passed", () => {
    expect(kpiCards(counts, totals, false).map((card) => card.key)).toEqual(["submissions", "selected", "joined"]);
    expect(kpiCards(counts, undefined, false).map((card) => card.value)).toEqual(["12", "4", "3"]);
  });

  it("says what will appear on every card that is zero", () => {
    const cards = kpiCards({ total: 0, selected: 0, joined: 0 }, { dueCount: 0, duePaise: 0, paidCount: 0, paidPaise: 0, nextDueOn: null }, true);
    expect(cards.map((card) => card.value)).toEqual(["0", "0", "0", "₹0", "₹0"]);
    expect(cards.map((card) => card.hint)).toEqual([
      "Candidates you submit are counted here.",
      "Candidates a client selects are counted here.",
      "Candidates who join are counted here.",
      "Nothing is due yet.",
      "Payments made to you show here.",
    ]);
  });

  it("keeps the empty line off a card with a number", () => {
    const cards = kpiCards({ total: 1, selected: 0, joined: 0 }, totals, true);
    expect(cards[0]?.hint).toBeUndefined();
    expect(cards[1]?.hint).toBe("Candidates a client selects are counted here.");
  });

  it("counts a part payment on a payout that is not paid yet as money, not as empty", () => {
    const cards = byKey(kpiCards(counts, { ...totals, paidCount: 0, paidPaise: 100_000 }, true));
    expect(cards["payouts-paid"]).toMatchObject({ value: "₹1,000", hint: undefined });
  });

  it("shows no value and no hint while the numbers load (the card's skeleton)", () => {
    const cards = kpiCards(undefined, undefined, true);
    expect(cards).toHaveLength(5);
    expect(cards.every((card) => card.value === undefined && card.hint === undefined)).toBe(true);
  });

  it("loads the two sources on their own", () => {
    const cards = byKey(kpiCards(counts, undefined, true));
    expect(cards.submissions?.value).toBe("12");
    expect(cards["payouts-due"]?.value).toBeUndefined();
  });
});
