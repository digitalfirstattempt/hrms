import { describe, expect, it } from "vitest";
import { ROLES } from "./roles.js";
import {
  SCHEDULE_FREQUENCIES,
  SCHEDULE_FREQUENCY_LABEL,
  SCHEDULE_MONTH_DAY_MAX,
  SCHEDULE_ROLES,
  SCHEDULE_RUN_STATUSES,
  SCHEDULE_RUN_STATUS_LABEL,
  SCHEDULE_WEEKDAYS,
  SCHEDULE_WEEKDAY_LABEL,
  SCHEDULE_WINDOW_LABEL,
  canManageSchedules,
} from "./scheduled-reports.js";

describe("canManageSchedules", () => {
  it("is the Owner and Managers only", () => {
    expect(ROLES.filter(canManageSchedules)).toEqual(["BOSS", "MANAGER"]);
    expect([...SCHEDULE_ROLES]).toEqual(["BOSS", "MANAGER"]);
  });
});

describe("labels", () => {
  it("name every frequency, weekday and run status", () => {
    for (const f of SCHEDULE_FREQUENCIES) {
      expect(SCHEDULE_FREQUENCY_LABEL[f]).toBeTruthy();
      expect(SCHEDULE_WINDOW_LABEL[f]).toBeTruthy();
    }
    for (const d of SCHEDULE_WEEKDAYS) expect(SCHEDULE_WEEKDAY_LABEL[d]).toBeTruthy();
    for (const s of SCHEDULE_RUN_STATUSES) expect(SCHEDULE_RUN_STATUS_LABEL[s]).toBeTruthy();
  });

  it("keeps the last day of a month everyone has", () => {
    expect(SCHEDULE_MONTH_DAY_MAX).toBe(28);
  });
});
