import { describe, expect, it } from "vitest";
import { notificationHref } from "./notification-href";

describe("notificationHref", () => {
  it("opens a reward notice on the reward's month", () => {
    expect(notificationHref({ kind: "REWARD_GIVEN", month: "2026-08" })).toBe("/performance?tab=rewards&month=2026-08");
  });

  it("opens the rewards tab on this month when the notice has no month", () => {
    expect(notificationHref({ kind: "REWARD_GIVEN", month: null })).toBe("/performance?tab=rewards");
  });

  it("opens an approved incentive on the Incentives page", () => {
    expect(notificationHref({ kind: "INCENTIVE_APPROVED", month: "2026-08" })).toBe("/incentives");
  });

  it("opens a payslip notice on My payslips", () => {
    expect(notificationHref({ kind: "PAYSLIP_READY", month: "2026-08" })).toBe("/my-payslips");
  });

  it("ignores the month on other kinds", () => {
    expect(notificationHref({ kind: "TASK_ASSIGNED", month: "2026-08" })).toBe("/tasks");
  });
});
