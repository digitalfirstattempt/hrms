import { ROLES, STAGES, STAGE_LABEL, type Stage } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { noShowEffect, noShowHint } from "./no-show-hint";

describe("noShowEffect (T-2357a)", () => {
  it.each(["BOSS", "MANAGER", "TL", "ACCOUNTS"] as const)("drops the candidate directly for %s at an interview stage", (role) => {
    expect(noShowEffect(role, "INTERVIEW_SCHEDULED")).toBe("drops");
    expect(noShowEffect(role, "INTERVIEW_COMPLETED")).toBe("drops");
  });

  it("asks for approval when a Recruiter records it at an interview stage", () => {
    expect(noShowEffect("RECRUITER", "INTERVIEW_SCHEDULED")).toBe("asks");
    expect(noShowEffect("RECRUITER", "INTERVIEW_COMPLETED")).toBe("asks");
  });

  it("moves nobody outside the interview stages, whatever the role", () => {
    const outside = STAGES.filter((s) => s !== "INTERVIEW_SCHEDULED" && s !== "INTERVIEW_COMPLETED");
    expect(outside).toContain("DROPPED");
    expect(outside).toContain("SELECTED");
    for (const role of ROLES) {
      for (const stage of outside) expect(noShowEffect(role, stage)).toBeNull();
    }
  });
});

describe("noShowHint", () => {
  const defaultName = (stage: Stage) => STAGE_LABEL[stage];

  it("names Dropped as the agency renamed it (T-2508)", () => {
    expect(noShowHint("drops", () => "Closed")).toBe("Moves the candidate to Closed / Not attended.");
    expect(noShowHint("asks", () => "Closed")).toBe("Your Team Lead or Manager approves this move (Closed / Not attended) before the candidate moves.");
  });

  it("names Dropped / Not attended in both wordings, and approval only in the Recruiter's", () => {
    expect(noShowHint("drops", defaultName)).toBe("Moves the candidate to Dropped / Not attended.");
    expect(noShowHint("asks", defaultName)).toBe("Your Team Lead or Manager approves this move (Dropped / Not attended) before the candidate moves.");
  });
});
