import { describe, expect, it } from "vitest";
import { ROLES } from "./roles.js";
import { contactNeedsReason, CONTACT_BULK_MAX, CONTACT_BULK_OUTCOMES, CONTACT_WIZARD_OUTCOMES, CONTACT_REASON_OUTCOMES, notInterestedMessage, PIPELINE_GATE_OUTCOME, CONTACT_CHANNELS, CONTACT_CHANNEL_LABEL, CONTACT_OUTCOMES, CONTACT_OUTCOME_LABEL, CONTACT_RETRY_OUTCOMES, REENGAGE_CONTACT_FILTERS, REENGAGE_CONTACT_FILTER_LABEL, canReengage } from "./reengagement.js";

describe("re-engagement", () => {
  it("lets everyone who sees candidates in, and keeps Accounts out", () => {
    expect(ROLES.filter(canReengage)).toEqual(["BOSS", "MANAGER", "TL", "RECRUITER"]);
  });

  it("labels every channel, outcome and filter", () => {
    expect(CONTACT_CHANNELS.every((c) => CONTACT_CHANNEL_LABEL[c])).toBe(true);
    expect(CONTACT_OUTCOMES.every((o) => CONTACT_OUTCOME_LABEL[o])).toBe(true);
    expect(REENGAGE_CONTACT_FILTERS.every((f) => REENGAGE_CONTACT_FILTER_LABEL[f])).toBe(true);
  });

  it("keeps Interested and Do not contact out of the bulk log, and caps it (T-2458)", () => {
    expect(CONTACT_BULK_OUTCOMES.every((o) => CONTACT_OUTCOMES.includes(o))).toBe(true);
    expect(CONTACT_BULK_OUTCOMES).not.toContain("INTERESTED");
    expect(CONTACT_BULK_OUTCOMES).not.toContain("DO_NOT_CONTACT");
    expect(CONTACT_BULK_OUTCOMES.every(contactNeedsReason)).toBe(true);
    expect(CONTACT_BULK_MAX).toBe(100);
  });

  it("offers the first-call outcomes in the add wizard, Interested first, Connected included (T-2458, T-2467)", () => {
    expect(CONTACT_WIZARD_OUTCOMES[0]).toBe(PIPELINE_GATE_OUTCOME);
    expect([...CONTACT_WIZARD_OUTCOMES].sort()).toEqual(["CALL_BACK_LATER", "CONTACTED", "INTERESTED", "NOT_CONNECTED", "NOT_INTERESTED", "NO_RESPONSE"]);
    expect(CONTACT_OUTCOME_LABEL.CONTACTED).toBe("Connected");
    expect(CONTACT_WIZARD_OUTCOMES.filter((o) => o !== PIPELINE_GATE_OUTCOME).every(contactNeedsReason)).toBe(true);
    expect(CONTACT_WIZARD_OUTCOMES).not.toContain("DO_NOT_CONTACT");
  });

  it("never lets do not contact invite a retry", () => {
    expect(CONTACT_RETRY_OUTCOMES.every((o) => CONTACT_OUTCOMES.includes(o))).toBe(true);
    expect(CONTACT_RETRY_OUTCOMES).not.toContain("DO_NOT_CONTACT");
  });

  it("names the last outcome when a candidate is not yet Interested (T-2057)", () => {
    expect(PIPELINE_GATE_OUTCOME).toBe("INTERESTED");
    expect(notInterestedMessage(null)).toMatch(/No contact is logged yet\.$/);
    expect(notInterestedMessage("NOT_CONNECTED")).toMatch(/The last contact was Not connected\.$/);
  });

  it("asks a reason for every outcome except Interested (T-2355)", () => {
    for (const o of CONTACT_OUTCOMES) expect(contactNeedsReason(o)).toBe(o !== "INTERESTED");
    expect([...CONTACT_REASON_OUTCOMES].sort()).toEqual(CONTACT_OUTCOMES.filter((o) => o !== "INTERESTED").sort());
    expect(CONTACT_REASON_OUTCOMES).not.toContain("INTERESTED");
  });

  it("labels the CONTACTED outcome Connected and keeps the other labels (T-2355)", () => {
    expect(CONTACT_OUTCOME_LABEL.CONTACTED).toBe("Connected");
    expect(CONTACT_OUTCOME_LABEL.NOT_CONNECTED).toBe("Not connected");
    expect(CONTACT_OUTCOME_LABEL.INTERESTED).toBe("Interested");
    expect(CONTACT_OUTCOME_LABEL.NOT_INTERESTED).toBe("Not interested");
    expect(notInterestedMessage("CONTACTED")).toMatch(/The last contact was Connected\.$/);
  });
});
