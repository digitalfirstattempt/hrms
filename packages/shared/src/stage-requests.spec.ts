import { describe, expect, it } from "vitest";
import { ROLES } from "./roles.js";
import {
  APPROVAL_STAGES,
  NOT_JOINING_CONFIRMER,
  NOT_JOINING_CONFIRMER_MESSAGE,
  STAGE_REQUEST_STATUSES,
  STAGE_REQUEST_STATUS_LABEL,
  isNotJoinedMove,
  joinedNeedsConfirmation,
  needsApprovalMessage,
  needsStageApproval,
  sentForConfirmationMessage,
} from "./stage-requests.js";
import { STAGES } from "./stages.js";

describe("stage-change approval (D-133)", () => {
  it("guards Selected, Joined and Dropped only", () => {
    expect([...APPROVAL_STAGES]).toEqual(["SELECTED", "JOINED", "DROPPED"]);
  });

  it("makes only a Recruiter ask their line, and only for Selected or Dropped (Joined goes to the onboarding owner, T-2363)", () => {
    for (const role of ROLES) {
      for (const stage of STAGES) {
        const expected = role === "RECRUITER" && (stage === "SELECTED" || stage === "DROPPED");
        expect(needsStageApproval(role, stage), `${role} to ${stage}`).toBe(expected);
      }
    }
  });

  it("names the stage in the sentence that sends a Recruiter to the request", () => {
    expect(needsApprovalMessage("Dropped")).toBe("Moving a candidate to Dropped needs approval. Send a request instead.");
  });

  it("labels every status", () => {
    expect(STAGE_REQUEST_STATUSES.map((s) => STAGE_REQUEST_STATUS_LABEL[s])).toEqual(["Pending", "Approved", "Rejected", "Cancelled", "Out of date"]);
  });
});

describe("who confirms Joined (T-2363, D-22363)", () => {
  it("lets only the Owner and the onboarding owner move to Joined directly", () => {
    for (const role of ROLES) {
      expect(joinedNeedsConfirmation(role, false), `${role}, not the onboarding owner`).toBe(role !== "BOSS");
      expect(joinedNeedsConfirmation(role, true), `${role}, the onboarding owner`).toBe(false);
    }
  });

  it("names who confirms in the sentence the asker sees", () => {
    expect(sentForConfirmationMessage("Deepa")).toBe("Sent to Deepa for confirmation.");
  });

  it("gives the refusal a code and a sentence that points to the request", () => {
    expect(NOT_JOINING_CONFIRMER).toBe("NOT_JOINING_CONFIRMER");
    expect(NOT_JOINING_CONFIRMER_MESSAGE).toContain("Send a request to the onboarding owner");
  });
});

describe("Not joined (T-2513, D-22240)", () => {
  it("is a drop from any stage but Joined and Dropped, only with a joining date", () => {
    for (const from of STAGES) {
      for (const to of STAGES) {
        const expected = to === "DROPPED" && from !== "JOINED" && from !== "DROPPED";
        expect(isNotJoinedMove(from, to, true), `${from} to ${to}`).toBe(expected);
        expect(isNotJoinedMove(from, to, false), `${from} to ${to} with no joining`).toBe(false);
      }
    }
  });
});
