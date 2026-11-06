import { describe, expect, it } from "vitest";
import {
  RETENTION_CLASSES,
  RETENTION_DEFAULT_DAYS,
  RETENTION_MAX_DAYS,
  RETENTION_MIN_DAYS,
  canManageRetention,
  isRetentionClass,
  retentionDaysError,
} from "./retention.js";
import { ROLES } from "./roles.js";

describe("retention", () => {
  it("every default sits inside its class's range", () => {
    for (const c of RETENTION_CLASSES) {
      expect(retentionDaysError(c, RETENTION_DEFAULT_DAYS[c])).toBeNull();
    }
  });

  it("refuses days outside the range, fractions and non-numbers, with a sentence", () => {
    expect(retentionDaysError("LOGIN_RECORDS", RETENTION_MIN_DAYS.LOGIN_RECORDS - 1)).toMatch(/whole number of days from 30 to 3650/);
    expect(retentionDaysError("LOGIN_RECORDS", RETENTION_MAX_DAYS + 1)).not.toBeNull();
    expect(retentionDaysError("ENDED_SESSIONS", 7.5)).not.toBeNull();
    expect(retentionDaysError("ENDED_SESSIONS", "30")).not.toBeNull();
    expect(retentionDaysError("ENDED_SESSIONS", 7)).toBeNull();
  });

  it("keeps a webhook delivery at least a week", () => {
    expect(retentionDaysError("WEBHOOK_DELIVERIES", 6)).toMatch(/webhook delivery log for a whole number of days from 7 to 3650/);
    expect(retentionDaysError("WEBHOOK_DELIVERIES", 7)).toBeNull();
  });

  it("keeps an ended vendor draft at least a week", () => {
    expect(retentionDaysError("VENDOR_ONBOARDING_DRAFTS", 6)).toMatch(/ended vendor drafts for a whole number of days from 7 to 3650/);
    expect(retentionDaysError("VENDOR_ONBOARDING_DRAFTS", 7)).toBeNull();
  });

  it("keeps migration import details at least a week", () => {
    expect(retentionDaysError("MIGRATION_OUTCOMES", 6)).toMatch(/data migration imports \(details cleared\) for a whole number of days from 7 to 3650/);
    expect(retentionDaysError("MIGRATION_OUTCOMES", 7)).toBeNull();
  });

  it("only the Owner manages retention", () => {
    expect(ROLES.filter(canManageRetention)).toEqual(["BOSS"]);
  });

  it("knows its classes", () => {
    expect(isRetentionClass("LOGIN_RECORDS")).toBe(true);
    expect(isRetentionClass("CANDIDATES")).toBe(false);
  });
});
