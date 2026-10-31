import { describe, expect, it } from "vitest";
import {
  canScheduleJoining,
  JOINING_DOCUMENT_LABEL,
  JOINING_DOCUMENT_STATUS_LABEL,
  JOINING_DOCUMENT_STATUSES,
  JOINING_DOCUMENT_TYPES,
  JOINING_READ_ROLES,
  JOINING_WRITE_ROLES,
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
