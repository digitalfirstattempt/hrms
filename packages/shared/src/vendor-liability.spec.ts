import { describe, expect, it } from "vitest";
import { canDecideVendorLiability, canRecordVendorLiability, liabilityAmountPaise } from "./vendor-liability.js";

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
