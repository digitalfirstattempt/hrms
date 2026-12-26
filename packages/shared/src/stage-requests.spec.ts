import { describe, expect, it } from "vitest";
import { ROLES } from "./roles.js";
import {
  APPROVAL_STAGES,
  NOT_JOINING_CONFIRMER,
  NOT_JOINING_CONFIRMER_MESSAGE,
  NOT_OUTCOME_DECIDER,
  NOT_OUTCOME_DECIDER_MESSAGE,
  NOT_REJOIN_DECIDER_MESSAGE,
  NOT_STAGE_DECIDER,
  STAGE_REQUEST_STATUSES,
  STAGE_REQUEST_STATUS_LABEL,
  isNotJoinedMove,
  isRejoinMove,
  joinedNeedsConfirmation,
  needsApprovalMessage,
  isStepBackMove,
  needsStageApproval,
  sentForConfirmationMessage,
  stageApprovalFrom,
  undoesOutcome,
} from "./stage-requests.js";
import { STAGES, type Stage } from "./stages.js";

describe("stage-change approval (D-133)", () => {
  it("guards Selected, Joined and Dropped only", () => {
    expect([...APPROVAL_STAGES]).toEqual(["SELECTED", "JOINED", "DROPPED"]);
  });

  it("makes everyone but the Owner and the client's Manager ask for Selected and Dropped, never for another stage (T-2516)", () => {
    for (const role of ROLES) {
      for (const stage of STAGES) {
        const outcome = stage === "SELECTED" || stage === "DROPPED";
        expect(needsStageApproval(role, stage, false), `${role} to ${stage}`).toBe(outcome && role !== "BOSS");
        expect(needsStageApproval(role, stage, true), `${role} to ${stage}, the client's Manager`).toBe(false);
      }
    }
  });

  it("names the stage in the refusal that points to the request, and gives it a code", () => {
    expect(needsApprovalMessage("Dropped")).toBe("Only the client's Manager or the Owner moves a candidate to Dropped. Send a request instead.");
    expect(NOT_STAGE_DECIDER).toBe("NOT_STAGE_DECIDER");
  });

  it("names who confirms Not joined in its refusal, and gives it a code", () => {
    expect(NOT_OUTCOME_DECIDER_MESSAGE).toBe(
      "Only the onboarding owner, the client's Manager or the Owner can confirm Not joined. Send a request instead.",
    );
    expect(NOT_OUTCOME_DECIDER).toBe("NOT_OUTCOME_DECIDER");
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

describe("back to Joined after a drop (T-2541, D-22541)", () => {
  it("is Dropped to Joined only, only for a candidate who had joined", () => {
    for (const from of STAGES) {
      for (const to of STAGES) {
        expect(isRejoinMove(from, to, true), `${from} to ${to}`).toBe(from === "DROPPED" && to === "JOINED");
        expect(isRejoinMove(from, to, false), `${from} to ${to}, never joined`).toBe(false);
      }
    }
  });

  it("names who moves them back in its refusal", () => {
    expect(NOT_REJOIN_DECIDER_MESSAGE).toBe(
      "Only the onboarding owner, the client's Manager or the Owner moves a dropped candidate back to Joined. Send a request instead.",
    );
  });
});

describe("stageApprovalFrom: who is asked for a move (T-2516, D-22516)", () => {
  const nobody = { confirmsJoined: false, decidesStage: false };
  const onboarder = { confirmsJoined: true, decidesStage: false };
  const manager = { confirmsJoined: false, decidesStage: true };
  const move = (from: Stage, to: Stage, hasJoining = false, hasJoined = false) => ({ from, to, hasJoining, hasJoined });

  it("asks nobody for the Owner, for the same stage or for a stage that is no outcome", () => {
    for (const from of STAGES) {
      for (const to of STAGES) {
        for (const hasJoining of [true, false]) {
          expect(stageApprovalFrom("BOSS", move(from, to, hasJoining), nobody)).toBeNull();
          if (from === to || (!(APPROVAL_STAGES as readonly Stage[]).includes(to) && !isStepBackMove(from, to, false))) {
            for (const role of ROLES) expect(stageApprovalFrom(role, move(from, to, hasJoining), nobody)).toBeNull();
          }
        }
      }
    }
  });

  it.each(["RECRUITER", "TL", "MANAGER"] as const)("sends a %s to the client's Manager for Selected, a plain drop and a drop after joining", (role) => {
    expect(stageApprovalFrom(role, move("SCREENING", "SELECTED"), nobody)).toBe("CLIENT_MANAGER");
    expect(stageApprovalFrom(role, move("SCREENING", "SELECTED", true), nobody)).toBe("CLIENT_MANAGER");
    expect(stageApprovalFrom(role, move("SCREENING", "DROPPED"), nobody)).toBe("CLIENT_MANAGER");
    expect(stageApprovalFrom(role, move("JOINED", "DROPPED", true), nobody)).toBe("CLIENT_MANAGER");
  });

  it("lets the client's Manager move to Selected and Dropped, Not joined included, but not to Joined", () => {
    expect(stageApprovalFrom("MANAGER", move("SCREENING", "SELECTED"), manager)).toBeNull();
    expect(stageApprovalFrom("MANAGER", move("SELECTED", "DROPPED", true), manager)).toBeNull();
    expect(stageApprovalFrom("MANAGER", move("JOINED", "DROPPED", true), manager)).toBeNull();
    expect(stageApprovalFrom("MANAGER", move("SELECTED", "JOINED", true), manager)).toBe("ONBOARDING_OWNER");
  });

  it("lets a Team Lead who owns the onboarding decide Joined and Not joined, and ask for a drop after joining", () => {
    expect(stageApprovalFrom("TL", move("SELECTED", "JOINED", true), onboarder)).toBeNull();
    expect(stageApprovalFrom("TL", move("SELECTED", "DROPPED", true), onboarder)).toBeNull();
    expect(stageApprovalFrom("TL", move("SELECTED", "DROPPED"), onboarder)).toBe("CLIENT_MANAGER");
    expect(stageApprovalFrom("TL", move("JOINED", "DROPPED", true), onboarder)).toBe("CLIENT_MANAGER");
    expect(stageApprovalFrom("TL", move("SCREENING", "SELECTED", true), onboarder)).toBe("CLIENT_MANAGER");
  });

  it("lets the Owner, the onboarding owner and the client's Manager move a dropped joiner back to Joined, and sends everyone else to them (T-2541)", () => {
    const back = move("DROPPED", "JOINED", true, true);
    expect(stageApprovalFrom("BOSS", back, nobody)).toBeNull();
    expect(stageApprovalFrom("TL", back, onboarder)).toBeNull();
    expect(stageApprovalFrom("MANAGER", back, manager)).toBeNull();
    for (const role of ["RECRUITER", "TL", "MANAGER", "ACCOUNTS"] as const) expect(stageApprovalFrom(role, back, nobody)).toBe("JOINING_DECIDERS");
  });

  it("keeps Not joined back to Joined, and Joined again from another stage, with the onboarding owner (D-22363)", () => {
    for (const first of [move("DROPPED", "JOINED", true), move("SELECTED", "JOINED", true, true)]) {
      expect(stageApprovalFrom("TL", first, onboarder)).toBeNull();
      expect(stageApprovalFrom("MANAGER", first, manager)).toBe("ONBOARDING_OWNER");
      expect(stageApprovalFrom("TL", first, nobody)).toBe("ONBOARDING_OWNER");
    }
  });

  it("sends a step back from Selected or Joined to the client's Manager, the onboarding owner included (T-2526, D-22523)", () => {
    for (const from of ["SELECTED", "JOINED"] as const) {
      for (const to of ["INTERESTED", "CV_SUBMITTED", "SCREENING", "INTERVIEW_SCHEDULED", "INTERVIEW_COMPLETED"] as const) {
        expect(isStepBackMove(from, to, false)).toBe(true);
        for (const role of ["RECRUITER", "TL", "MANAGER"] as const) expect(stageApprovalFrom(role, move(from, to, true), nobody)).toBe("CLIENT_MANAGER");
        expect(stageApprovalFrom("TL", move(from, to, true), onboarder)).toBe("CLIENT_MANAGER");
        expect(stageApprovalFrom("MANAGER", move(from, to, true), manager)).toBeNull();
        expect(stageApprovalFrom("BOSS", move(from, to, true), nobody)).toBeNull();
      }
    }
  });

  it("is no step back between the outcomes, or from an earlier stage, joined before or not", () => {
    for (const hasJoined of [true, false]) {
      expect(isStepBackMove("JOINED", "SELECTED", hasJoined)).toBe(false);
      expect(isStepBackMove("SELECTED", "DROPPED", hasJoined)).toBe(false);
      expect(isStepBackMove("DROPPED", "JOINED", hasJoined)).toBe(false);
      expect(isStepBackMove("INTERVIEW_COMPLETED", "SCREENING", hasJoined)).toBe(false);
    }
  });

  it("sends Dropped back before Selected to the client's Manager after joining only (T-2547, D-22547)", () => {
    for (const to of ["INTERESTED", "CV_SUBMITTED", "SCREENING", "INTERVIEW_SCHEDULED", "INTERVIEW_COMPLETED"] as const) {
      const joined = move("DROPPED", to, true, true);
      for (const role of ["RECRUITER", "TL", "MANAGER", "ACCOUNTS"] as const) {
        expect(stageApprovalFrom(role, joined, nobody), `${role} to ${to}`).toBe("CLIENT_MANAGER");
        // A joining date alone is no joining.
        expect(stageApprovalFrom(role, move("DROPPED", to, true, false), nobody), `${role} to ${to}, never joined`).toBeNull();
      }
      expect(stageApprovalFrom("TL", joined, onboarder)).toBe("CLIENT_MANAGER");
      expect(stageApprovalFrom("MANAGER", joined, manager)).toBeNull();
      expect(stageApprovalFrom("BOSS", joined, nobody)).toBeNull();
    }
    expect(stageApprovalFrom("TL", move("DROPPED", "SELECTED", true, true), onboarder)).toBe("CLIENT_MANAGER");
  });

  it("undoes the outcome from Selected, Joined and Dropped to a stage before Selected only", () => {
    const outcomes: readonly Stage[] = APPROVAL_STAGES;
    for (const from of STAGES) for (const to of STAGES) expect(undoesOutcome(from, to), `${from} to ${to}`).toBe(outcomes.includes(from) && !outcomes.includes(to));
  });

  it("says back to in the refusal of a step back only", () => {
    expect(needsApprovalMessage("Screening", true)).toContain("moves a candidate back to Screening.");
    expect(needsApprovalMessage("Selected")).toContain("moves a candidate to Selected.");
  });

  it("sends anyone else's Not joined to the people who decide the joining", () => {
    for (const role of ["RECRUITER", "TL", "MANAGER"] as const) {
      expect(stageApprovalFrom(role, move("SELECTED", "DROPPED", true), nobody)).toBe("JOINING_DECIDERS");
    }
  });
});
