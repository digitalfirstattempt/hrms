import { ROLES, STAGES, STAGE_LABEL, type Stage } from "@fa/shared";
import { describe, expect, it } from "vitest";
import type { ApprovalRow } from "@/lib/stage-approval";
import { noShowEffect, noShowHint } from "./no-show-hint";

const at = (stage: Stage, over: Partial<ApprovalRow> = {}): ApprovalRow => ({
  stage,
  confirmsJoined: false,
  hasJoined: false,
  decidesStage: false,
  joiningDate: null,
  joiningConfirmer: { id: "u9", name: "Deepa Onboarder" },
  stageApprover: { id: "u8", name: "Deepa Manager" },
  ...over,
});

describe("noShowEffect (T-2357a, T-2516)", () => {
  it.each(["INTERVIEW_SCHEDULED", "INTERVIEW_COMPLETED"] as const)("at %s drops directly for the client's Manager and the Owner, and asks for anyone else", (stage) => {
    expect(noShowEffect("BOSS", at(stage))).toBe("drops");
    expect(noShowEffect("MANAGER", at(stage, { decidesStage: true }))).toBe("drops");
    for (const role of ["RECRUITER", "TL", "MANAGER"] as const) expect(noShowEffect(role, at(stage)), role).toBe("CLIENT_MANAGER");
  });

  it("lets the onboarding owner drop someone with a joining date, and sends anyone else's to the joining's deciders (D-22513)", () => {
    expect(noShowEffect("TL", at("INTERVIEW_COMPLETED", { joiningDate: "2026-12-20", confirmsJoined: true }))).toBe("drops");
    expect(noShowEffect("TL", at("INTERVIEW_COMPLETED", { joiningDate: "2026-12-20" }))).toBe("JOINING_DECIDERS");
  });

  it("moves nobody outside the interview stages, whatever the role", () => {
    const outside = STAGES.filter((s) => s !== "INTERVIEW_SCHEDULED" && s !== "INTERVIEW_COMPLETED");
    expect(outside).toContain("DROPPED");
    expect(outside).toContain("SELECTED");
    for (const role of ROLES) {
      for (const stage of outside) expect(noShowEffect(role, at(stage))).toBeNull();
    }
  });
});

describe("noShowHint", () => {
  const row = at("INTERVIEW_SCHEDULED");
  const defaultName = (stage: Stage) => STAGE_LABEL[stage];

  it("names Dropped as the agency renamed it (T-2508)", () => {
    expect(noShowHint("drops", row, () => "Closed")).toBe("Moves the candidate to Closed / Not attended.");
    expect(noShowHint("CLIENT_MANAGER", row, () => "Closed")).toBe("The candidate moves to Closed / Not attended after approval from Deepa Manager, the client's Manager.");
  });

  it("names Dropped / Not attended in both wordings, and the approver only when it asks", () => {
    expect(noShowHint("drops", row, defaultName)).toBe("Moves the candidate to Dropped / Not attended.");
    expect(noShowHint("CLIENT_MANAGER", row, defaultName)).toBe("The candidate moves to Dropped / Not attended after approval from Deepa Manager, the client's Manager.");
  });
});
