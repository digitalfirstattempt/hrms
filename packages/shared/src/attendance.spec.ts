import { describe, expect, it } from "vitest";
import {
  ATTENDANCE_STATUS_LABEL,
  ATTENDANCE_STATUSES,
  canManageLeavePolicy,
  isAttendanceLead,
  LEAVE_POLICY_ROLES,
  LEAVE_STATUS_LABEL,
  LEAVE_STATUSES,
} from "./attendance.js";
import { ROLES } from "./roles.js";

describe("isAttendanceLead", () => {
  it("is the Owner, Managers and TLs only", () => {
    expect(ROLES.filter(isAttendanceLead)).toEqual(["BOSS", "MANAGER", "TL"]);
  });
});

describe("canManageLeavePolicy", () => {
  it("is the Owner only", () => {
    expect(ROLES.filter(canManageLeavePolicy)).toEqual([...LEAVE_POLICY_ROLES]);
  });
});

describe("labels", () => {
  it("label every attendance and leave status", () => {
    expect(Object.keys(ATTENDANCE_STATUS_LABEL)).toEqual([...ATTENDANCE_STATUSES]);
    expect(Object.keys(LEAVE_STATUS_LABEL)).toEqual([...LEAVE_STATUSES]);
  });
});

describe("canManageLeavePolicy", () => {
  it("allows only BOSS to manage leave policy", () => {
    expect(canManageLeavePolicy("BOSS")).toBe(true);
    expect(canManageLeavePolicy("MANAGER")).toBe(false);
    expect(canManageLeavePolicy("TL")).toBe(false);
    expect(canManageLeavePolicy("RECRUITER")).toBe(false);
    expect(canManageLeavePolicy("ACCOUNTS")).toBe(false);
  });
});
