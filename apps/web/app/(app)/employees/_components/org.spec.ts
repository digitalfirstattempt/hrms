import type { Role } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { editableIds, flattenTree, idsBelow, managerOptions } from "./org";
import type { OrgNode } from "./queries";

function node(id: string, role: Role, reports: OrgNode[] = []): OrgNode {
  return { id, name: `Deepa ${id}`, role, designation: null, reports };
}

// Owner b
// ├─ Manager m1 ─┬─ TL t1 ── Recruiter r1
// │              └─ Accounts a1
// └─ Manager m2 ─── TL t2 ── Recruiter r2
const TREE: OrgNode[] = [
  node("b", "BOSS", [
    node("m1", "MANAGER", [node("t1", "TL", [node("r1", "RECRUITER")]), node("a1", "ACCOUNTS")]),
    node("m2", "MANAGER", [node("t2", "TL", [node("r2", "RECRUITER")])]),
  ]),
];

const ids = (nodes: OrgNode[]) => nodes.map((n) => n.id);
const sorted = (set: Set<string>) => [...set].sort();

const BOSS = { id: "b", role: "BOSS" } as const;
const M1 = { id: "m1", role: "MANAGER" } as const;

describe("flattenTree", () => {
  it("lists every node, parents before their reports", () => {
    expect(ids(flattenTree(TREE))).toEqual(["b", "m1", "t1", "r1", "a1", "m2", "t2", "r2"]);
  });

  it("is empty for an empty tree", () => {
    expect(flattenTree([])).toEqual([]);
  });
});

describe("idsBelow", () => {
  it("gives everyone below a person, at any depth", () => {
    expect(sorted(idsBelow(TREE, "m1"))).toEqual(["a1", "r1", "t1"]);
    expect(sorted(idsBelow(TREE, "b"))).toEqual(["a1", "m1", "m2", "r1", "r2", "t1", "t2"]);
  });

  it("is empty for someone with no reports or not in the tree", () => {
    expect(idsBelow(TREE, "r1").size).toBe(0);
    expect(idsBelow(TREE, "nobody").size).toBe(0);
  });
});

describe("editableIds", () => {
  it("lets the Owner edit everyone", () => {
    expect(sorted(editableIds(TREE, BOSS))).toEqual(["a1", "b", "m1", "m2", "r1", "r2", "t1", "t2"]);
  });

  it("lets a Manager edit only the team leads and recruiters below them", () => {
    expect(sorted(editableIds(TREE, M1))).toEqual(["r1", "t1"]);
  });

  it("lets a Manager not in the tree edit no one", () => {
    expect(editableIds(TREE, { id: "m9", role: "MANAGER" }).size).toBe(0);
  });

  it.each(["TL", "RECRUITER", "ACCOUNTS"] as const)("lets a %s edit no one", (role) => {
    const me = { id: role === "TL" ? "t1" : role === "RECRUITER" ? "r1" : "a1", role };
    expect(editableIds(TREE, me).size).toBe(0);
  });
});

describe("managerOptions", () => {
  it("offers the Owner everyone of the role a person reports to", () => {
    expect(ids(managerOptions(TREE, BOSS, "RECRUITER"))).toEqual(["t1", "t2"]);
    expect(ids(managerOptions(TREE, BOSS, "TL"))).toEqual(["m1", "m2"]);
    expect(ids(managerOptions(TREE, BOSS, "ACCOUNTS"))).toEqual(["m1", "m2"]);
    expect(ids(managerOptions(TREE, BOSS, "MANAGER"))).toEqual(["b"]);
  });

  it("offers nothing for the Owner role, who reports to no one", () => {
    expect(managerOptions(TREE, BOSS, "BOSS")).toEqual([]);
  });

  it("offers a Manager only themselves and the people they may edit", () => {
    expect(ids(managerOptions(TREE, M1, "RECRUITER"))).toEqual(["t1"]);
    expect(ids(managerOptions(TREE, M1, "TL"))).toEqual(["m1"]);
    expect(ids(managerOptions(TREE, M1, "ACCOUNTS"))).toEqual(["m1"]);
    expect(managerOptions(TREE, M1, "MANAGER")).toEqual([]);
  });

  it("offers a team lead only themselves", () => {
    // Current behaviour: `n.id === me.id` lets a TL place a Recruiter under themselves, though they may edit no
    // one. Unreachable today (only the Owner and Managers see the forms); filed as T-033.
    expect(ids(managerOptions(TREE, { id: "t1", role: "TL" }, "RECRUITER"))).toEqual(["t1"]);
    expect(managerOptions(TREE, { id: "t1", role: "TL" }, "TL")).toEqual([]);
  });

  it("never offers the person themselves or anyone below them", () => {
    // Making m1 a TL: m1 can't report to itself.
    expect(ids(managerOptions(TREE, BOSS, "TL", "m1"))).toEqual(["m2"]);
    // Making t1 a Recruiter: t1 can't report to itself.
    expect(ids(managerOptions(TREE, BOSS, "RECRUITER", "t1"))).toEqual(["t2"]);
    // Making b a Recruiter: everyone is below b, so no TL is left.
    expect(managerOptions(TREE, BOSS, "RECRUITER", "b")).toEqual([]);
  });
});
