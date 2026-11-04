import { describe, expect, it } from "vitest";
import { CANDIDATE_MERGE_ROLES, canMergeCandidates } from "./candidate-merge.js";
import { ROLES } from "./roles.js";

describe("candidate merge roles", () => {
  it("is the Owner and Managers only", () => {
    expect([...CANDIDATE_MERGE_ROLES]).toEqual(["BOSS", "MANAGER"]);
    expect(ROLES.filter(canMergeCandidates)).toEqual(["BOSS", "MANAGER"]);
  });
});
