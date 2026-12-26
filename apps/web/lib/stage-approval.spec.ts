import { ROLES, STAGES, type Stage } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { approverText, moveAsks } from "./stage-approval";

const at = (stage: Stage, over: { confirmsJoined?: boolean; decidesStage?: boolean; joiningDate?: string; hasJoined?: boolean } = {}) => ({
  stage,
  confirmsJoined: false,
  decidesStage: false,
  joiningDate: null as string | null,
  hasJoined: false,
  ...over,
});

describe("moveAsks (T-800, T-2363, T-2516)", () => {
  it("sends Joined to the onboarding owner for everyone but the Owner and the onboarding owner", () => {
    for (const role of ROLES) {
      expect(moveAsks(role, at("SELECTED"), "JOINED"), role).toBe(role === "BOSS" ? null : "ONBOARDING_OWNER");
      expect(moveAsks(role, at("SELECTED", { confirmsJoined: true }), "JOINED"), `${role} as onboarding owner`).toBeNull();
      expect(moveAsks(role, at("SELECTED", { decidesStage: true }), "JOINED"), `${role} as client's Manager`).toBe(role === "BOSS" ? null : "ONBOARDING_OWNER");
    }
  });

  it("sends Selected and Dropped to the client's Manager for everyone but them and the Owner", () => {
    for (const role of ["RECRUITER", "TL", "MANAGER"] as const) {
      expect(moveAsks(role, at("SCREENING"), "SELECTED"), role).toBe("CLIENT_MANAGER");
      expect(moveAsks(role, at("SCREENING"), "DROPPED"), role).toBe("CLIENT_MANAGER");
      expect(moveAsks(role, at("SCREENING"), "INTERESTED"), role).toBeNull();
    }
    expect(moveAsks("MANAGER", at("SCREENING", { decidesStage: true }), "DROPPED")).toBeNull();
    expect(moveAsks("BOSS", at("SCREENING"), "SELECTED")).toBeNull();
  });

  it("sends a drop of a candidate with a joining date to the people who decide the joining (T-2513)", () => {
    const joiningDate = "2026-12-20";
    expect(moveAsks("RECRUITER", at("SELECTED", { joiningDate }), "DROPPED")).toBe("JOINING_DECIDERS");
    expect(moveAsks("TL", at("SELECTED", { joiningDate, confirmsJoined: true }), "DROPPED")).toBeNull();
    // After joining, and Selected with a joining date, are the client's Manager's.
    expect(moveAsks("TL", at("JOINED", { joiningDate, confirmsJoined: true }), "DROPPED")).toBe("CLIENT_MANAGER");
    expect(moveAsks("RECRUITER", at("SCREENING", { joiningDate }), "SELECTED")).toBe("CLIENT_MANAGER");
  });

  it("sends a dropped joiner's return to Joined to the people who decide the joining (T-2541)", () => {
    const row = { joiningDate: "2026-12-01", hasJoined: true };
    for (const role of ["RECRUITER", "TL"] as const) expect(moveAsks(role, at("DROPPED", row), "JOINED"), role).toBe("JOINING_DECIDERS");
    expect(moveAsks("TL", at("DROPPED", { ...row, confirmsJoined: true }), "JOINED")).toBeNull();
    expect(moveAsks("MANAGER", at("DROPPED", { ...row, decidesStage: true }), "JOINED")).toBeNull();
    // Not joined back to Joined is still a first confirmation.
    expect(moveAsks("MANAGER", at("DROPPED", { ...row, hasJoined: false, decidesStage: true }), "JOINED")).toBe("ONBOARDING_OWNER");
  });

  it("sends a dropped joiner's move back before Selected to the client's Manager, and nobody else's (T-2547)", () => {
    const row = { joiningDate: "2026-12-01", hasJoined: true };
    for (const role of ["RECRUITER", "TL"] as const) {
      expect(moveAsks(role, at("DROPPED", { ...row, confirmsJoined: true }), "SCREENING"), role).toBe("CLIENT_MANAGER");
      expect(moveAsks(role, at("DROPPED", { ...row, hasJoined: false }), "SCREENING"), role).toBeNull();
    }
    expect(moveAsks("MANAGER", at("DROPPED", { ...row, decidesStage: true }), "SCREENING")).toBeNull();
  });

  it("asks nothing for a status change within the same stage", () => {
    for (const stage of STAGES) expect(moveAsks("RECRUITER", at(stage), stage)).toBeNull();
  });
});

describe("approverText", () => {
  const people = { joiningConfirmer: { id: "u9", name: "Deepa Lead" }, stageApprover: { id: "u8", name: "Deepa Manager" } };

  it("names the person and why it is them", () => {
    expect(approverText("CLIENT_MANAGER", people)).toBe("Deepa Manager, the client's Manager");
    expect(approverText("ONBOARDING_OWNER", people)).toBe("Deepa Lead, the onboarding owner");
    expect(approverText("JOINING_DECIDERS", people)).toBe("Deepa Lead, the onboarding owner, or the client's Manager");
  });

  it("is the Owner when the client has no active Manager", () => {
    expect(approverText("CLIENT_MANAGER", { ...people, stageApprover: null })).toBe("the Owner");
  });
});
