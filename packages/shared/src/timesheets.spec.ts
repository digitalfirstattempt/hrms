import { describe, expect, it } from "vitest";
import { ROLES } from "./roles.js";
import {
  TIMESHEET_DAY_STATUSES,
  TIMESHEET_DAY_STATUS_LABEL,
  TIMESHEET_STATUSES,
  TIMESHEET_STATUS_LABEL,
  canReadTimesheets,
  canWriteTimesheets,
} from "./timesheets.js";

describe("timesheet access (D-310)", () => {
  it("lets the Owner, Managers and Accounts read; TL and Recruiter not", () => {
    expect(ROLES.filter(canReadTimesheets)).toEqual(["BOSS", "MANAGER", "ACCOUNTS"]);
  });

  it("lets only the Owner and Managers write", () => {
    expect(ROLES.filter(canWriteTimesheets)).toEqual(["BOSS", "MANAGER"]);
  });

  it("labels every status", () => {
    for (const status of TIMESHEET_STATUSES) expect(TIMESHEET_STATUS_LABEL[status]).not.toBe("");
    for (const status of TIMESHEET_DAY_STATUSES) expect(TIMESHEET_DAY_STATUS_LABEL[status]).not.toBe("");
  });
});
