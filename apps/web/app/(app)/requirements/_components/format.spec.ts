import type { Role } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { assignableFor, assignableMatches, canAssignRequirements, canWriteRequirements, clientNameText, filledRuleText, loadText, rankByLoad, statusChoices, statusNeedsRequest } from "./format";
import type { Employee } from "./queries";

function person(id: string, role: Role, reportsTo: { id: string; role: Role } | null): Employee {
  return {
    id,
    name: `Deepa ${id}`,
    email: `${id}@example.test`,
    role,
    reportsTo: reportsTo && { id: reportsTo.id, name: `Deepa ${reportsTo.id}`, role: reportsTo.role },
    joiningDate: null,
    department: null,
    designation: null,
    branch: null,
    employeeType: "FULL_TIME",
    paymentFrequency: "MONTHLY",
    shiftStart: null,
    shiftEnd: null,
    archivedAt: null,
  };
}

// Manager m1 ─┬─ TL t1 ── Recruiter r1
//             └─ Recruiter r3
// Manager m2 ─── TL t2 ── Recruiter r2
const m1 = { id: "m1", role: "MANAGER" } as const;
const t1 = person("t1", "TL", m1);
const t2 = person("t2", "TL", { id: "m2", role: "MANAGER" });
const r1 = person("r1", "RECRUITER", { id: "t1", role: "TL" });
const r2 = person("r2", "RECRUITER", { id: "t2", role: "TL" });
const r3 = person("r3", "RECRUITER", m1);

const ids = (people: Employee[]) => people.map((p) => p.id);

describe("assignableFor", () => {
  it("keeps a Manager's direct reports and their reports' reports", () => {
    expect(ids(assignableFor(m1, [t1, t2, r1, r2, r3]))).toEqual(["t1", "r1", "r3"]);
  });
});

describe("assignableMatches", () => {
  it("drops a matching recruiter whose team lead is unknown to the Manager", () => {
    // The search matched r1 only, so t1 is missing and r1 looks like someone else's.
    expect(ids(assignableMatches(m1, [r1], []))).toEqual([]);
  });

  it("keeps that recruiter once the Manager's team leads are supplied, and never returns them as matches", () => {
    expect(ids(assignableMatches(m1, [r1, r2], [t1, t2]))).toEqual(["r1"]);
  });

  it("does not repeat a team lead that is both a match and in the line", () => {
    expect(ids(assignableMatches(m1, [t1, r1], [t1, t2]))).toEqual(["t1", "r1"]);
  });

  it("returns every match for the Owner, in the order given", () => {
    expect(ids(assignableMatches({ id: "b", role: "BOSS" }, [t2, r1, r3], []))).toEqual(["t2", "r1", "r3"]);
  });

  it("returns a Team Lead only themselves and their direct reports", () => {
    expect(ids(assignableMatches({ id: "t1", role: "TL" }, [t1, t2, r1, r2, r3], []))).toEqual(["t1", "r1"]);
  });

  it("returns no one for a Recruiter", () => {
    expect(assignableMatches({ id: "r1", role: "RECRUITER" }, [t1, r1], [t1])).toEqual([]);
  });
});

describe("requirements permissions", () => {
  it("checks canWriteRequirements for each role", () => {
    expect(canWriteRequirements("BOSS")).toBe(true);
    expect(canWriteRequirements("MANAGER")).toBe(true);
    expect(canWriteRequirements("TL")).toBe(false);
    expect(canWriteRequirements("RECRUITER")).toBe(false);
    expect(canWriteRequirements("ACCOUNTS")).toBe(false);
  });

  it("checks canAssignRequirements for each role", () => {
    expect(canAssignRequirements("BOSS")).toBe(true);
    expect(canAssignRequirements("MANAGER")).toBe(true);
    expect(canAssignRequirements("TL")).toBe(true);
    expect(canAssignRequirements("RECRUITER")).toBe(false);
    expect(canAssignRequirements("ACCOUNTS")).toBe(false);
  });
});

describe("filledRuleText (T-887)", () => {
  it("says what the rule does, whether it reopens, and when it set the status", () => {
    expect(filledRuleText({ filledRule: "OFF", autoReopen: true, autoStatus: false })).toBe("Leave it as it is");
    expect(filledRuleText({ filledRule: "CLOSE", autoReopen: true, autoStatus: false })).toBe("Close it, open it again if a joiner leaves");
    expect(filledRuleText({ filledRule: "HOLD", autoReopen: false, autoStatus: true })).toBe("Put it on hold (set by this rule now)");
  });
});

describe("statusNeedsRequest", () => {
  it("is a request when a Manager picks On hold or Closed", () => {
    expect(statusNeedsRequest("MANAGER", "OPEN", "ON_HOLD")).toBe(true);
    expect(statusNeedsRequest("MANAGER", "OPEN", "CLOSED")).toBe(true);
  });
  it("is a plain edit for the Owner, an unchanged status and other statuses", () => {
    expect(statusNeedsRequest("BOSS", "OPEN", "ON_HOLD")).toBe(false);
    expect(statusNeedsRequest("MANAGER", "ON_HOLD", "ON_HOLD")).toBe(false);
    expect(statusNeedsRequest("MANAGER", "ON_HOLD", "OPEN")).toBe(false);
  });
});

describe("statusChoices", () => {
  const all = ["OPEN", "ON_HOLD", "CLOSED"] as const;
  it("hides hold and close from a Manager on a new requirement only", () => {
    expect(statusChoices("MANAGER", all, true)).toEqual(["OPEN"]);
    expect(statusChoices("MANAGER", all, false)).toEqual(["OPEN", "ON_HOLD", "CLOSED"]);
    expect(statusChoices("BOSS", all, true)).toEqual(["OPEN", "ON_HOLD", "CLOSED"]);
  });
});

describe("rankByLoad (T-2070)", () => {
  const people = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  it("puts the most room first by share of capacity, keeps order on a tie and unknown people last", () => {
    const ranked = rankByLoad(people, [
      { userId: "a", openJobs: 4, capacity: 5 },
      { userId: "b", openJobs: 1, capacity: 2 },
      { userId: "c", openJobs: 2, capacity: 10 },
    ]);
    expect(ranked.map((p) => p.id)).toEqual(["c", "b", "a", "d"]);
    expect(rankByLoad(people, []).map((p) => p.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("words a load", () => {
    expect(loadText({ userId: "a", openJobs: 3, capacity: 5 })).toBe("3 of 5 open jobs");
  });
});

describe("clientNameText (spec R4, T-2374)", () => {
  it("reads Shown when the name is shown and Confidential when it is hidden", () => {
    expect(clientNameText(true)).toBe("Shown");
    expect(clientNameText(false)).toBe("Confidential");
  });
});
