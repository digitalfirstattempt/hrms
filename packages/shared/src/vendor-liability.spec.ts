import { describe, expect, it } from "vitest";
import {
  canDecideVendorLiability,
  canRecordVendorLiability,
  dropLiabilityRule,
  droppedIncentiveKeptPaise,
  liabilityAmountPaise,
} from "./vendor-liability.js";

describe("liabilityAmountPaise", () => {
  it("is the whole payout for a replacement", () => {
    expect(liabilityAmountPaise("FULL", 100_000, 40, 90)).toBe(100_000);
  });
  it("is the share of the period not served, half up in paise", () => {
    expect(liabilityAmountPaise("PRO_RATA", 100_000, 0, 90)).toBe(100_000);
    expect(liabilityAmountPaise("PRO_RATA", 100_000, 45, 90)).toBe(50_000);
    expect(liabilityAmountPaise("PRO_RATA", 100, 1, 3)).toBe(67);
    expect(liabilityAmountPaise("PRO_RATA", 100, 2, 3)).toBe(33);
  });
  it("is nothing once the period is served and never more than the payout", () => {
    expect(liabilityAmountPaise("PRO_RATA", 100_000, 90, 90)).toBe(0);
    expect(liabilityAmountPaise("PRO_RATA", 100_000, 120, 90)).toBe(0);
    expect(liabilityAmountPaise("PRO_RATA", 5, 0, 7)).toBe(5);
  });
});

describe("liability roles", () => {
  it("Owner and Accounts record, Owner and Manager decide", () => {
    expect(["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"].filter((r) => canRecordVendorLiability(r as never))).toEqual(["BOSS", "ACCOUNTS"]);
    expect(["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"].filter((r) => canDecideVendorLiability(r as never))).toEqual(["BOSS", "MANAGER"]);
  });
});

describe("dropLiabilityRule (T-2367)", () => {
  it("maps the client's drop payout rule to the vendor liability it presets", () => {
    expect(dropLiabilityRule("ZERO")).toBe("FULL");
    expect(dropLiabilityRule("PRO_RATA")).toBe("PRO_RATA");
    expect(dropLiabilityRule("FULL")).toBeNull();
  });
});

describe("droppedIncentiveKeptPaise (T-2367)", () => {
  it("keeps nothing under Zero and everything under Full, whatever the day", () => {
    expect(droppedIncentiveKeptPaise("ZERO", 500_000, 10, 90)).toBe(0);
    expect(droppedIncentiveKeptPaise("ZERO", 500_000, 0, 90)).toBe(0);
    expect(droppedIncentiveKeptPaise("FULL", 500_000, 0, 90)).toBe(500_000);
    expect(droppedIncentiveKeptPaise("FULL", 500_000, 89, 90)).toBe(500_000);
  });

  it("keeps the share served under Pro rata: nothing on the joining day, half at mid period, all at the end", () => {
    expect(droppedIncentiveKeptPaise("PRO_RATA", 500_000, 0, 90)).toBe(0);
    expect(droppedIncentiveKeptPaise("PRO_RATA", 500_000, 45, 90)).toBe(250_000);
    expect(droppedIncentiveKeptPaise("PRO_RATA", 500_000, 89, 90)).toBe(494_444);
    expect(droppedIncentiveKeptPaise("PRO_RATA", 500_000, 90, 90)).toBe(500_000);
    // Past the end nothing is taken off.
    expect(droppedIncentiveKeptPaise("PRO_RATA", 500_000, 120, 90)).toBe(500_000);
  });

  it("rounds the part taken off half up in paise (the vendor formula), so the two parts always add up", () => {
    // 100 paise, day 1 of 3: 66.67 taken off rounds to 67, so 33 is kept.
    expect(droppedIncentiveKeptPaise("PRO_RATA", 100, 1, 3)).toBe(33);
    expect(droppedIncentiveKeptPaise("PRO_RATA", 100, 2, 3)).toBe(67);
    expect(droppedIncentiveKeptPaise("PRO_RATA", 1, 1, 2)).toBe(0);
    expect(droppedIncentiveKeptPaise("PRO_RATA", 0, 10, 90)).toBe(0);
    for (const days of [0, 1, 44, 45, 89, 90]) {
      expect(
        droppedIncentiveKeptPaise("PRO_RATA", 333_333, days, 90) + liabilityAmountPaise("PRO_RATA", 333_333, days, 90),
      ).toBe(333_333);
    }
  });

  it("keeps nothing when the period is zero days (the formula owes the whole amount)", () => {
    expect(droppedIncentiveKeptPaise("PRO_RATA", 500_000, 0, 0)).toBe(0);
  });
});
