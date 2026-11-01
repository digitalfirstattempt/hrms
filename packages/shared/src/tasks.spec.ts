import { describe, expect, it } from "vitest";
import { MUTABLE_NOTIFICATION_KINDS, NOTIFICATION_KINDS, NOTIFICATION_KIND_LABEL, isRequiredNotificationKind, notificationKindHref, requiredNotificationReason } from "./tasks.js";

describe("notification kinds a person may mute (D-124)", () => {
  it("keeps approvals and decisions on", () => {
    expect(NOTIFICATION_KINDS.filter(isRequiredNotificationKind)).toEqual(["LEAVE_ASKED", "LEAVE_DECIDED", "REWARD_GIVEN", "INCENTIVE_APPROVED", "EXPENSE_ASKED", "EXPENSE_DECIDED", "POLICY_PUBLISHED"]);
|||||||
    expect(NOTIFICATION_KINDS.filter(isRequiredNotificationKind)).toEqual(["LEAVE_ASKED", "LEAVE_DECIDED", "REWARD_GIVEN", "INCENTIVE_APPROVED"]);
    expect(NOTIFICATION_KINDS.filter(isRequiredNotificationKind)).toEqual(["LEAVE_ASKED", "LEAVE_DECIDED", "REWARD_GIVEN", "INCENTIVE_APPROVED", "STAGE_CHANGE_ASKED", "STAGE_CHANGE_DECIDED"]);
  });

  it("splits every kind into required or mutable, never both", () => {
    const required = NOTIFICATION_KINDS.filter(isRequiredNotificationKind);
    expect([...required, ...MUTABLE_NOTIFICATION_KINDS].sort()).toEqual([...NOTIFICATION_KINDS].sort());
    expect(MUTABLE_NOTIFICATION_KINDS).toContain("MEETING_INVITED");
    expect(MUTABLE_NOTIFICATION_KINDS).toContain("PAYSLIP_READY");
    expect(MUTABLE_NOTIFICATION_KINDS).toContain("ANNOUNCEMENT_POSTED");
  });

  it("gives every required kind a reason", () => {
    for (const kind of NOTIFICATION_KINDS.filter(isRequiredNotificationKind)) expect(requiredNotificationReason(kind)).toMatch(/\S/);
    expect(requiredNotificationReason("MEETING_INVITED")).toBeNull();
  });
});

describe("notification kind definitions (T-804)", () => {
  it("gives every kind a label and an app page to open", () => {
    for (const kind of NOTIFICATION_KINDS) {
      expect(NOTIFICATION_KIND_LABEL[kind]).toMatch(/\S/);
      expect(notificationKindHref(kind)).toMatch(/^\/[a-z-]+/);
    }
  });

  it("opens a payslip notice on My payslips", () => {
    expect(notificationKindHref("PAYSLIP_READY")).toBe("/my-payslips");
  });
});
