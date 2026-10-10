import { describe, expect, it } from "vitest";
import { ATTENDANCE_STATUS_LABEL, ATTENDANCE_STATUSES, isAttendanceLead, LEAVE_STATUS_LABEL, LEAVE_STATUSES } from "./attendance.js";
import { ROLES } from "./roles.js";

describe("isAttendanceLead", () => {
  it("is the Owner, Managers and TLs only", () => {
    expect(ROLES.filter(isAttendanceLead)).toEqual(["BOSS", "MANAGER", "TL"]);
  });
});

describe("labels", () => {
  it("label every attendance and leave status", () => {
    expect(Object.keys(ATTENDANCE_STATUS_LABEL)).toEqual([...ATTENDANCE_STATUSES]);
    expect(Object.keys(LEAVE_STATUS_LABEL)).toEqual([...LEAVE_STATUSES]);
  });
});
