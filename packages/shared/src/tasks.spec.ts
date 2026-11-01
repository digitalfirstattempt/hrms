import { describe, expect, it } from "vitest";
import { MUTABLE_NOTIFICATION_KINDS, NOTIFICATION_KINDS, isRequiredNotificationKind, requiredNotificationReason } from "./tasks.js";

describe("notification kinds a person may mute (D-124)", () => {
  it("keeps approvals and decisions on", () => {
    expect(NOTIFICATION_KINDS.filter(isRequiredNotificationKind)).toEqual(["LEAVE_ASKED", "LEAVE_DECIDED", "REWARD_GIVEN", "INCENTIVE_APPROVED", "STAGE_CHANGE_ASKED", "STAGE_CHANGE_DECIDED"]);
  });

  it("splits every kind into required or mutable, never both", () => {
    const required = NOTIFICATION_KINDS.filter(isRequiredNotificationKind);
    expect([...required, ...MUTABLE_NOTIFICATION_KINDS].sort()).toEqual([...NOTIFICATION_KINDS].sort());
    expect(MUTABLE_NOTIFICATION_KINDS).toContain("MEETING_INVITED");
  });

  it("gives every required kind a reason", () => {
    for (const kind of NOTIFICATION_KINDS.filter(isRequiredNotificationKind)) expect(requiredNotificationReason(kind)).toMatch(/\S/);
    expect(requiredNotificationReason("MEETING_INVITED")).toBeNull();
  });
});
