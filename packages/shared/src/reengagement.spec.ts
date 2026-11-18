import { describe, expect, it } from "vitest";
import { ROLES } from "./roles.js";
import { notInterestedMessage, PIPELINE_GATE_OUTCOME, CONTACT_CHANNELS, CONTACT_CHANNEL_LABEL, CONTACT_OUTCOMES, CONTACT_OUTCOME_LABEL, CONTACT_RETRY_OUTCOMES, REENGAGE_CONTACT_FILTERS, REENGAGE_CONTACT_FILTER_LABEL, canReengage } from "./reengagement.js";

describe("re-engagement", () => {
  it("lets everyone who sees candidates in, and keeps Accounts out", () => {
    expect(ROLES.filter(canReengage)).toEqual(["BOSS", "MANAGER", "TL", "RECRUITER"]);
  });

  it("labels every channel, outcome and filter", () => {
    expect(CONTACT_CHANNELS.every((c) => CONTACT_CHANNEL_LABEL[c])).toBe(true);
    expect(CONTACT_OUTCOMES.every((o) => CONTACT_OUTCOME_LABEL[o])).toBe(true);
    expect(REENGAGE_CONTACT_FILTERS.every((f) => REENGAGE_CONTACT_FILTER_LABEL[f])).toBe(true);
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
});
