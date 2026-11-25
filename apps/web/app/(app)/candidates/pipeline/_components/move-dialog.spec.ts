import { ROLES, STAGES, type Stage } from "@fa/shared";
import { describe, expect, it, vi } from "vitest";
import { moveAsks } from "./move-dialog";

// The dialog's imports reach the API client, which needs NEXT_PUBLIC_API_URL; the helper under test makes no call.
vi.mock("@/lib/api/client", () => ({ api: {} }));

const at = (stage: Stage, confirmsJoined = false) => ({ stage, confirmsJoined });

describe("moveAsks (T-800, T-2363)", () => {
  it("sends Joined to the onboarding owner for everyone but the Owner and the onboarding owner", () => {
    for (const role of ROLES) {
      expect(moveAsks(role, at("SELECTED"), "JOINED"), role).toBe(role === "BOSS" ? null : "ONBOARDING_OWNER");
      expect(moveAsks(role, at("SELECTED", true), "JOINED"), `${role} as onboarding owner`).toBeNull();
    }
  });

  it("sends only a Recruiter's Selected or Dropped to their line", () => {
    expect(moveAsks("RECRUITER", at("SCREENING"), "SELECTED")).toBe("LINE");
    expect(moveAsks("RECRUITER", at("SCREENING"), "DROPPED")).toBe("LINE");
    expect(moveAsks("RECRUITER", at("SCREENING"), "INTERESTED")).toBeNull();
    expect(moveAsks("TL", at("SCREENING"), "SELECTED")).toBeNull();
    expect(moveAsks("MANAGER", at("SCREENING"), "DROPPED")).toBeNull();
  });

  it("asks nothing for a status change within the same stage", () => {
    for (const stage of STAGES) expect(moveAsks("RECRUITER", at(stage), stage)).toBeNull();
  });
});
