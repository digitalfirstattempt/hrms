import { describe, expect, it } from "vitest";
import { MUTABLE_NOTIFICATION_KINDS, NOTIFICATION_KINDS, NOTIFICATION_KIND_LABEL, isRequiredNotificationKind, notificationKindHref, requiredNotificationReason } from "./tasks.js";

describe("notification kinds a person may mute (D-124)", () => {
  it("keeps approvals and decisions on", () => {
    expect(NOTIFICATION_KINDS.filter(isRequiredNotificationKind)).toEqual(["LEAVE_ASKED", "LEAVE_DECIDED", "REWARD_GIVEN", "INCENTIVE_APPROVED", "EXPENSE_ASKED", "EXPENSE_DECIDED", "POLICY_PUBLISHED", "STAGE_CHANGE_ASKED", "STAGE_CHANGE_DECIDED", "COLLECTION_ESCALATED", "VENDOR_TICKET_RAISED", "WRITE_OFF_ASKED", "WRITE_OFF_DECIDED", "DISPUTE_ASKED", "DISPUTE_DECIDED", "REQUIREMENT_APPROVAL_ASKED", "REQUIREMENT_APPROVAL_DECIDED", "INVOICE_APPROVAL_ASKED", "INVOICE_APPROVAL_DECIDED", "AUTOMATION_APPROVAL_ASKED", "AUTOMATION_APPROVAL_DECIDED", "DISBURSEMENT_FAILED", "DISBURSEMENT_REVERSED", "FEE_REVISION_ASKED", "FEE_REVISION_DECIDED", "PLATFORM_INVOICE_ISSUED", "AGENCY_REQUEST_PENDING", "PLATFORM_INVOICE_OVERDUE", "SUPPORT_REQUEST_RAISED", "SUPPORT_REQUEST_UPDATED", "HEADCOUNT_UNDER_COMMITMENT", "SHORTFALL_RAISED", "SHORTFALL_DECIDED", "VENDOR_PAYOUT_APPROVED", "REPLACEMENT_OVERDUE", "CLIENT_INQUIRY_ROUTED", "REQUIREMENT_COVER", "CLIENT_COVER", "VENDOR_COVER", "VENDOR_APPROVAL_ASKED", "JOINING_HANDOFF", "REPLACEMENT_CASE_OPENED"]);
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

  it("opens an automation notice on its Settings section by ?section, never an old #settings- anchor (T-2371)", () => {
    expect(notificationKindHref("AUTOMATION_NOTICE")).toBe("/settings?section=automation");
    expect(notificationKindHref("AUTOMATION_APPROVAL_ASKED")).toBe("/settings?section=automation-approvals");
    expect(notificationKindHref("AUTOMATION_APPROVAL_DECIDED")).toBe("/settings?section=automation");
    for (const kind of NOTIFICATION_KINDS) expect(notificationKindHref(kind)).not.toContain("#");
  });
});
