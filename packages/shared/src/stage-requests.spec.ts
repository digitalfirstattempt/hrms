import { describe, expect, it } from "vitest";
import { ROLES } from "./roles.js";
import { APPROVAL_STAGES, STAGE_REQUEST_STATUSES, STAGE_REQUEST_STATUS_LABEL, needsApprovalMessage, needsStageApproval } from "./stage-requests.js";
import { STAGES } from "./stages.js";

describe("stage-change approval (D-133)", () => {
  it("guards Selected, Joined and Dropped only", () => {
    expect([...APPROVAL_STAGES]).toEqual(["SELECTED", "JOINED", "DROPPED"]);
  });

  it("makes only a Recruiter ask, and only for an approval stage", () => {
    for (const role of ROLES) {
      for (const stage of STAGES) {
        const expected = role === "RECRUITER" && (APPROVAL_STAGES as readonly string[]).includes(stage);
        expect(needsStageApproval(role, stage), `${role} to ${stage}`).toBe(expected);
      }
    }
  });

  it("names the stage in the sentence that sends a Recruiter to the request", () => {
    expect(needsApprovalMessage("DROPPED")).toBe("Moving a candidate to Dropped needs approval. Send a request instead.");
  });

  it("labels every status", () => {
    expect(STAGE_REQUEST_STATUSES.map((s) => STAGE_REQUEST_STATUS_LABEL[s])).toEqual(["Pending", "Approved", "Rejected", "Cancelled", "Out of date"]);
  });
});
