import { describe, expect, it } from "vitest";
import {
  canScheduleJoining,
  canSeeAllJoiningPayouts,
  JOINING_DOCUMENT_LABEL,
  JOINING_DOCUMENT_STATUS_LABEL,
  JOINING_DOCUMENT_STATUSES,
  JOINING_DOCUMENT_TYPES,
  JOINING_OUTCOME_STATUSES,
  JOINING_PAYOUT_ALL_ROLES,
  JOINING_READ_ROLES,
  JOINING_STATUS_LABEL,
  JOINING_STATUSES,
  JOINING_WRITE_ROLES,
  joiningStatusOf,
} from "./joinings.js";
import { ROLES } from "./roles.js";

describe("joining roles", () => {
  it("lets the Owner, Managers and TLs schedule a joining", () => {
    expect(ROLES.filter(canScheduleJoining)).toEqual(["BOSS", "MANAGER", "TL"]);
    expect([...JOINING_WRITE_ROLES]).toEqual(["BOSS", "MANAGER", "TL"]);
  });

  it("lets Accounts read joinings but not schedule them", () => {
    expect([...JOINING_READ_ROLES]).toEqual(["BOSS", "MANAGER", "TL", "ACCOUNTS"]);
    expect(canScheduleJoining("ACCOUNTS")).toBe(false);
  });
});

describe("joining payouts (T-2366)", () => {
  it("shows all three payouts to the Owner, Managers and Accounts only", () => {
    expect(ROLES.filter(canSeeAllJoiningPayouts)).toEqual(["BOSS", "MANAGER", "ACCOUNTS"]);
    expect([...JOINING_PAYOUT_ALL_ROLES]).toEqual(["BOSS", "MANAGER", "ACCOUNTS"]);
  });

  it("keeps the fee and vendor payout from a TL and a Recruiter", () => {
    expect(canSeeAllJoiningPayouts("TL")).toBe(false);
    expect(canSeeAllJoiningPayouts("RECRUITER")).toBe(false);
  });
});

describe("joining documents", () => {
  it("has a label for every document and status, and no repeats", () => {
    expect(Object.keys(JOINING_DOCUMENT_LABEL)).toEqual([...JOINING_DOCUMENT_TYPES]);
    expect(Object.keys(JOINING_DOCUMENT_STATUS_LABEL)).toEqual([...JOINING_DOCUMENT_STATUSES]);
    expect(new Set(JOINING_DOCUMENT_TYPES).size).toBe(JOINING_DOCUMENT_TYPES.length);
  });

  it("starts from Pending so an untouched document reads as pending", () => {
    expect(JOINING_DOCUMENT_STATUSES[0]).toBe("PENDING");
  });
});

describe("joining status (T-2061)", () => {
  it("has a label for every status", () => {
    expect(Object.keys(JOINING_STATUS_LABEL)).toEqual([...JOINING_STATUSES]);
  });

  it("reads the status from the stage, the active date and whether the candidate ever joined", () => {
    expect(joiningStatusOf("SELECTED", null, false)).toBe("SCHEDULED");
    expect(joiningStatusOf("JOINED", null, true)).toBe("JOINED");
    expect(joiningStatusOf("JOINED", "2026-11-10", true)).toBe("ACTIVE");
    expect(joiningStatusOf("DROPPED", "2026-11-10", true)).toBe("DROPPED");
    // T-2157 (FLOW-037): a drop before Joined was ever confirmed is Not joined.
    expect(joiningStatusOf("DROPPED", null, false)).toBe("NOT_JOINED");
  });

  it("words the follow-up states the way the onboarding person reads them (T-2157)", () => {
    expect(JOINING_STATUS_LABEL.SCHEDULED).toBe("Pending");
    expect(JOINING_STATUS_LABEL.JOINED).toBe("Joined confirmed");
    expect(JOINING_STATUS_LABEL.NOT_JOINED).toBe("Not joined");
    expect([...JOINING_OUTCOME_STATUSES]).toEqual(["SCHEDULED", "JOINED", "NOT_JOINED"]);
  });
});
