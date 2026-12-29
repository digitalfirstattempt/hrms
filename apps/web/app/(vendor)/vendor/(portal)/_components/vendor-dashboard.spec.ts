import { describe, expect, it } from "vitest";
import { kpiCards } from "./vendor-dashboard";

const counts = { total: 12, selected: 4, joined: 3 };
const totals = { dueCount: 2, duePaise: 5_000_050, paidCount: 1, paidPaise: 2_500_000, nextDueOn: "2026-12-03" };
const earnings = { expectedPaise: 1_500_000, receivedPaise: 0, duePaise: 5_000_000, overduePaise: 50, heldPaise: 0, adjustedPaise: 0, asOf: "2026-12-13" };
const noEarnings = { ...earnings, expectedPaise: 0, duePaise: 0, overduePaise: 0 };
const byKey = (cards: ReturnType<typeof kpiCards>) => Object.fromEntries(cards.map((card) => [card.key, card]));

describe("kpiCards (T-2375, spec PT-15)", () => {
  it("puts This month: n on the three pipeline cards, zero too, and never on money or an all-zero card (T-2375d)", () => {
    const month = { submissions: 2, selected: 0, joined: 1 };
    expect(kpiCards(counts, totals, earnings, true, month).map((card) => card.hint)).toEqual(["This month: 2", "This month: 0", "This month: 1", "₹15,000 more expected later", "1 payout paid in full"]);
    const empty = kpiCards({ total: 0, selected: 0, joined: 0 }, undefined, undefined, false, { submissions: 0, selected: 0, joined: 0 });
    expect(empty[0]?.hint).toBe("Candidates you submit are counted here.");
    // The counts still load: no line under a skeleton.
    expect(kpiCards(undefined, undefined, undefined, false, month).every((card) => card.hint === undefined)).toBe(true);
  });

  it("gives the main login five cards in order, with the API's numbers", () => {
    const cards = kpiCards(counts, totals, earnings, true);
    expect(cards.map((card) => card.label)).toEqual(["Submissions", "Selected or joined now", "Joined now", "Payouts due", "Payouts paid"]);
    expect(cards.map((card) => card.value)).toEqual(["12", "4", "3", "₹50,000.50", "₹25,000"]);
    expect(cards.map((card) => card.hint)).toEqual(["All you added, put forward or not", undefined, undefined, "₹15,000 more expected later", "1 payout paid in full"]);
  });

  it("links each card to the page that lists what it counts", () => {
    const cards = byKey(kpiCards(counts, totals, earnings, true));
    expect(cards.submissions?.href).toBe("/vendor/submissions");
    expect(cards.selected?.href).toBe("/vendor/lineups?stage=SELECTED_OR_JOINED");
    expect(cards.joined?.href).toBe("/vendor/lineups?stage=JOINED");
    expect(cards["payouts-due"]?.href).toBe("/vendor/payouts");
    expect(cards["payouts-paid"]?.href).toBe("/vendor/payouts");
  });

  it("gives a recruiter seat no payout card, whatever totals are passed", () => {
    expect(kpiCards(counts, totals, earnings, false).map((card) => card.key)).toEqual(["submissions", "selected", "joined"]);
    expect(kpiCards(counts, undefined, undefined, false).map((card) => card.value)).toEqual(["12", "4", "3"]);
  });

  it("says what will appear on every card that is zero", () => {
    const cards = kpiCards({ total: 0, selected: 0, joined: 0 }, { dueCount: 0, duePaise: 0, paidCount: 0, paidPaise: 0, nextDueOn: null }, noEarnings, true);
    expect(cards.map((card) => card.value)).toEqual(["0", "0", "0", "₹0", "₹0"]);
    expect(cards.map((card) => card.hint)).toEqual([
      "Candidates you submit are counted here.",
      "Candidates a client selects are counted here.",
      "Candidates who join are counted here.",
      "Nothing is due yet.",
      "Payments made to you show here.",
    ]);
  });

  it("does not call money the client has not released due (T-2507)", () => {
    const cards = byKey(kpiCards(counts, totals, { ...noEarnings, expectedPaise: 1_500_000 }, true));
    expect(cards["payouts-due"]).toMatchObject({ value: "₹0", hint: "₹15,000 more expected later" });
  });

  it("keeps the empty line off a card with a number", () => {
    const cards = kpiCards({ total: 1, selected: 0, joined: 0 }, totals, earnings, true);
    expect(cards[0]?.hint).toBe("All you added, put forward or not");
    expect(cards[1]?.hint).toBe("Candidates a client selects are counted here.");
  });

  it("counts a part payment on a payout that is not paid yet as money, not as empty", () => {
    const cards = byKey(kpiCards(counts, { ...totals, paidCount: 0, paidPaise: 100_000 }, earnings, true));
    expect(cards["payouts-paid"]).toMatchObject({ value: "₹1,000", hint: undefined });
  });

  it("shows no value and no hint while the numbers load (the card's skeleton)", () => {
    const cards = kpiCards(undefined, undefined, undefined, true);
    expect(cards).toHaveLength(5);
    expect(cards.every((card) => card.value === undefined && card.hint === undefined)).toBe(true);
  });

  it("loads the two sources on their own", () => {
    const cards = byKey(kpiCards(counts, undefined, undefined, true));
    expect(cards.submissions?.value).toBe("12");
    expect(cards["payouts-due"]?.value).toBeUndefined();
  });
});
