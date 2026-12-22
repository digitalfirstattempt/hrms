import { describe, expect, it } from "vitest";
import { notificationHref } from "./notification-href";

describe("notificationHref", () => {
  it("opens a reward notice on the reward's month", () => {
    expect(notificationHref({ kind: "REWARD_GIVEN", month: "2026-08" })).toBe("/performance?tab=rewards&month=2026-08");
  });

  it("opens a claimed-reward notice on the reward's month", () => {
    expect(notificationHref({ kind: "REWARD_CLAIMED", month: "2026-08" })).toBe("/performance?tab=rewards&month=2026-08");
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

  it("opens a stage-change notice on the requests list", () => {
    expect(notificationHref({ kind: "STAGE_CHANGE_ASKED", month: null })).toBe("/candidates/requests");
    expect(notificationHref({ kind: "STAGE_CHANGE_DECIDED", month: null })).toBe("/candidates/requests");
  });

  it("opens a fee revision notice on the client's sheet", () => {
    expect(notificationHref({ kind: "FEE_REVISION_ASKED", month: null, clientId: "c-1" })).toBe("/clients?open=c-1");
    expect(notificationHref({ kind: "FEE_REVISION_DECIDED", month: null, clientId: "c-1" })).toBe("/clients?open=c-1");
    expect(notificationHref({ kind: "CLIENT_COVER", month: null, clientId: "c-1" })).toBe("/clients?open=c-1");
    expect(notificationHref({ kind: "REQUIREMENT_COVER", month: null })).toBe("/requirements");
  });

  it("opens the Clients page when a fee revision notice has no client", () => {
    expect(notificationHref({ kind: "FEE_REVISION_ASKED", month: null })).toBe("/clients");
  });

  it("opens an SLA breach on the clock it is about", () => {
    expect(notificationHref({ kind: "SLA_BREACHED", month: null, slaClock: "JOINING" })).toBe("/sla?state=BREACHED&clock=JOINING");
    expect(notificationHref({ kind: "SLA_BREACHED", month: null, slaClock: null })).toBe("/sla?state=BREACHED");
  });

  it("ignores the month on other kinds", () => {
    expect(notificationHref({ kind: "TASK_ASSIGNED", month: "2026-08" })).toBe("/tasks");
  });

  it("opens the disbursement exceptions on the month of a failed or reversed payment", () => {
    expect(notificationHref({ kind: "DISBURSEMENT_FAILED", month: "2026-10" })).toBe("/payroll?tab=disbursement&exceptions=1&month=2026-10");
    expect(notificationHref({ kind: "DISBURSEMENT_REVERSED", month: null })).toBe("/payroll?tab=disbursement&exceptions=1");
  });

  it("opens a replacement deadline on the Joinings tab, or the Recruiter's Follow-ups tab when Joinings is closed to them", () => {
    expect(notificationHref({ kind: "REPLACEMENT_DEADLINE", month: null }, "MANAGER")).toBe("/joinings?view=replacements");
    expect(notificationHref({ kind: "REPLACEMENT_DEADLINE", month: null }, "RECRUITER")).toBe("/follow-ups?view=replacements");
    expect(notificationHref({ kind: "REPLACEMENT_DEADLINE", month: null })).toBe("/joinings?view=replacements");
  });

  it("opens a drop-after-joining notice on Joinings, or the Recruiter's Follow-ups or Candidates (T-2365)", () => {
    expect(notificationHref({ kind: "REPLACEMENT_CASE_OPENED", month: null }, "TL")).toBe("/joinings?view=replacements");
    expect(notificationHref({ kind: "REPLACEMENT_CASE_OPENED", month: null }, "RECRUITER")).toBe("/follow-ups?view=replacements");
    expect(notificationHref({ kind: "CANDIDATE_DROPPED_AFTER_JOINING", month: null }, "MANAGER")).toBe("/joinings?view=dropped");
    expect(notificationHref({ kind: "CANDIDATE_DROPPED_AFTER_JOINING", month: null }, "RECRUITER")).toBe("/candidates");
    expect(notificationHref({ kind: "CANDIDATE_DROPPED_AFTER_JOINING", month: null })).toBe("/joinings?view=dropped");
  });

  it("opens a joined notice on Candidates, or on Billing due for Accounts who cannot open Candidates (T-2435, T-2507)", () => {
    expect(notificationHref({ kind: "CANDIDATE_JOINED", month: null }, "ACCOUNTS")).toBe("/invoices/billing-due");
    expect(notificationHref({ kind: "CANDIDATE_JOINED", month: null }, "MANAGER")).toBe("/candidates");
    expect(notificationHref({ kind: "CANDIDATE_JOINED", month: null }, "RECRUITER")).toBe("/candidates");
    expect(notificationHref({ kind: "CANDIDATE_JOINED", month: null }, "BOSS")).toBe("/candidates");
    expect(notificationHref({ kind: "CANDIDATE_JOINED", month: null })).toBe("/candidates");
  });

  it("opens a drop notice for Accounts, who open neither Joinings nor Candidates, on Billing due (T-2507)", () => {
    expect(notificationHref({ kind: "CANDIDATE_DROPPED_AFTER_JOINING", month: null }, "ACCOUNTS")).toBe("/invoices/billing-due");
  });

  it("opens a reassign notice on Candidates for every role (T-2446a)", () => {
    expect(notificationHref({ kind: "CANDIDATE_REASSIGNED", month: null }, "RECRUITER")).toBe("/candidates");
    expect(notificationHref({ kind: "CANDIDATE_REASSIGNED", month: null }, "TL")).toBe("/candidates");
    expect(notificationHref({ kind: "CANDIDATE_REASSIGNED", month: null })).toBe("/candidates");
  });
});
