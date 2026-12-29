import { describe, expect, it } from "vitest";
import {
  HIDDEN_AMOUNT,
  NOTIFICATION_CLIENT_FINANCE_KINDS,
  NOTIFICATION_FINANCE_KINDS,
  OWNER_UNSEEN_NOTIFICATION_KINDS,
  POPUP_NOTIFICATION_KINDS,
  VENDOR_POPUP_NOTIFICATION_KINDS,
  canManageNotificationEvents,
  hideMoneyAmounts,
  isPopupNotificationKind,
  mayReceiveNotificationCopy,
  mayReceiveNotificationCopyOf,
  ownerSeesNotificationKind,
  seesCopiedNotificationMoney,
  seesNotificationMoney,
} from "./notification-events.js";
import { ROLES } from "./roles.js";
import { NOTIFICATION_KINDS, NOTIFICATION_KIND_LABEL, isRequiredNotificationKind, notificationKindHref } from "./tasks.js";

describe("joined and drop-after-joining notices carry no amount (T-2435)", () => {
  const KINDS = ["CANDIDATE_JOINED", "CANDIDATE_DROPPED_AFTER_JOINING"] as const;

  it("are not finance kinds, so a delivery rule still copies them to a Team Lead or Recruiter", () => {
    const finance: readonly string[] = NOTIFICATION_FINANCE_KINDS;
    const clientFinance: readonly string[] = NOTIFICATION_CLIENT_FINANCE_KINDS;
    for (const kind of KINDS) {
      expect(finance).not.toContain(kind);
      expect(clientFinance).not.toContain(kind);
      expect(mayReceiveNotificationCopy(kind, "TL")).toBe(true);
      expect(mayReceiveNotificationCopy(kind, "RECRUITER")).toBe(true);
    }
  });

  it("hideMoneyAmounts leaves their sentences unchanged", () => {
    const joined = "Tina marked Deepa as joined at Acme Textiles.";
    const dropped = "Tina recorded that Deepa dropped after joining Acme Textiles on 20 Nov 2026.";
    expect(hideMoneyAmounts(joined)).toBe(joined);
    expect(hideMoneyAmounts(dropped)).toBe(dropped);
  });
});

describe("hideMoneyAmounts", () => {
  it("replaces every rupee amount the API writes", () => {
    expect(hideMoneyAmounts("Deepa logged an expense: Taxi, ₹92,040.")).toBe(`Deepa logged an expense: Taxi, ${HIDDEN_AMOUNT}.`);
    expect(hideMoneyAmounts("₹35,000.50 and -₹5,000 due")).toBe(`${HIDDEN_AMOUNT} and ${HIDDEN_AMOUNT} due`);
    expect(hideMoneyAmounts("Invoice of INR 1,20,000.00 is overdue")).toBe(`Invoice of ${HIDDEN_AMOUNT} is overdue`);
    expect(hideMoneyAmounts("Paid Rs. 500 today")).toBe(`Paid ${HIDDEN_AMOUNT} today`);
  });

  it("leaves text without money alone", () => {
    const text = "Invoice INV-0012 for Deepa Textiles is 3 days overdue (CAND-0001, Rs list).";
    expect(hideMoneyAmounts(text)).toBe(text);
  });
});

describe("notification event roles", () => {
  it("only the Owner sets the rules; Owner and Accounts read amounts", () => {
    expect(ROLES.filter(canManageNotificationEvents)).toEqual(["BOSS"]);
    expect(ROLES.filter(seesNotificationMoney).sort()).toEqual(["ACCOUNTS", "BOSS"]);
  });

  it("lets a rule copy pay notices only to Owner and Accounts, client finance notices also to Managers, others to anyone", () => {
    expect(NOTIFICATION_FINANCE_KINDS.every((k) => NOTIFICATION_KINDS.includes(k))).toBe(true);
    expect(ROLES.filter((r) => mayReceiveNotificationCopy("INVOICE_OVERDUE", r)).sort()).toEqual(["ACCOUNTS", "BOSS", "MANAGER"]);
    expect(ROLES.filter((r) => mayReceiveNotificationCopy("VENDOR_PAYOUT_DUE", r)).sort()).toEqual(["ACCOUNTS", "BOSS"]);
    expect(ROLES.filter((r) => mayReceiveNotificationCopy("PAYSLIP_READY", r)).sort()).toEqual(["ACCOUNTS", "BOSS"]);
    for (const k of ["INCENTIVE_DUE", "INCENTIVE_OVERDUE", "VENDOR_CLAWBACK_PROPOSED", "VENDOR_CLAWBACK_APPROVED"] as const) {
      expect(ROLES.filter((r) => mayReceiveNotificationCopy(k, r)).sort()).toEqual(["ACCOUNTS", "BOSS"]);
    }
    expect(ROLES.filter((r) => mayReceiveNotificationCopy("TASK_ASSIGNED", r))).toEqual([...ROLES]);
  });
});

describe("a Manager and their own clients (T-2168a, D-22168a)", () => {
  it("client finance kinds are finance kinds and leave out pay and vendor payouts", () => {
    const finance: readonly string[] = NOTIFICATION_FINANCE_KINDS;
    const client: readonly string[] = NOTIFICATION_CLIENT_FINANCE_KINDS;
    expect(client.every((k) => finance.includes(k))).toBe(true);
    for (const k of ["PAYSLIP_READY", "INCENTIVE_APPROVED", "DISBURSEMENT_FAILED", "VENDOR_PAYOUT_DUE", "PLATFORM_INVOICE_ISSUED"]) {
      expect(client.includes(k)).toBe(false);
    }
  });

  it("holds only kinds whose writers name the client, so a rule naming Managers reaches someone (T-2168aa)", () => {
    expect([...NOTIFICATION_CLIENT_FINANCE_KINDS].sort()).toEqual([
      "COLLECTION_ESCALATED",
      "DISPUTE_ASKED",
      "DISPUTE_DECIDED",
      "FEE_REVISION_ASKED",
      "FEE_REVISION_DECIDED",
      "INVOICE_APPROVAL_ASKED",
      "INVOICE_APPROVAL_DECIDED",
      "INVOICE_EXPECTED_DUE",
      "INVOICE_OVERDUE",
      "RATE_ESCALATION_DUE",
      "RECEIPT_POSTED",
      "WRITE_OFF_ASKED",
      "WRITE_OFF_DECIDED",
    ]);
    for (const k of NOTIFICATION_CLIENT_FINANCE_KINDS) {
      expect(ROLES.filter((r) => mayReceiveNotificationCopy(k, r)).sort()).toEqual(["ACCOUNTS", "BOSS", "MANAGER"]);
      expect(ROLES.filter((r) => mayReceiveNotificationCopyOf(k, r, false)).sort()).toEqual(["ACCOUNTS", "BOSS"]);
    }
  });

  it("RECEIPT_POSTED (T-2334) is a client finance kind: Owner, Accounts and a Manager, nobody else", () => {
    expect(ROLES.filter((r) => mayReceiveNotificationCopy("RECEIPT_POSTED", r)).sort()).toEqual(["ACCOUNTS", "BOSS", "MANAGER"]);
  });

  it("reads amounts only in a copy about a client they manage", () => {
    expect(seesCopiedNotificationMoney("MANAGER", true)).toBe(true);
    expect(seesCopiedNotificationMoney("MANAGER", false)).toBe(false);
    expect(seesCopiedNotificationMoney("TL", true)).toBe(false);
    expect(seesCopiedNotificationMoney("RECRUITER", true)).toBe(false);
    expect(seesCopiedNotificationMoney("ACCOUNTS", false)).toBe(true);
    expect(seesCopiedNotificationMoney("BOSS", false)).toBe(true);
  });

  it("gets a client finance copy only about their own client, never a pay copy", () => {
    expect(mayReceiveNotificationCopyOf("INVOICE_OVERDUE", "MANAGER", true)).toBe(true);
    expect(mayReceiveNotificationCopyOf("INVOICE_OVERDUE", "MANAGER", false)).toBe(false);
    expect(mayReceiveNotificationCopyOf("PAYSLIP_READY", "MANAGER", true)).toBe(false);
    expect(mayReceiveNotificationCopyOf("INVOICE_OVERDUE", "TL", true)).toBe(false);
    expect(mayReceiveNotificationCopyOf("INVOICE_OVERDUE", "ACCOUNTS", false)).toBe(true);
    expect(mayReceiveNotificationCopyOf("TASK_ASSIGNED", "RECRUITER", false)).toBe(true);
  });
});

describe("popup notification kinds", () => {
  it("lists the reminder kinds, staff and vendor apart", () => {
    expect([...POPUP_NOTIFICATION_KINDS]).toEqual([
      "VENDOR_PAYOUT_DUE",
      "VENDOR_PAYOUT_OVERDUE",
      "INCENTIVE_DUE",
      "INCENTIVE_OVERDUE",
      "INTERVIEW_REMINDER",
      "JOINING_HANDOFF",
    ]);
    expect([...VENDOR_POPUP_NOTIFICATION_KINDS]).toEqual(["VENDOR_CANDIDATE_JOINED", "VENDOR_PORTAL_PAYOUT_DUE", "VENDOR_PORTAL_PAYOUT_PAID"]);
    const kinds: readonly string[] = NOTIFICATION_KINDS;
    for (const kind of [...POPUP_NOTIFICATION_KINDS, ...VENDOR_POPUP_NOTIFICATION_KINDS]) expect(kinds).toContain(kind);
    const staff: readonly string[] = POPUP_NOTIFICATION_KINDS;
    expect(VENDOR_POPUP_NOTIFICATION_KINDS.some((k) => staff.includes(k))).toBe(false);
  });

  it("tells a popup kind from any other", () => {
    expect(isPopupNotificationKind("INCENTIVE_DUE")).toBe(true);
    expect(isPopupNotificationKind("VENDOR_PORTAL_PAYOUT_PAID")).toBe(true);
    expect(isPopupNotificationKind("TASK_ASSIGNED")).toBe(false);
  });
});

describe("CANDIDATE_REASSIGNED (T-2446a)", () => {
  it("is a kind, mutable, in-app only and not a finance kind", () => {
    expect(NOTIFICATION_KINDS).toContain("CANDIDATE_REASSIGNED");
    expect(NOTIFICATION_KIND_LABEL.CANDIDATE_REASSIGNED).toBe("Candidate reassigned");
    expect(notificationKindHref("CANDIDATE_REASSIGNED")).toBe("/candidates");
    expect(isRequiredNotificationKind("CANDIDATE_REASSIGNED")).toBe(false);
    expect(isPopupNotificationKind("CANDIDATE_REASSIGNED")).toBe(false);
    expect([...NOTIFICATION_FINANCE_KINDS]).not.toContain("CANDIDATE_REASSIGNED");
    expect([...NOTIFICATION_CLIENT_FINANCE_KINDS]).not.toContain("CANDIDATE_REASSIGNED");
  });

  it("may be copied to any role, since it carries no amount", () => {
    expect(ROLES.filter((r) => mayReceiveNotificationCopy("CANDIDATE_REASSIGNED", r))).toEqual([...ROLES]);
  });
});

describe("the Owner sees every business event (T-2450)", () => {
  it("copies business kinds to the Owner", () => {
    for (const kind of ["CANDIDATE_JOINED", "CANDIDATE_SELECTED", "INVOICE_OVERDUE", "REQUIREMENT_AUTO_STATUS", "LEAVE_ASKED", "VENDOR_APPROVAL_ASKED"] as const) {
      expect(ownerSeesNotificationKind(kind)).toBe(true);
    }
  });

  it("leaves out personal, broadcast, cover, reminder and platform kinds", () => {
    for (const kind of ["PAYSLIP_READY", "LEAVE_DECIDED", "TASK_ASSIGNED", "MEETING_INVITED", "ANNOUNCEMENT_POSTED", "CLIENT_COVER", "INTERVIEW_REMINDER", "SUBSCRIPTION_EXPIRY", "SUPPORT_REQUEST_RAISED"] as const) {
      expect(ownerSeesNotificationKind(kind)).toBe(false);
    }
  });

  it("lists each excluded kind once and every one is a real kind", () => {
    expect(new Set(OWNER_UNSEEN_NOTIFICATION_KINDS).size).toBe(OWNER_UNSEEN_NOTIFICATION_KINDS.length);
    for (const kind of OWNER_UNSEEN_NOTIFICATION_KINDS) expect(NOTIFICATION_KINDS).toContain(kind);
  });

  it("a kind added later is seen by the Owner unless it is listed", () => {
    const seen = NOTIFICATION_KINDS.filter(ownerSeesNotificationKind);
    expect(seen.length + OWNER_UNSEEN_NOTIFICATION_KINDS.length).toBe(NOTIFICATION_KINDS.length);
  });
});

describe("expiry and due-date kinds (T-2451)", () => {
  const KINDS = ["CLIENT_CONTRACT_ENDING", "CLIENT_DEPOSIT_EXPIRY", "DEPLOYMENT_ENDING", "TASK_DUE", "TASK_OVERDUE", "JOINING_UPCOMING", "MEETING_SOON"] as const;

  it("are kinds, each with a label and a page, mutable, in-app only and no finance kind", () => {
    for (const kind of KINDS) expect(NOTIFICATION_KINDS).toContain(kind);
    for (const kind of KINDS) {
      expect(NOTIFICATION_KIND_LABEL[kind]).not.toBe("");
      expect(notificationKindHref(kind)).toMatch(/^\//);
      expect(isRequiredNotificationKind(kind)).toBe(false);
      expect(isPopupNotificationKind(kind)).toBe(false);
      expect([...NOTIFICATION_FINANCE_KINDS]).not.toContain(kind);
      expect(mayReceiveNotificationCopy(kind, "RECRUITER")).toBe(true);
    }
  });

  it("copies the business ones to the Owner and leaves out a person's own task and meeting alerts", () => {
    for (const kind of ["CLIENT_CONTRACT_ENDING", "CLIENT_DEPOSIT_EXPIRY", "DEPLOYMENT_ENDING", "JOINING_UPCOMING"] as const) {
      expect(ownerSeesNotificationKind(kind)).toBe(true);
    }
    for (const kind of ["TASK_DUE", "TASK_OVERDUE", "MEETING_SOON"] as const) {
      expect(ownerSeesNotificationKind(kind)).toBe(false);
    }
  });
});

describe("small-event kinds (T-2452)", () => {
  const KINDS = ["STAGE_MOVED", "INTERVIEW_SCHEDULED", "INTERVIEW_RESULT", "CLIENT_CREATED", "VENDOR_CREATED", "EMPLOYEE_CREATED", "REQUIREMENT_CREATED"] as const;

  it("are kinds in this order, each with a label and a page, mutable, in-app only, no finance kind, and seen by the Owner", () => {
    const first = NOTIFICATION_KINDS.indexOf(KINDS[0]);
    expect(NOTIFICATION_KINDS.slice(first, first + KINDS.length)).toEqual([...KINDS]);
    for (const kind of KINDS) {
      expect(NOTIFICATION_KIND_LABEL[kind]).not.toBe("");
      expect(notificationKindHref(kind)).toMatch(/^\//);
      expect(isRequiredNotificationKind(kind)).toBe(false);
      expect(isPopupNotificationKind(kind)).toBe(false);
      expect([...NOTIFICATION_FINANCE_KINDS]).not.toContain(kind);
      expect(ownerSeesNotificationKind(kind)).toBe(true);
      expect(mayReceiveNotificationCopy(kind, "RECRUITER")).toBe(true);
    }
  });
});

describe("REQUIREMENT_ASSIGNED (T-2454)", () => {
  it("is a kind, with a label and a page, mutable, in-app only, not a finance kind", () => {
    expect(NOTIFICATION_KINDS).toContain("REQUIREMENT_ASSIGNED");
    expect(NOTIFICATION_KIND_LABEL.REQUIREMENT_ASSIGNED).toBe("Job assigned");
    expect(notificationKindHref("REQUIREMENT_ASSIGNED")).toBe("/requirements");
    expect(isRequiredNotificationKind("REQUIREMENT_ASSIGNED")).toBe(false);
    expect(isPopupNotificationKind("REQUIREMENT_ASSIGNED")).toBe(false);
    expect([...NOTIFICATION_FINANCE_KINDS]).not.toContain("REQUIREMENT_ASSIGNED");
  });

  it("is the person's own notice: the Owner is not copied, anyone may receive it", () => {
    expect(ownerSeesNotificationKind("REQUIREMENT_ASSIGNED")).toBe(false);
    expect(ROLES.filter((r) => mayReceiveNotificationCopy("REQUIREMENT_ASSIGNED", r))).toEqual([...ROLES]);
  });
});

describe("REPLACEMENT_PERIOD_ENDED (T-2435a)", () => {
  it("is a kind with a label, opening the vendor payouts, mutable and in-app only", () => {
    expect(NOTIFICATION_KINDS).toContain("REPLACEMENT_PERIOD_ENDED");
    expect(NOTIFICATION_KIND_LABEL.REPLACEMENT_PERIOD_ENDED).toBe("Replacement period ended");
    expect(notificationKindHref("REPLACEMENT_PERIOD_ENDED")).toBe("/payments?tab=vendors");
    expect(isRequiredNotificationKind("REPLACEMENT_PERIOD_ENDED")).toBe(false);
    expect(isPopupNotificationKind("REPLACEMENT_PERIOD_ENDED")).toBe(false);
  });

  it("is about a vendor payout: a rule copies it only to Owner and Accounts, and the Owner sees it by default", () => {
    expect(ROLES.filter((r) => mayReceiveNotificationCopy("REPLACEMENT_PERIOD_ENDED", r)).sort()).toEqual(["ACCOUNTS", "BOSS"]);
    expect(mayReceiveNotificationCopyOf("REPLACEMENT_PERIOD_ENDED", "MANAGER", true)).toBe(false);
    expect(ownerSeesNotificationKind("REPLACEMENT_PERIOD_ENDED")).toBe(true);
  });
});
