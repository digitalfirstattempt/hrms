import { ROLES, STAGES } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { NO_SHOW_HINT, noShowEffect } from "./no-show-hint";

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

describe("NO_SHOW_HINT", () => {
  it("names Dropped / Not attended in both wordings, and approval only in the Recruiter's", () => {
    expect(NO_SHOW_HINT.drops).toBe("Moves the candidate to Dropped / Not attended.");
    expect(NO_SHOW_HINT.asks).toBe("Your Team Lead or Manager approves this move (Dropped / Not attended) before the candidate moves.");
  });
});
