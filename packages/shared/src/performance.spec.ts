import { describe, expect, it } from "vitest";
import {
  canGrantRewards,
  canSetTargets,
  conversionVerdict,
  FUNNEL_STAGES,
  MY_PERFORMANCE_ROLES,
  REWARD_RECIPIENT_ROLES,
} from "./performance.js";
import { ROLES } from "./roles.js";

describe("performance roles", () => {
  it("lets the Owner, Managers and Team Leads set targets", () => {
    expect(ROLES.filter(canSetTargets)).toEqual(["BOSS", "MANAGER", "TL"]);
  });

  it("lets only the Owner and Managers give rewards", () => {
    expect(ROLES.filter(canGrantRewards)).toEqual(["BOSS", "MANAGER"]);
  });

  it("rewards Team Leads and Recruiters", () => {
    expect([...REWARD_RECIPIENT_ROLES]).toEqual(["TL", "RECRUITER"]);
  });
});

describe("my performance (T-782)", () => {
  it("is for Managers, Team Leads and Recruiters", () => {
    expect([...MY_PERFORMANCE_ROLES]).toEqual(["MANAGER", "TL", "RECRUITER"]);
  });

  it("has every stage but Dropped as a funnel step, in order", () => {
    expect([...FUNNEL_STAGES]).toEqual([
      "INTERESTED", "CV_SUBMITTED", "SCREENING", "INTERVIEW_SCHEDULED", "INTERVIEW_COMPLETED", "SELECTED", "JOINED",
    ]);
  });

  describe("conversionVerdict", () => {
    const base = { ownFrom: 10, ownTo: 5, teamFrom: 100, teamTo: 50, peers: 3 };

    it("is on par when the person is level with the team", () => {
      expect(conversionVerdict(base)).toBe("ON_PAR");
    });

    it("is a strength at exactly 10 points above and a weak area at exactly 10 below", () => {
      expect(conversionVerdict({ ...base, ownTo: 6 })).toBe("STRENGTH");
      expect(conversionVerdict({ ...base, ownTo: 4 })).toBe("WEAK");
    });

    it("stays on par just inside the margin", () => {
      expect(conversionVerdict({ ...base, ownFrom: 20, ownTo: 11 })).toBe("ON_PAR");
      expect(conversionVerdict({ ...base, ownFrom: 20, ownTo: 9 })).toBe("ON_PAR");
    });

    it("needs 5 submissions on each side and 2 colleagues", () => {
      expect(conversionVerdict({ ...base, ownFrom: 4, ownTo: 4 })).toBe("NOT_ENOUGH_DATA");
      expect(conversionVerdict({ ...base, teamFrom: 4, teamTo: 4 })).toBe("NOT_ENOUGH_DATA");
      expect(conversionVerdict({ ...base, peers: 1 })).toBe("NOT_ENOUGH_DATA");
    });
  });
});
